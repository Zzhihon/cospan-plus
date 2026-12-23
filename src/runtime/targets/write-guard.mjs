import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { realpathNative } from './config.mjs';

const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
let probed = null;

function canonical(target) {
  const full = path.resolve(target);
  try {
    return realpathNative(full);
  } catch {
    // Not created yet: the OS still matches the real path of the directory it will appear in.
    const parent = path.dirname(full);
    return parent === full ? full : path.join(canonical(parent), path.basename(full));
  }
}

function contains(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// Fails when cospan itself already runs inside a sandbox (nesting is not allowed on macOS).
function sandboxExecWorks() {
  if (probed === null) {
    const r = spawnSync(SANDBOX_EXEC, ['-p', '(version 1)(allow default)', '/usr/bin/true'], {
      windowsHide: true,
    });
    probed = r.status === 0;
  }
  return probed;
}

/** Why the OS write guard cannot be used here, or null when it can. */
export function writeGuardUnavailableReason({ denyRoots, permissions }) {
  if (process.platform !== 'darwin') return `no OS write guard on ${process.platform}`;
  // Restricted runs use the harness's own sandbox, which cannot start inside another one.
  if (permissions === 'restricted') return 'restricted mode uses the harness sandbox';
  const home = canonical(os.homedir());
  if (denyRoots.some((root) => contains(canonical(root), home))) {
    return 'workspace contains the home directory';
  }
  if (!fs.existsSync(SANDBOX_EXEC) || !sandboxExecWorks()) return 'sandbox-exec is unavailable';
  return null;
}

const PROFILE_VARIABLES = {
  claude: ['CLAUDE_CONFIG_DIR'],
  codex: ['CODEX_HOME'],
  dsh: ['DSH_HOME'],
  acpx: ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'DSH_HOME'],
};

/**
 * Whether the guard would block the CLI's own state. Some keep their profile next to their
 * executable, others where a variable says; when that is inside a protected directory, the CLI
 * has to run without the guard.
 */
export function guardWouldBlockLauncher({ denyRoots }, { target, binary, env, cwd }) {
  const profiles = (PROFILE_VARIABLES[target] || [])
    .map((name) => env[name])
    .filter(Boolean)
    .map((profile) => path.resolve(cwd, profile)); // the CLI reads it from where it runs
  const roots = denyRoots.map(canonical);
  return [binary, ...profiles].some((p) => roots.some((root) => contains(root, canonical(p))));
}

const quote = (p) => `"${canonical(p).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;

/** Wrap a command so the OS denies writes below `denyRoots`, except below `allowRoots`. */
export function wrapWithWriteGuard(spawnCmd, { denyRoots, allowRoots = [] }) {
  const rules = [
    '(version 1)',
    '(allow default)',
    ...denyRoots.map((p) => `(deny file-write* (subpath ${quote(p)}))`),
    ...allowRoots.map((p) => `(allow file-write* (subpath ${quote(p)}))`),
  ];
  return {
    ...spawnCmd,
    cmd: SANDBOX_EXEC,
    args: ['-p', rules.join(''), spawnCmd.cmd, ...spawnCmd.args],
  };
}
