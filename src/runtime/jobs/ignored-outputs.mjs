import fs from 'node:fs';
import path from 'node:path';
import { git } from './git-tree.mjs';

// Ignored files every tool recreates by itself. Anything else ignored may be what was asked for.
const CACHE_NAMES = new Set([
  ...['.omx', '.omc', '.DS_Store', 'node_modules', '__pycache__', '.venv', 'venv', 'target'],
  ...['.pytest_cache', '.mypy_cache', '.ruff_cache', '.cache', '.turbo', '.next', '.nuxt'],
  ...['.gradle', '.eslintcache'],
]);
const CACHE_SUFFIXES = ['.pyc', '.tsbuildinfo'];

function isCache(relative) {
  return (
    CACHE_SUFFIXES.some((suffix) => relative.endsWith(suffix)) ||
    relative.split('/').some((segment) => CACHE_NAMES.has(segment))
  );
}

/**
 * Ignored files and directories (ending in `/`) below `root`, caches left out. They never go into
 * a patch: they can be large, and hold secrets that must not enter the repository's objects.
 */
export function listIgnoredOutputs(root) {
  const args = ['ls-files', '-z', '-o', '-i', '--exclude-standard', '--directory'];
  return git(root, args)
    .split('\0')
    .filter((p) => p && !isCache(p));
}

// Whether anything has this name, a symbolic link to a missing file included.
const isTaken = (p) => fs.lstatSync(p, { throwIfNoEntry: false }) !== undefined;

function move(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.renameSync(from, to);
  } catch (error) {
    if (error.code !== 'EXDEV') throw error;
    // Another volume: copy under a temporary name, so an interrupted copy never looks complete.
    const partial = `${to}.cospan-partial`;
    fs.rmSync(partial, { recursive: true, force: true });
    const exact = { recursive: true, verbatimSymlinks: true, preserveTimestamps: true };
    fs.cpSync(from, partial, exact);
    fs.renameSync(partial, to);
    fs.rmSync(from, { recursive: true, force: true });
  }
}

/** Move outputs between two directories. Whatever already exists at the target stays there. */
export function moveOutputs(from, to, outputs) {
  const moved = [];
  const kept = [];
  for (const output of outputs) {
    // Git marks directories with a trailing slash, which would make lstat follow a link.
    const name = output.replace(/\/$/u, '');
    const source = path.join(from, name);
    if (!isTaken(source)) continue;
    const target = path.join(to, name);
    if (isTaken(target)) kept.push(output);
    else {
      move(source, target);
      moved.push(output);
    }
  }
  return { moved, kept };
}
