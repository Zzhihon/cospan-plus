import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { COSPAN_BIN, FAKE_FILES } from './paths.mjs';

export function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

export function setup(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cospan-iso-')));
  const repo = path.join(base, 'repo');
  const home = path.join(base, 'home');
  fs.mkdirSync(repo);
  fs.mkdirSync(home);
  git(repo, 'init', '-q');
  git(repo, 'config', 'core.autocrlf', 'false'); // Git for Windows turns it on by default
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'secret.env\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'init');
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const cospan = (args, env = {}) => {
    const r = spawnSync(process.execPath, [COSPAN_BIN, ...args], {
      cwd: repo,
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        COSPAN_HOME: home,
        COSPAN_CONFIG_DIR: home,
        COSPAN_DEPTH: '',
        CLAUDE_BIN: FAKE_FILES.claude,
        AGY_BIN: FAKE_FILES.agy,
        COSPAN_STARTUP_RETRY_MS: '1',
        ...env,
      },
    });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  const run = (args, env) => {
    const sent = cospan([...args, '--json', '--prompt', 'work'], env);
    assert.equal(sent.code, 0, sent.err);
    const id = JSON.parse(sent.out).job_id;
    const waited = cospan(['wait', id, '--timeout', '20s']);
    return { id, waited, job: JSON.parse(cospan(['status', id]).out) };
  };
  const read = (name) => fs.readFileSync(path.join(repo, name), 'utf8');
  return { base, repo, home, cospan, run, read };
}

export function fakeAgent(base, body) {
  const file = path.join(base, 'fake-custom.mjs');
  fs.writeFileSync(
    file,
    `import fs from 'node:fs';\n${body}\n` +
      "console.log(JSON.stringify({ type: 'result', subtype: 'success', session_id: 's1', " +
      'result: globalThis.reply || String(process.cwd()) }));\n',
    { mode: 0o755 }
  );
  return file;
}
