import fs from 'node:fs';
import path from 'node:path';
import { cospanHomeDir, realpathNative, workspaceTrajectoryDir } from '../targets/config.mjs';
import { writeGuardUnavailableReason } from '../targets/write-guard.mjs';
import { die } from './contract.mjs';
import { sh } from './envelope.mjs';
import {
  captureTree,
  changedFiles,
  diffStat,
  git,
  gitlinks,
  HOOK_STATE_DIRS,
  patchBetween,
  unregisterWorktree,
} from './git-tree.mjs';
import { listIgnoredOutputs, moveOutputs } from './ignored-outputs.mjs';
import { keepPendingCopy, restorePendingCopy } from './pending-copy.mjs';
import { gitCommonDir } from './repo-family.mjs';
import { liveJobStatus, loadState, updateState } from './store.mjs';
import {
  assertDirectoryFree,
  assertNothingRunsInside,
  claimIsolation,
  jobStillRuns,
  releaseClaim,
} from './workspace-lease.mjs';

const COMMIT_IDENTITY = {
  GIT_AUTHOR_NAME: 'cospan',
  GIT_AUTHOR_EMAIL: 'cospan@localhost',
  GIT_COMMITTER_NAME: 'cospan',
  GIT_COMMITTER_EMAIL: 'cospan@localhost',
};
const SUBMODULES = 'repository contains submodules or nested repositories';

function isolatedHome() {
  const home = cospanHomeDir();
  fs.mkdirSync(home, { recursive: true });
  // Canonical, so paths an agent reports back match the ones recorded here.
  return path.join(realpathNative(home), 'isolated');
}

function insideIsolatedHome(target) {
  const rel = path.relative(isolatedHome(), target);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function headCommit(root) {
  const r = sh('git', ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { cwd: root });
  return r.code === 0 && r.out ? r.out : null;
}

const inPlace = (reason, extra = {}) => ({ mode: 'in-place', reason, ...extra });

function planInPlace({ root, readonly, config, disabled, isFlow, prior }) {
  if (disabled) return inPlace('requested');
  // Writable flow steps build on each other in one workspace; the flow owns that workspace.
  if (isFlow && !readonly) return inPlace('flow step');
  // A job started by an isolated job: its directory is private already, and the write guard it
  // inherits would refuse the git metadata a second level needs. Writers take turns there.
  if (insideIsolatedHome(realpathNative(root))) {
    return inPlace('already in an isolated workspace', { exclusive: !readonly });
  }
  // Harness sessions are bound to their directory, so a follow-up stays where it started.
  if (prior) return prior.isolation?.path ? null : inPlace('continues an in-place session');
  if (config?.isolation === false) return inPlace('disabled in config');
  if (!headCommit(root)) return inPlace('no git commit to branch from');
  return null;
}

/** The exact code to copy. Failing here must never turn into direct edits of the workspace. */
function captureWorkspace(root) {
  try {
    return captureTree(root);
  } catch (error) {
    return die(
      `cannot copy the workspace for an isolated job: ${error.message}\n` +
        'Fix that, or rerun with `--in-place` to work directly in the current directory.'
    );
  }
}

function commitBase(root, head, tree) {
  if (git(root, ['rev-parse', 'HEAD^{tree}']) === tree) return head;
  const args = ['commit-tree', tree, '-p', head, '-m', 'cospan: uncommitted work'];
  return git(root, args, { env: COMMIT_IDENTITY });
}

/**
 * Decide where a job runs and pin the code it sees. Called at dispatch, so later edits in the
 * caller's workspace never change what the job reads. `reserveJob` claims the directory; the
 * worker creates it.
 */
export function planIsolation(request) {
  const { id, root, cwd, readonly, prior, tree: pinned } = request;
  const direct = planInPlace(request);
  if (direct) return direct;

  const slug = path.basename(workspaceTrajectoryDir(root));
  const target = prior?.isolation?.path || path.join(isolatedHome(), slug, id);
  const subdir = path.relative(realpathNative(root), realpathNative(cwd));
  const place = { path: target, exec_cwd: path.join(target, subdir), state: 'active' };

  const holder = (loadState(root).jobs || []).find(
    (j) => j.isolation?.path === target && j.isolation.state === 'pending'
  );
  if (holder && fs.existsSync(target)) {
    const { head, tree, base, branch } = holder.isolation;
    const shared = { ...place, head, tree, base, branch, holder: holder.id };
    return readonly
      ? { ...shared, mode: 'pending-view' }
      : { ...shared, mode: 'worktree', supersedes: holder.id };
  }

  const head = headCommit(root);
  const tree = pinned || captureWorkspace(root);
  if (gitlinks(root, tree).length) {
    if (prior) die(`cannot continue this session in its isolated copy: ${SUBMODULES}`);
    return inPlace(SUBMODULES);
  }
  if (readonly) return { ...place, mode: 'snapshot', head, tree };
  return {
    ...place,
    mode: 'worktree',
    head,
    tree,
    base: commitBase(root, head, tree),
    branch: `cospan/${id}`,
    // The user deleted the pending copy by hand: nothing is left to continue from.
    ...(holder ? { supersedes: holder.id, lost_branch: holder.isolation.branch } : {}),
  };
}

/** Record a job and claim its directory under one lock, so two jobs never share or delete it. */
export function reserveJob(record, root) {
  const { isolation } = record;
  updateState((state) => {
    if (isolation?.exclusive) {
      const other = state.jobs.find((j) => j.isolation?.exclusive && jobStillRuns(j));
      if (other) die(`job ${other.id} is already changing files here; wait for it first`);
    }
    if (isolation?.path) {
      const expected = isolation.holder || isolation.supersedes;
      assertDirectoryFree(state.jobs, isolation, record.id, expected);
      const holder = expected && state.jobs.find((j) => j.id === expected);
      if (expected && holder?.isolation.state !== 'pending') {
        die(`the changes of ${expected} were decided meanwhile; send this again`);
      }
    }
    state.jobs.push(record);
  }, root);
}

function removeWorktree(root, { path: directory, branch }) {
  if (!insideIsolatedHome(directory)) {
    throw new Error(`refusing to remove a directory outside ${isolatedHome()}: ${directory}`);
  }
  unregisterWorktree(root, directory);
  fs.rmSync(directory, { recursive: true, force: true });
  try {
    fs.rmdirSync(path.dirname(directory)); // only succeeds once no other job uses it
  } catch {}
  if (branch) sh('git', ['branch', '-D', branch], { cwd: root });
}

// Reviewers often need installed packages to resolve types; the write guard keeps them intact.
function linkInstalledPackages(root, isolation) {
  const source = path.join(root, 'node_modules');
  const link = path.join(isolation.path, 'node_modules');
  if (!fs.existsSync(source) || fs.existsSync(link)) return;
  if (sh('git', ['check-ignore', '-q', 'node_modules/'], { cwd: root }).code !== 0) return;
  try {
    fs.symlinkSync(source, link, 'junction');
  } catch {}
}

function createDirectory(root, isolation) {
  // Only a settled leftover, or the registration of a directory deleted by hand, can be here:
  // `reserveJob` refuses a directory that is still in use.
  removeWorktree(root, { path: isolation.path, branch: isolation.lost_branch });
  fs.mkdirSync(path.dirname(isolation.path), { recursive: true });
  if (isolation.mode === 'worktree') {
    const add = ['worktree', 'add', '-q', '-b', isolation.branch];
    git(root, [...add, isolation.path, isolation.base]);
    return;
  }
  const add = ['worktree', 'add', '-q', '--detach', '--no-checkout'];
  git(root, [...add, isolation.path, isolation.head]);
  git(isolation.path, ['read-tree', isolation.tree]);
  git(isolation.path, ['checkout-index', '-a', '-f', '-q']);
  // Point the index back at HEAD so uncommitted work shows up in `git status` and `git diff`.
  git(isolation.path, ['read-tree', isolation.head]);
  linkInstalledPackages(root, isolation);
}

/** Create the planned directory. Throws rather than silently running in the caller's workspace. */
export function materializeIsolation(root, isolation) {
  if (!isolation?.path) return;
  try {
    if (isolation.mode === 'pending-view') keepPendingCopy(isolation);
    else if (!isolation.holder) createDirectory(root, isolation);
    fs.mkdirSync(isolation.exec_cwd, { recursive: true });
  } catch (error) {
    throw Object.assign(
      new Error(
        `could not create the isolated workspace (${error.message}); ` +
          'rerun with `--in-place` to work directly in the current directory'
      ),
      { reason: 'isolation_failed' }
    );
  }
}

/** What git itself must write while an agent works in its own worktree, and nothing more. */
function worktreeGitPaths(isolation, common) {
  return [
    git(isolation.path, ['rev-parse', '--absolute-git-dir']),
    path.join(common, 'objects'),
    path.join(common, 'refs', 'heads', 'cospan'),
    path.join(common, 'logs', 'refs', 'heads', 'cospan'),
  ];
}

/**
 * Directories the target must not write to, and the reason when the OS cannot enforce it. The
 * isolated directory itself stays writable even for readonly jobs: it is discarded or put back
 * anyway, and harness hooks that keep state in the working directory can otherwise fail forever
 * and stop the agent from finishing.
 */
export function writeGuardPlan({ root, isolation, readonly, permissions }) {
  const isolated = Boolean(isolation?.path);
  if (!readonly && !isolated) return null;
  const common = gitCommonDir(root);
  const denyRoots = common ? [root, common] : [root];
  const allowRoots = [];
  if (!readonly) allowRoots.push(...worktreeGitPaths(isolation, common));
  if (!isolated) allowRoots.push(...HOOK_STATE_DIRS.map((dir) => path.join(root, dir)));
  const unavailable = writeGuardUnavailableReason({ denyRoots, permissions });
  return { denyRoots, allowRoots, unavailable };
}

function settleDirectory(root, isolation) {
  if (isolation.mode === 'pending-view') {
    restorePendingCopy(isolation);
    return { state: 'released' };
  }
  if (isolation.mode === 'worktree' && fs.existsSync(isolation.path)) {
    const tree = captureTree(isolation.path);
    const files = changedFiles(isolation.path, isolation.base, tree);
    const outputs = listIgnoredOutputs(isolation.path);
    if (files.length || outputs.length) {
      const nested = gitlinks(isolation.path, tree);
      return { state: 'pending', result_tree: tree, files, outputs, nested };
    }
  }
  removeWorktree(root, isolation);
  return { state: 'released', files: [] };
}

/**
 * Close a job's workspace: drop snapshots and untouched worktrees, keep changed worktrees for
 * the user to accept or reject. Safe to call twice and from several processes.
 */
export function settleIsolation(jobId, root) {
  const isolation = claimIsolation(jobId, root, { from: ['active'], to: 'settling' });
  if (!isolation) return loadState(root).jobs?.find((j) => j.id === jobId)?.isolation || null;
  let next;
  try {
    assertNothingRunsInside(isolation.path);
    next = settleDirectory(root, isolation);
  } catch (error) {
    releaseClaim(jobId, root, 'settling', { state: 'active' });
    throw error;
  }
  releaseClaim(jobId, root, 'settling', next, isolation.supersedes);
  return { ...isolation, ...next };
}

const outputsDirOf = (patchFile) => patchFile.replace(/\.patch$/u, '.files');

/** Ignored files are not in the patch: copy in what is new, never replace the user's own. */
function placeOutputs(root, { decision, outputs = [], patch_file: patchFile }) {
  if (decision !== 'accepted') return { moved: [], kept: outputs };
  try {
    return moveOutputs(outputsDirOf(patchFile), root, outputs);
  } catch (error) {
    process.stderr.write(`cospan warning: ${error.message}\n`);
    return { moved: [], kept: outputs };
  }
}

/** Finish a recorded decision. Every step can be repeated, so an interrupted one resumes here. */
function finishDecision(jobId, root, isolation) {
  const placed = placeOutputs(root, isolation);
  removeWorktree(root, isolation);
  releaseClaim(jobId, root, 'removing', { state: isolation.decision });
  return placed;
}

/** Recover workspaces whose worker, or whose accept or reject, was killed half-way. */
export function settleAbandonedIsolation(root) {
  for (const job of loadState(root).jobs || []) {
    const state = job.isolation?.state;
    if (!['active', 'settling', 'removing'].includes(state) || jobStillRuns(job)) continue;
    try {
      if (state !== 'removing') settleIsolation(job.id, root);
      else {
        const claimed = claimIsolation(job.id, root, { from: [], to: 'removing' });
        if (claimed) finishDecision(job.id, root, claimed);
      }
    } catch (error) {
      process.stderr.write(`cospan warning: could not settle ${job.id}: ${error.message}\n`);
    }
  }
}

function explainNothingToDecide(job, isolation) {
  if (!isolation?.path) return 'it ran in place';
  if (['settling', 'resolving'].includes(isolation.state)) return 'another command is handling it';
  return `its changes are ${isolation.decision || isolation.state}`;
}

export function requirePendingIsolation(job, root) {
  if (liveJobStatus(job) === 'running') die(`job ${job.id} is still running`);
  if (jobStillRuns(job)) {
    die(`the worker of ${job.id} died but its agent still runs (pid ${job.target_pid})`);
  }
  settleAbandonedIsolation(root);
  const current = loadState(root).jobs.find((j) => j.id === job.id)?.isolation;
  // A job that could not be settled reports why, instead of counting as decided.
  const isolation = current?.state === 'active' ? settleIsolation(job.id, root) : current;
  const open = ['pending', 'resolving'].includes(isolation?.state);
  if (isolation?.mode !== 'worktree' || !open) {
    const why = explainNothingToDecide(job, isolation);
    die(`job ${job.id} has no isolated changes to act on (${why})`);
  }
  if (!fs.existsSync(isolation.path)) die(`isolated workspace is missing: ${isolation.path}`);
  return isolation;
}

export function isolatedPatch(isolation) {
  return patchBetween(isolation.path, isolation.base, captureTree(isolation.path));
}

export function isolatedStat(isolation) {
  return diffStat(isolation.path, isolation.base, captureTree(isolation.path));
}

function assertComplete(job, isolation) {
  const nested = gitlinks(isolation.path, captureTree(isolation.path));
  if (!nested.length) return;
  die(
    `${job.id} created git repositories of its own (${nested.join(', ')}), which a patch cannot ` +
      `carry. Move or delete them in ${isolation.path}, then run this again.`
  );
}

function applyPatch(job, root, patchFile) {
  if (fs.statSync(patchFile).size === 0) return; // only ignored files were written
  const r = sh('git', ['apply', '-p1', '--whitespace=nowarn', patchFile], { cwd: root });
  if (r.code === 0) return;
  die(
    `the changes of ${job.id} conflict with your current files; nothing was applied.\n` +
      `${r.err}\nThe isolated copy is kept at ${job.isolation.path}`
  );
}

/**
 * Apply or drop a job's isolated changes. The patch and ignored files are saved beside the job
 * first, so a rejected change can still be recovered. Accepting edits files only: nothing is
 * staged or committed.
 */
export function resolveIsolation(job, root, decision) {
  requirePendingIsolation(job, root);
  const isolation = claimIsolation(job.id, root, {
    from: ['pending'],
    to: 'resolving',
    check: (jobs, own) => assertDirectoryFree(jobs, own.isolation, job.id),
  });
  if (!isolation) die(`another command is already handling the changes of ${job.id}`);
  const patchFile = job.result_file.replace(/\.result\.md$/u, '.patch');
  const outputsDir = outputsDirOf(patchFile);
  let outputs = isolation.outputs || [];
  try {
    assertNothingRunsInside(isolation.path);
    assertComplete(job, isolation);
    // Listed again: the user may have worked in the directory since the job ended.
    outputs = [...new Set([...outputs, ...listIgnoredOutputs(isolation.path)])];
    fs.writeFileSync(patchFile, isolatedPatch(isolation));
    moveOutputs(isolation.path, outputsDir, outputs);
    if (decision === 'accepted') applyPatch(job, root, patchFile);
  } catch (error) {
    moveOutputs(outputsDir, isolation.path, outputs);
    releaseClaim(job.id, root, 'resolving', { state: 'pending' });
    throw error;
  }
  const decided = { state: 'removing', decision, patch_file: patchFile, outputs };
  // Recorded before the cleanup: a failed cleanup must not offer the same change again.
  releaseClaim(job.id, root, 'resolving', decided);
  let placed = { moved: [], kept: outputs };
  try {
    placed = finishDecision(job.id, root, { ...isolation, ...decided });
  } catch (error) {
    process.stderr.write(`cospan warning: could not delete ${isolation.path}: ${error.message}\n`);
  }
  return {
    patchFile,
    files: isolation.files || [],
    outputs: placed.moved,
    kept: placed.kept,
    outputsDir,
  };
}
