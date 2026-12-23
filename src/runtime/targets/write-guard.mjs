import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { realpathNative } from './config.mjs';

const SANDBOX_EXEC = '/usr/bin/sandbox-exec';
let probed = null;

function canonical(target) {
  try {
    return realpathNative(target);
  } catch {
    return path.resolve(target);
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

/**
 * Some CLIs keep their profile next to their executable. When that is inside a protected
 * directory the guard would block the CLI's own state, so this launcher has to run without it.
 */
export function guardWouldBlockLauncher({ denyRoots }, binary) {
  const launcher = canonical(binary);
  return denyRoots.some((root) => contains(canonical(root), launcher));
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
