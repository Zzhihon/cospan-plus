import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { cospanHomeDir, realpathNative, workspaceTrajectoryDir } from '../targets/config.mjs';
import { writeGuardUnavailableReason } from '../targets/write-guard.mjs';
import { die } from './contract.mjs';
import { sh } from './envelope.mjs';
import { gitCommonDir } from './repo-family.mjs';
import { liveJobStatus, loadState, pidAlive, updateState } from './store.mjs';

const COMMIT_IDENTITY = {
  GIT_AUTHOR_NAME: 'cospan',
  GIT_AUTHOR_EMAIL: 'cospan@localhost',
  GIT_COMMITTER_NAME: 'cospan',
  GIT_COMMITTER_EMAIL: 'cospan@localhost',
};

// Per-project state that harness hooks write even during read-only work.
const HOOK_STATE_DIRS = ['.omx', '.omc'];

function git(cwd, args, env = null) {
  const r = sh('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd,
    ...(env ? { env: { ...process.env, ...env } } : {}),
  });
  if (r.code !== 0) throw new Error(`git ${args[0]} failed: ${r.err || `exit ${r.code}`}`);
  return r.out;
}

function isolatedHome() {
  const home = cospanHomeDir();
  fs.mkdirSync(home, { recursive: true });
  // Canonical, so paths an agent reports back match the ones recorded here.
  return path.join(realpathNative(home), 'isolated');
}

/**
 * Write the working tree (tracked, modified, and untracked files; ignored files excluded) as a
 * git tree without touching the index or any ref. The tree id identifies the exact code state.
 */
export function captureTree(root) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cospan-index-'));
  try {
    const index = path.join(tmp, 'index');
    const current = path.resolve(root, git(root, ['rev-parse', '--git-path', 'index']));
    if (fs.existsSync(current)) {
      fs.copyFileSync(current, index);
      // Git trusts cached stats of files older than the index. A fresh copy would look newer than
      // a same-size edit made in the same second and hide it, so keep the original timestamp.
      const seconds = Math.floor(fs.statSync(current).mtimeMs / 1000);
      fs.utimesSync(index, seconds, seconds);
    }
    const env = { GIT_INDEX_FILE: index };
    const hookStateTracked = git(root, ['ls-files', '--', ...HOOK_STATE_DIRS], env) !== '';
    git(root, ['add', '-A'], env);
    if (!hookStateTracked) {
      const untrack = ['rm', '-r', '-f', '-q', '--cached', '--ignore-unmatch', '--'];
      git(root, [...untrack, ...HOOK_STATE_DIRS], env);
    }
    return git(root, ['write-tree'], env);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function headCommit(root) {
  const r = sh('git', ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { cwd: root });
  return r.code === 0 && r.out ? r.out : null;
}

function inPlace(reason) {
  return { mode: 'in-place', reason };
}

function inPlaceReason({ root, readonly, config, disabled, isFlow, prior }) {
  if (disabled) return 'requested';
  if (config?.isolation === false) return 'disabled in config';
  // Writable flow steps build on each other in one workspace; the flow owns that workspace.
  if (isFlow && !readonly) return 'flow step';
  // Harness sessions are bound to their directory, so a follow-up stays where it started.
  if (prior && !prior.isolation?.path) return 'continues an in-place session';
  if (!headCommit(root)) return 'no git commit to branch from';
  if (fs.existsSync(path.join(root, '.gitmodules'))) return 'repository has submodules';
  return null;
}

export function isPendingIsolation(job) {
  return job?.isolation?.mode === 'worktree' && job.isolation.state === 'pending';
}

function assertPathIdle(root, isolatedPath) {
  const busy = (loadState(root).jobs || []).find(
    (j) => j.isolation?.path === isolatedPath && liveJobStatus(j) === 'running'
  );
  if (busy) die(`job ${busy.id} is still using this session's workspace; wait for it or cancel it`);
}

/**
 * Decide where a job runs and pin the code it sees. Called at dispatch, so later edits in the
 * caller's workspace never change what the job reads. Directories are created by the worker.
 */
export function planIsolation({
  id,
  root,
  cwd,
  readonly,
  config,
  disabled,
  isFlow,
  prior,
  tree: pinned,
}) {
  const reason = inPlaceReason({ root, readonly, config, disabled, isFlow, prior });
  if (reason) return inPlace(reason);

  const slug = path.basename(workspaceTrajectoryDir(root));
  const target = prior?.isolation?.path || path.join(isolatedHome(), slug, id);
  if (prior) assertPathIdle(root, target);
  const subdir = path.relative(realpathNative(root), realpathNative(cwd));
  const place = { path: target, exec_cwd: path.join(target, subdir) };

  const holder = (loadState(root).jobs || []).find(
    (j) => isPendingIsolation(j) && j.isolation.path === target
  );
  if (holder && fs.existsSync(target)) {
    const { head, tree, base, branch } = holder.isolation;
    const shared = { ...place, head, tree, base, branch, reused: true };
    return readonly
      ? { ...shared, mode: 'pending-view', state: 'active' }
      : { ...shared, mode: 'worktree', state: 'active', supersedes: holder.id };
  }

  const head = headCommit(root);
  const tree = pinned || captureTree(root);
  if (readonly) return { ...place, mode: 'snapshot', state: 'active', head, tree };
  const clean = git(root, ['rev-parse', 'HEAD^{tree}']) === tree;
  const base = clean
    ? head
    : git(
        root,
        ['commit-tree', tree, '-p', head, '-m', 'cospan: uncommitted work'],
        COMMIT_IDENTITY
      );
  return {
    ...place,
    mode: 'worktree',
    state: 'active',
    head,
    tree,
    base,
    branch: `cospan/${id}`,
    ...(holder ? { supersedes: holder.id } : {}),
  };
}

function removeWorktree(root, isolation) {
  const rel = path.relative(isolatedHome(), isolation.path);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`refusing to remove a directory outside ${isolatedHome()}: ${isolation.path}`);
  }
  sh('git', ['worktree', 'remove', '--force', isolation.path], { cwd: root });
  fs.rmSync(isolation.path, { recursive: true, force: true });
  sh('git', ['worktree', 'prune'], { cwd: root });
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
  if (!isolation?.path || isolation.reused) return;
  try {
    if (fs.existsSync(isolation.path)) removeWorktree(root, isolation);
    fs.mkdirSync(path.dirname(isolation.path), { recursive: true });
    if (isolation.mode === 'worktree') {
      const add = ['worktree', 'add', '-q', '-b', isolation.branch];
      git(root, [...add, isolation.path, isolation.base]);
    } else {
      git(root, [
        'worktree',
        'add',
        '-q',
        '--detach',
        '--no-checkout',
        isolation.path,
        isolation.head,
      ]);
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

/** Directories the target must not write to, and the reason when the OS cannot enforce it. */
export function writeGuardPlan({ root, isolation, readonly, permissions }) {
  const isolated = Boolean(isolation?.path);
  if (!readonly && !isolated) return null;
  const common = gitCommonDir(root);
  const denyRoots = [root];
  // A snapshot itself stays writable: it is discarded anyway, and harness hooks that keep state
  // in the working directory can otherwise fail forever and stop the agent from finishing.
  if (isolation?.mode === 'pending-view') denyRoots.push(isolation.path);
  if (readonly && common) denyRoots.push(common);
  const allowRoots = !readonly && common ? [common] : [];
  if (!isolated) allowRoots.push(...HOOK_STATE_DIRS.map((dir) => path.join(root, dir)));
  const unavailable = writeGuardUnavailableReason({ denyRoots, permissions });
  return { denyRoots, allowRoots, unavailable };
}

function changedFiles(isolation, tree) {
  const out = git(isolation.path, ['diff', '--name-status', '--no-renames', isolation.base, tree]);
  return out ? out.split('\n').map((line) => line.replace('\t', ' ')) : [];
}

/**
 * Close a job's workspace: drop snapshots and untouched worktrees, keep changed worktrees for
 * the user to accept or reject. Safe to call twice.
 */
export function settleIsolation(jobId, root) {
  const job = (loadState(root).jobs || []).find((j) => j.id === jobId);
  const isolation = job?.isolation;
  if (!isolation?.path || isolation.state !== 'active') return isolation || null;
  let next;
  if (isolation.mode === 'pending-view') {
    next = { state: 'released' };
  } else if (isolation.mode === 'snapshot' || !fs.existsSync(isolation.path)) {
    removeWorktree(root, isolation);
    next = { state: 'released' };
  } else {
    const resultTree = captureTree(isolation.path);
    const files = changedFiles(isolation, resultTree);
    if (files.length === 0) removeWorktree(root, isolation);
    next = files.length
      ? { state: 'pending', result_tree: resultTree, files }
      : { state: 'released', files };
  }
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

/** Finished-but-unsettled jobs count as pending so a crash never strands their changes. */
export function requirePendingIsolation(job, root) {
  if (liveJobStatus(job) === 'running') die(`job ${job.id} is still running`);
  const isolation =
    job.isolation?.state === 'active' ? settleIsolation(job.id, root) : job.isolation;
  if (isolation?.mode !== 'worktree' || isolation.state !== 'pending') {
    const why = isolation?.state ? `its changes are ${isolation.state}` : 'it ran in place';
    die(`job ${job.id} has no isolated changes to act on (${why})`);
  }
  if (!fs.existsSync(isolation.path)) die(`isolated workspace is missing: ${isolation.path}`);
  return isolation;
}

export function isolatedPatch(isolation) {
  const tree = captureTree(isolation.path);
  // Raw output: trimming would corrupt a patch that ends in a blank context line.
  const r = spawnSync('git', ['diff', '--binary', '--no-renames', isolation.base, tree], {
    cwd: isolation.path,
    maxBuffer: 1024 * 1024 * 1024,
    windowsHide: true,
  });
  if (r.status !== 0) throw new Error(`cannot read isolated changes: ${r.stderr || r.error}`);
  return r.stdout;
}

export function isolatedStat(isolation) {
  return git(isolation.path, ['diff', '--stat', isolation.base, captureTree(isolation.path)]);
}

/**
 * Apply or drop a job's isolated changes. The patch is saved beside the job first, so a rejected
 * change can still be recovered. Accepting edits files only: nothing is staged or committed.
 */
export function resolveIsolation(job, root, decision) {
  const isolation = requirePendingIsolation(job, root);
  const patchFile = job.result_file.replace(/\.result\.md$/u, '.patch');
  fs.writeFileSync(patchFile, isolatedPatch(isolation));
  if (decision === 'accepted') {
    const r = sh('git', ['apply', '--binary', '--whitespace=nowarn', patchFile], { cwd: root });
    if (r.code !== 0) {
      die(
        `the changes of ${job.id} conflict with your current files; nothing was applied.\n` +
          `${r.err}\nThe isolated copy is kept at ${isolation.path}`
      );
    }
  }
  removeWorktree(root, isolation);
  updateState((state) => {
    const j = state.jobs.find((x) => x.id === job.id);
    if (j) j.isolation = { ...j.isolation, state: decision, patch_file: patchFile };
  }, root);
  return { patchFile, files: isolation.files || [] };
}
