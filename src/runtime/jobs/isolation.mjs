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
  ignoredOutputs,
  patchBetween,
  restoreTree,
  unregisterWorktree,
} from './git-tree.mjs';
import { gitCommonDir } from './repo-family.mjs';
import {
  hasUnsettledIsolation,
  liveJobStatus,
  loadState,
  pidAlive,
  updateState,
} from './store.mjs';

const COMMIT_IDENTITY = {
  GIT_AUTHOR_NAME: 'cospan',
  GIT_AUTHOR_EMAIL: 'cospan@localhost',
  GIT_COMMITTER_NAME: 'cospan',
  GIT_COMMITTER_EMAIL: 'cospan@localhost',
};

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

const inPlace = (reason) => ({ mode: 'in-place', reason });

function inPlaceReason({ root, readonly, config, disabled, isFlow, prior }) {
  if (disabled) return 'requested';
  if (config?.isolation === false) return 'disabled in config';
  // Writable flow steps build on each other in one workspace; the flow owns that workspace.
  if (isFlow && !readonly) return 'flow step';
  // A job started by an isolated job: its directory is private already, and the write guard it
  // inherits would refuse the git metadata a second level needs.
  if (insideIsolatedHome(realpathNative(root))) return 'already in an isolated workspace';
  // Harness sessions are bound to their directory, so a follow-up stays where it started.
  if (prior && !prior.isolation?.path) return 'continues an in-place session';
  if (!headCommit(root)) return 'no git commit to branch from';
  return null;
}

/** The code to work on, or why it cannot be copied completely. */
function captureWorkspace(root) {
  let tree;
  try {
    tree = captureTree(root);
  } catch (error) {
    return { reason: `cannot copy the workspace: ${error.message.split('\n')[0]}` };
  }
  return gitlinks(root, tree).length
    ? { reason: 'repository contains submodules or nested repositories' }
    : { tree };
}

function captureOutputs(isolation) {
  const { keep, drop } = ignoredOutputs(isolation.path);
  return { tree: captureTree(isolation.path, { force: keep }), dropped: drop };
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
  const reason = inPlaceReason(request);
  if (reason) return inPlace(reason);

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
      ? { ...shared, mode: 'pending-view', view_tree: captureOutputs(shared).tree }
      : { ...shared, mode: 'worktree', supersedes: holder.id };
  }

  const head = headCommit(root);
  const captured = pinned ? { tree: pinned } : captureWorkspace(root);
  if (captured.reason) return inPlace(captured.reason);
  const { tree } = captured;
  if (readonly) return { ...place, mode: 'snapshot', head, tree };
  return {
    ...place,
    mode: 'worktree',
    head,
    tree,
    base: commitBase(root, head, tree),
    branch: `cospan/${id}`,
    ...(holder ? { supersedes: holder.id } : {}),
  };
}

function assertDirectoryFree(jobs, isolation, selfId) {
  for (const j of jobs) {
    if (j.id === selfId || j.isolation?.path !== isolation.path) continue;
    if (liveJobStatus(j) === 'running') {
      die(`job ${j.id} is still using this session's workspace; wait for it or cancel it`);
    }
    const expected = j.id === isolation.holder || j.id === isolation.supersedes;
    if (!expected && hasUnsettledIsolation(j)) {
      die(
        `job ${j.id} still has changes in ${isolation.path}; ` +
          `run \`cospan diff ${j.id}\`, then accept or reject them first`
      );
    }
  }
}

/** Record a job and claim its directory under one lock, so two jobs never share or delete it. */
export function reserveJob(record, root) {
  const { isolation } = record;
  updateState((state) => {
    if (isolation?.path) {
      assertDirectoryFree(state.jobs, isolation, record.id);
      const holder = state.jobs.find((j) => j.id === isolation.holder);
      if (isolation.holder && holder?.isolation.state !== 'pending') {
        die(`the changes of ${isolation.holder} were decided meanwhile; send this again`);
      }
    }
    state.jobs.push(record);
  }, root);
}

function removeWorktree(root, isolation) {
  if (!insideIsolatedHome(isolation.path)) {
    throw new Error(`refusing to remove a directory outside ${isolatedHome()}: ${isolation.path}`);
  }
  unregisterWorktree(root, isolation.path);
  fs.rmSync(isolation.path, { recursive: true, force: true });
  try {
    fs.rmdirSync(path.dirname(isolation.path)); // only succeeds once no other job uses it
  } catch {}
  if (isolation.branch) sh('git', ['branch', '-D', isolation.branch], { cwd: root });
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

/** Create the planned directory. Throws rather than silently running in the caller's workspace. */
export function materializeIsolation(root, isolation) {
  if (!isolation?.path || isolation.holder) return;
  try {
    // Only a settled leftover can be here: `reserveJob` refuses a directory still in use.
    if (fs.existsSync(isolation.path)) removeWorktree(root, isolation);
    fs.mkdirSync(path.dirname(isolation.path), { recursive: true });
    if (isolation.mode === 'worktree') {
      const add = ['worktree', 'add', '-q', '-b', isolation.branch];
      git(root, [...add, isolation.path, isolation.base]);
    } else {
      const add = ['worktree', 'add', '-q', '--detach', '--no-checkout'];
      git(root, [...add, isolation.path, isolation.head]);
      git(isolation.path, ['read-tree', isolation.tree]);
      git(isolation.path, ['checkout-index', '-a', '-f', '-q']);
      // Point the index back at HEAD so uncommitted work shows up in `git status` and `git diff`.
      git(isolation.path, ['read-tree', isolation.head]);
      linkInstalledPackages(root, isolation);
    }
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

/** Directories the target must not write to, and the reason when the OS cannot enforce it. */
export function writeGuardPlan({ root, isolation, readonly, permissions }) {
  const isolated = Boolean(isolation?.path);
  if (!readonly && !isolated) return null;
  const common = gitCommonDir(root);
  const denyRoots = common ? [root, common] : [root];
  // A snapshot itself stays writable: it is discarded anyway, and harness hooks that keep state
  // in the working directory can otherwise fail forever and stop the agent from finishing.
  if (isolation?.mode === 'pending-view') denyRoots.push(isolation.path);
  const allowRoots = [];
  if (!readonly) allowRoots.push(...worktreeGitPaths(isolation, common));
  if (!isolated) allowRoots.push(...HOOK_STATE_DIRS.map((dir) => path.join(root, dir)));
  const unavailable = writeGuardUnavailableReason({ denyRoots, permissions });
  return { denyRoots, allowRoots, unavailable };
}

function settleView(isolation) {
  const changed = captureOutputs(isolation).tree !== isolation.view_tree;
  if (changed) restoreTree(isolation.path, isolation.view_tree, isolation.base);
  return { state: 'released', restored: changed };
}

function settleWorktree(root, isolation) {
  const { tree, dropped } = captureOutputs(isolation);
  const files = changedFiles(isolation.path, isolation.base, tree);
  if (!files.length) {
    removeWorktree(root, isolation);
    return { state: 'released', files, dropped };
  }
  return {
    state: 'pending',
    result_tree: tree,
    files,
    dropped,
    nested: gitlinks(isolation.path, tree),
  };
}

function settleDirectory(root, isolation) {
  if (!fs.existsSync(isolation.path)) return { state: 'released' };
  if (isolation.mode === 'pending-view') return settleView(isolation);
  if (isolation.mode === 'worktree') return settleWorktree(root, isolation);
  removeWorktree(root, isolation);
  return { state: 'released' };
}

/**
 * Close a job's workspace: drop snapshots and untouched worktrees, keep changed worktrees for
 * the user to accept or reject. Safe to call twice.
 */
export function settleIsolation(jobId, root) {
  const job = (loadState(root).jobs || []).find((j) => j.id === jobId);
  const isolation = job?.isolation;
  if (!isolation?.path || isolation.state !== 'active') return isolation || null;
  const next = settleDirectory(root, isolation);
  updateState((state) => {
    for (const j of state.jobs) {
      if (j.id === jobId) j.isolation = { ...j.isolation, ...next };
      else if (j.id === isolation.supersedes) j.isolation.state = 'superseded';
    }
  }, root);
  return { ...isolation, ...next };
}

/** Recover workspaces whose worker was killed before it could settle them. */
export function settleAbandonedIsolation(root) {
  for (const job of loadState(root).jobs || []) {
    // A live worker settles its own workspace, even after it recorded a final status.
    if (job.isolation?.state !== 'active' || pidAlive(job.pid)) continue;
    try {
      settleIsolation(job.id, root);
    } catch (error) {
      process.stderr.write(`cospan warning: could not settle ${job.id}: ${error.message}\n`);
    }
  }
}

const awaitsDecision = ({ state, resolver_pid: pid }) =>
  state === 'pending' || (state === 'resolving' && !pidAlive(pid));

/** Finished-but-unsettled jobs count as pending so a crash never strands their changes. */
export function requirePendingIsolation(job, root) {
  if (liveJobStatus(job) === 'running') die(`job ${job.id} is still running`);
  const isolation =
    job.isolation?.state === 'active' ? settleIsolation(job.id, root) : job.isolation;
  if (isolation?.mode !== 'worktree' || !awaitsDecision(isolation)) {
    const why = isolation?.state ? `its changes are ${isolation.state}` : 'it ran in place';
    die(`job ${job.id} has no isolated changes to act on (${why})`);
  }
  if (!fs.existsSync(isolation.path)) die(`isolated workspace is missing: ${isolation.path}`);
  return isolation;
}

export function isolatedPatch(isolation) {
  return patchBetween(isolation.path, isolation.base, captureOutputs(isolation).tree);
}

export function isolatedStat(isolation) {
  return diffStat(isolation.path, isolation.base, captureOutputs(isolation).tree);
}

function claimDecision(job, root) {
  updateState((state) => {
    const j = state.jobs.find((x) => x.id === job.id);
    assertDirectoryFree(state.jobs, { ...j.isolation, holder: null, supersedes: null }, job.id);
    if (!awaitsDecision(j.isolation)) die(`the changes of ${job.id} are ${j.isolation.state}`);
    j.isolation = { ...j.isolation, state: 'resolving', resolver_pid: process.pid };
  }, root);
}

function recordDecision(job, root, fields) {
  updateState((state) => {
    const j = state.jobs.find((x) => x.id === job.id);
    j.isolation = { ...j.isolation, ...fields };
    delete j.isolation.resolver_pid;
  }, root);
}

function assertComplete(job, isolation) {
  const nested = gitlinks(isolation.path, captureOutputs(isolation).tree);
  if (!nested.length) return;
  die(
    `${job.id} created git repositories of its own (${nested.join(', ')}), which a patch cannot ` +
      `carry. Move or delete them in ${isolation.path}, then run this again.`
  );
}

/**
 * Apply or drop a job's isolated changes. The patch is saved beside the job first, so a rejected
 * change can still be recovered. Accepting edits files only: nothing is staged or committed.
 */
export function resolveIsolation(job, root, decision) {
  const isolation = requirePendingIsolation(job, root);
  claimDecision(job, root);
  const patchFile = job.result_file.replace(/\.result\.md$/u, '.patch');
  try {
    assertComplete(job, isolation);
    fs.writeFileSync(patchFile, isolatedPatch(isolation));
    if (decision === 'accepted') {
      const r = sh('git', ['apply', '-p1', '--whitespace=nowarn', patchFile], { cwd: root });
      if (r.code !== 0) {
        die(
          `the changes of ${job.id} conflict with your current files; nothing was applied.\n` +
            `${r.err}\nThe isolated copy is kept at ${isolation.path}`
        );
      }
    }
  } catch (error) {
    recordDecision(job, root, { state: 'pending' });
    throw error;
  }
  // Recorded before the cleanup: a failed cleanup must not offer the same change again.
  recordDecision(job, root, { state: decision, patch_file: patchFile });
  removeWorktree(root, isolation);
  return { patchFile, files: isolation.files || [] };
}
