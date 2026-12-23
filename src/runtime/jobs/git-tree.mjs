import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { sh } from './envelope.mjs';
import { gitCommonDir } from './repo-family.mjs';

/** Per-project state that harness hooks write even during read-only work. */
export const HOOK_STATE_DIRS = ['.omx', '.omc'];

// Ignored files anyone can recreate; other ignored files an agent wrote may be its deliverable.
const REBUILDABLE = new Set([
  ...HOOK_STATE_DIRS,
  ...['node_modules', '__pycache__', '.venv', 'venv', '.pytest_cache', '.mypy_cache'],
  ...['.ruff_cache', '.cache', '.next', '.turbo', 'target', 'dist', 'build', 'out', 'coverage'],
  '.DS_Store',
]);

export function git(cwd, args, { env = null, input } = {}) {
  const r = sh('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd,
    ...(input === undefined ? {} : { input }),
    ...(env ? { env: { ...process.env, ...env } } : {}),
  });
  if (r.code !== 0) throw new Error(`git ${args[0]} failed: ${r.err || `exit ${r.code}`}`);
  return r.out;
}

/**
 * Write the working tree (tracked, modified, and untracked files, plus the ignored paths in
 * `force`) as a git tree without touching the index or any ref. The tree id identifies the
 * exact code state.
 */
export function captureTree(root, { force = [] } = {}) {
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
    const hookStateTracked = git(root, ['ls-files', '--', ...HOOK_STATE_DIRS], { env }) !== '';
    git(root, ['add', '-A'], { env });
    if (force.length) {
      const fromStdin = ['--pathspec-from-file=-', '--pathspec-file-nul'];
      const input = force.join('\0');
      git(root, ['--literal-pathspecs', 'add', '-A', '-f', ...fromStdin], { env, input });
    }
    if (!hookStateTracked) {
      const untrack = ['rm', '-r', '-f', '-q', '--cached', '--ignore-unmatch', '--'];
      git(root, [...untrack, ...HOOK_STATE_DIRS], { env });
    }
    return git(root, ['write-tree'], { env });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Ignored paths below `root`: `keep` may be somebody's output, `drop` can be rebuilt. */
export function ignoredOutputs(root) {
  const list = ['ls-files', '-z', '-o', '-i', '--exclude-standard', '--directory'];
  const all = git(root, list).split('\0').filter(Boolean);
  const rebuildable = (p) => p.endsWith('.pyc') || p.split('/').some((s) => REBUILDABLE.has(s));
  return { keep: all.filter((p) => !rebuildable(p)), drop: all.filter(rebuildable) };
}

/** Submodules and nested repositories: git stores only a commit id for them, not their files. */
export function gitlinks(root, tree) {
  const entries = git(root, ['ls-tree', '-r', '-z', tree]).split('\0');
  return entries.filter((e) => e.startsWith('160000 ')).map((e) => e.slice(e.indexOf('\t') + 1));
}

export function changedFiles(root, base, tree) {
  const args = ['diff-tree', '-r', '--name-status', '--no-renames', '--no-color', base, tree];
  const out = git(root, args);
  return out ? out.split('\n').map((line) => line.replace('\t', ' ')) : [];
}

export function diffStat(root, base, tree) {
  return git(root, ['diff-tree', '-r', '--stat', '--no-ext-diff', '--no-color', base, tree]);
}

/** A patch `git apply` can always read, whatever diff settings the user has. */
export function patchBetween(root, base, tree) {
  const format = ['--binary', '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color'];
  const prefixes = ['--src-prefix=a/', '--dst-prefix=b/'];
  // Raw output: trimming would corrupt a patch that ends in a blank context line.
  const r = spawnSync('git', ['diff-tree', '-r', '-p', ...format, ...prefixes, base, tree], {
    cwd: root,
    maxBuffer: 1024 * 1024 * 1024,
    windowsHide: true,
  });
  if (r.status !== 0) throw new Error(`cannot read isolated changes: ${r.stderr || r.error}`);
  return r.stdout;
}

/** Put a worktree's files back to `tree`, removing anything added since. */
export function restoreTree(root, tree, head) {
  const { keep } = ignoredOutputs(root);
  git(root, ['read-tree', captureTree(root, { force: keep })]);
  git(root, ['read-tree', '--reset', '-u', tree]);
  git(root, ['read-tree', head]);
}

/** Unregister one worktree and nothing else: `git worktree prune` would also drop others. */
export function unregisterWorktree(root, worktree) {
  const r = sh('git', ['worktree', 'remove', '--force', worktree], { cwd: root });
  if (r.code === 0) return;
  const admin = path.join(gitCommonDir(root) || '', 'worktrees');
  if (!fs.existsSync(admin)) return;
  for (const name of fs.readdirSync(admin)) {
    try {
      const pointer = fs.readFileSync(path.join(admin, name, 'gitdir'), 'utf8').trim();
      if (path.resolve(path.dirname(pointer)) === path.resolve(worktree)) {
        fs.rmSync(path.join(admin, name), { recursive: true, force: true });
      }
    } catch {}
  }
}
