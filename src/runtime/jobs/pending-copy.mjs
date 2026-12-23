import fs from 'node:fs';
import path from 'node:path';
import { git } from './git-tree.mjs';

/*
 * A readonly follow-up has to run in the directory its session belongs to, which can hold a
 * change nobody has decided on. The OS cannot always keep it from writing there, so the whole
 * directory and its git state are copied first and put back afterwards.
 */
const GIT_FILES = ['index', 'HEAD'];
const keptDir = (isolation) => `${isolation.path}.kept`;

const adminDir = (directory) => git(directory, ['rev-parse', '--absolute-git-dir']);

function isCopyable(source) {
  const stat = fs.lstatSync(source);
  return stat.isFile() || stat.isDirectory() || stat.isSymbolicLink();
}

export function keepPendingCopy(isolation) {
  const kept = keptDir(isolation);
  const partial = `${kept}.partial`;
  fs.rmSync(partial, { recursive: true, force: true });
  fs.mkdirSync(partial);
  fs.cpSync(isolation.path, path.join(partial, 'files'), {
    recursive: true,
    preserveTimestamps: true,
    verbatimSymlinks: true,
    mode: fs.constants.COPYFILE_FICLONE, // shares disk blocks where the file system can
    filter: isCopyable,
  });
  for (const name of GIT_FILES) {
    fs.copyFileSync(path.join(adminDir(isolation.path), name), path.join(partial, name));
  }
  fs.writeFileSync(path.join(partial, 'commit'), git(isolation.path, ['rev-parse', 'HEAD']));
  fs.renameSync(partial, kept); // from here on the copy is complete
}

/** Put the kept state back. Safe to repeat after a crash at any point. */
export function restorePendingCopy(isolation) {
  const kept = keptDir(isolation);
  fs.rmSync(`${kept}.partial`, { recursive: true, force: true });
  if (!fs.existsSync(kept)) return;
  const files = path.join(kept, 'files');
  if (fs.existsSync(files)) {
    fs.rmSync(isolation.path, { recursive: true, force: true });
    fs.renameSync(files, isolation.path);
  }
  const admin = adminDir(isolation.path);
  fs.copyFileSync(path.join(kept, 'HEAD'), path.join(admin, 'HEAD'));
  git(isolation.path, ['update-ref', 'HEAD', fs.readFileSync(path.join(kept, 'commit'), 'utf8')]);
  fs.copyFileSync(path.join(kept, 'index'), path.join(admin, 'index'));
  fs.rmSync(kept, { recursive: true, force: true });
}
