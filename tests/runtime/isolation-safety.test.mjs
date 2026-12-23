import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fakeAgent, git, setup } from '../helpers/isolation.mjs';
import { COSPAN_BIN } from '../helpers/paths.mjs';
import { deleteBoardJob } from '../../src/hosts/sidebar/state.mjs';
import { buildTargetEnv } from '../../src/runtime/targets/config.mjs';
import { normalizeChannelEntry } from '../../src/runtime/targets/fallback.mjs';
import { explainProxyRefusal } from '../../src/runtime/targets/proxy-check.mjs';

const darwinOnly = { skip: process.platform !== 'darwin' };
const posixOnly = { skip: process.platform === 'win32' };

const send = (cospan, args, env) => {
  const r = cospan([...args, '--json', '--prompt', 'work'], env);
  assert.equal(r.code, 0, r.err);
  return JSON.parse(r.out).job_id;
};
const statusOf = (cospan, id) => JSON.parse(cospan(['status', id]).out);

async function until(check, what) {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`timed out waiting until ${what}`);
}

/** An agent that writes `file`, then waits until `<base>/go` exists. */
function waitingAgent(base, file) {
  const go = JSON.stringify(path.join(base, 'go'));
  return fakeAgent(
    base,
    `fs.writeFileSync(${JSON.stringify(file)}, 'half');
     for (let i = 0; i < 400 && !fs.existsSync(${go}); i += 1) {
       await new Promise((r) => setTimeout(r, 25));
     }
     fs.writeFileSync(${JSON.stringify(file)}, 'whole');`
  );
}

test('personal git diff settings change neither what is applied nor the saved patch', (t) => {
  const { base, repo, cospan, run, read } = setup(t);
  fs.mkdirSync(path.join(repo, 'src'));
  fs.writeFileSync(path.join(repo, 'src', 'old.js'), 'one\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'src');
  git(repo, 'config', 'diff.noprefix', 'true');
  git(repo, 'config', 'color.ui', 'always');
  git(repo, 'config', 'diff.external', 'true');
  const bin = fakeAgent(
    base,
    "fs.writeFileSync('src/new.js', 'new\\n'); fs.writeFileSync('src/old.js', 'two\\n');"
  );
  const first = run(['send', '--to', 'claude'], { CLAUDE_BIN: bin });
  assert.deepEqual(first.job.isolation.files, ['A src/new.js', 'M src/old.js']);
  const { patchFile } = JSON.parse(cospan(['reject', first.id, '--json']).out);
  git(repo, 'apply', patchFile);
  assert.equal(read('src/new.js'), 'new\n');
  git(repo, 'checkout', '-q', '.');
  fs.rmSync(path.join(repo, 'src', 'new.js'));

  const second = run(['send', '--to', 'claude'], { CLAUDE_BIN: bin });
  assert.equal(cospan(['accept', second.id]).code, 0);
  assert.equal(read('src/new.js'), 'new\n');
  assert.equal(read('src/old.js'), 'two\n');
  assert.equal(fs.existsSync(path.join(repo, 'new.js')), false);
});

test('a change cannot be decided, or continued twice, while a follow-up works on it', async (t) => {
  const { base, repo, cospan, run } = setup(t);
  const first = run(['send', '--to', 'claude'], { FAKE_CLAUDE_TOUCH_FILE: 'a1.txt' });
  const env = { CLAUDE_BIN: waitingAgent(base, 'a2.txt') };
  const second = send(cospan, ['continue', '--id', first.id], env);
  await until(() => fs.existsSync(path.join(first.job.isolation.path, 'a2.txt')), 'it started');

  for (const decision of ['accept', 'reject']) {
    assert.match(cospan([decision, first.id]).err, /still using this session's workspace/);
  }
  const twice = cospan(['continue', '--id', first.id, '--prompt', 'x'], env);
  assert.match(twice.err, /still using this session's workspace/);

  fs.writeFileSync(path.join(base, 'go'), '');
  assert.equal(cospan(['wait', second, '--timeout', '20s']).code, 0);
  assert.equal(cospan(['accept', second]).code, 0);
  assert.equal(fs.readFileSync(path.join(repo, 'a2.txt'), 'utf8'), 'whole');
  assert.ok(fs.existsSync(path.join(repo, 'a1.txt')));
});

test('a readonly follow-up without the OS guard leaves the pending change as it was', (t) => {
  const { base, cospan, run } = setup(t);
  const first = run(['send', '--to', 'claude'], { FAKE_CLAUDE_TOUCH_FILE: 'b.txt' });
  const before = cospan(['diff', first.id]).out;
  const bin = fakeAgent(
    base,
    "fs.writeFileSync('b.txt', 'spoiled'); fs.writeFileSync('extra.txt', 'x'); fs.rmSync('a.txt');"
  );
  // Restricted mode uses the harness sandbox instead of the guard, as on Linux and Windows.
  const view = run(['continue', '--id', first.id, '--readonly', '--restricted'], {
    CLAUDE_BIN: bin,
  });
  assert.equal(view.job.isolation.mode, 'pending-view');
  assert.match(view.waited.out, /\(undone\)/);
  assert.equal(cospan(['diff', first.id]).out, before);
  assert.equal(cospan(['accept', first.id]).code, 0);
});

test(
  'the guard protects the original index and branches but lets an agent commit',
  darwinOnly,
  (t) => {
    const { base, repo, cospan, run } = setup(t);
    const head = git(repo, 'rev-parse', 'HEAD');
    fs.writeFileSync(path.join(repo, 'mine.txt'), 'not staged\n');
    const bin = fakeAgent(
      base,
      `const { spawnSync } = await import('node:child_process');
     const run = (...a) => spawnSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@a', ...a]);
     fs.writeFileSync('c.txt', 'c\\n');
     globalThis.reply = 'codes ' + [
       run('add', '-A').status, run('commit', '-qm', 'agent').status,
       run('-C', ${JSON.stringify(repo)}, 'add', 'mine.txt').status === 0,
       run('update-ref', 'refs/heads/other', 'HEAD').status === 0,
     ].join(' ');`
    );
    const { id, waited } = run(['send', '--to', 'claude'], { CLAUDE_BIN: bin });
    assert.match(waited.out, /codes 0 0 false false/);
    assert.equal(git(repo, 'diff', '--cached', '--name-only'), '');
    assert.equal(git(repo, 'branch', '--list', 'other'), '');
    assert.equal(cospan(['accept', id]).code, 0);
    assert.equal(git(repo, 'rev-parse', 'HEAD'), head);
    assert.ok(fs.existsSync(path.join(repo, 'c.txt')), 'committed work is part of the change');
  }
);

test('a repository the agent created is never thrown away', (t) => {
  const { base, cospan, run } = setup(t);
  const bin = fakeAgent(
    base,
    `const { spawnSync } = await import('node:child_process');
     fs.mkdirSync('sub'); fs.writeFileSync('sub/work.txt', 'precious');
     const git = (...a) => spawnSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@a', ...a],
       { cwd: 'sub' });
     git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'x');`
  );
  const { id, waited, job } = run(['send', '--to', 'claude'], { CLAUDE_BIN: bin });
  assert.match(waited.out, /repositories a patch cannot carry: sub/);
  const nested = path.join(job.isolation.path, 'sub');
  for (const decision of ['accept', 'reject']) {
    assert.match(cospan([decision, id]).err, /created git repositories of its own \(sub\)/);
    assert.equal(fs.readFileSync(path.join(nested, 'work.txt'), 'utf8'), 'precious');
  }
  fs.rmSync(path.join(nested, '.git'), { recursive: true, force: true });
  assert.equal(cospan(['accept', id]).code, 0);
});

test('an unsettled workspace keeps the answer and the files, and cannot be overwritten', (t) => {
  const { base, repo, cospan, run } = setup(t);
  const bin = fakeAgent(
    base,
    `const { spawnSync } = await import('node:child_process');
     fs.mkdirSync('sub'); fs.writeFileSync('sub/work.txt', 'precious');
     spawnSync('git', ['init', '-q'], { cwd: 'sub' });
     globalThis.reply = 'the answer';`
  );
  const { id, waited, job } = run(['send', '--to', 'claude'], { CLAUDE_BIN: bin });
  assert.equal(waited.code, 0, waited.out);
  assert.match(waited.out, /the answer/);
  assert.match(waited.out, /Could not collect the isolated changes/);
  const again = cospan(['continue', '--id', id, '--prompt', 'x'], { CLAUDE_BIN: bin });
  assert.match(again.err, /still has changes in/);
  const file = path.join(job.isolation.path, 'sub', 'work.txt');
  assert.equal(fs.readFileSync(file, 'utf8'), 'precious');
  fs.rmSync(path.join(job.isolation.path, 'sub', '.git'), { recursive: true, force: true });
  assert.equal(cospan(['accept', id]).code, 0);
  assert.equal(fs.readFileSync(path.join(repo, 'sub', 'work.txt'), 'utf8'), 'precious');
});

test('files git ignores reach the user, never replace theirs, and stay out of git', (t) => {
  const { base, repo, cospan, run, read } = setup(t);
  fs.appendFileSync(path.join(repo, '.gitignore'), 'reports/\ndist/\n*.tsbuildinfo\n');
  fs.writeFileSync(path.join(repo, 'secret.env'), 'mine');
  const bin = fakeAgent(
    base,
    `for (const d of ['reports', 'dist', 'node_modules']) {
       fs.mkdirSync(d); fs.writeFileSync(d + '/f', d);
     }
     fs.writeFileSync('secret.env', 'AGENT-SECRET'); fs.writeFileSync('x.tsbuildinfo', '');
     fs.writeFileSync('a.txt', 'changed\\n');`
  );
  fs.appendFileSync(path.join(repo, '.gitignore'), 'node_modules/\n');
  const { id, waited, job } = run(['send', '--to', 'claude'], { CLAUDE_BIN: bin });
  assert.deepEqual(job.isolation.files, ['M a.txt']);
  assert.deepEqual([...job.isolation.outputs].sort(), ['dist/', 'reports/', 'secret.env']);
  assert.match(waited.out, /- dist\/ \(ignored by git\)/);
  assert.doesNotMatch(cospan(['diff', id]).out, /AGENT-SECRET/);
  assert.equal(git(repo, 'rev-list', '--all', '--objects').includes('secret.env'), false);

  const accepted = cospan(['accept', id]);
  assert.equal(accepted.code, 0, accepted.err);
  assert.equal(read('a.txt'), 'changed\n');
  assert.equal(read('reports/f'), 'reports');
  assert.equal(read('secret.env'), 'mine');
  const saved = /versions are in (.+): secret\.env/u.exec(accepted.out)[1];
  assert.equal(fs.readFileSync(path.join(saved, 'secret.env'), 'utf8'), 'AGENT-SECRET');
});

test('ignored files alone still wait for a decision, and a refused accept keeps them', (t) => {
  const { base, repo, cospan, run } = setup(t);
  fs.appendFileSync(path.join(repo, '.gitignore'), 'dist/\n');
  const only = fakeAgent(base, "fs.mkdirSync('dist'); fs.writeFileSync('dist/app.js', 'app');");
  const first = run(['send', '--to', 'claude'], { CLAUDE_BIN: only });
  assert.equal(first.job.isolation.state, 'pending');
  assert.equal(cospan(['accept', first.id]).code, 0);
  assert.ok(fs.existsSync(path.join(repo, 'dist', 'app.js')));

  fs.rmSync(path.join(repo, 'dist'), { recursive: true });
  const both = fakeAgent(
    base,
    "fs.mkdirSync('dist'); fs.writeFileSync('dist/app.js', 'app'); fs.writeFileSync('a.txt', 'x');"
  );
  const second = run(['send', '--to', 'claude'], { CLAUDE_BIN: both });
  fs.writeFileSync(path.join(repo, 'a.txt'), 'edited meanwhile\n');
  assert.match(cospan(['accept', second.id]).err, /nothing was applied/);
  assert.ok(fs.existsSync(path.join(second.job.isolation.path, 'dist', 'app.js')));
  assert.equal(fs.existsSync(path.join(repo, 'dist')), false);
});

test('deleting a crashed job from the board never strands its changes', posixOnly, async (t) => {
  const { base, repo, home, cospan } = setup(t);
  const id = send(cospan, ['send', '--to', 'claude'], { CLAUDE_BIN: waitingAgent(base, 'w.txt') });
  await until(() => statusOf(cospan, id).target_pid, 'the agent runs');
  const job = statusOf(cospan, id);
  await until(() => fs.existsSync(path.join(job.isolation.path, 'w.txt')), 'it wrote a file');
  process.kill(job.pid, 'SIGKILL');
  process.kill(job.target_pid, 'SIGKILL');
  await until(() => statusOf(cospan, id).status === 'crashed', 'the crash shows');

  const saved = { home: process.env.COSPAN_HOME, dir: process.env.COSPAN_CONFIG_DIR };
  Object.assign(process.env, { COSPAN_HOME: home, COSPAN_CONFIG_DIR: home });
  try {
    const deleted = deleteBoardJob(repo, id);
    assert.equal(deleted.ok, false);
    assert.match(JSON.stringify(deleted), /waiting for a decision/);
  } finally {
    for (const [key, value] of [
      ['COSPAN_HOME', saved.home],
      ['COSPAN_CONFIG_DIR', saved.dir],
    ]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  assert.equal(cospan(['accept', id]).code, 0);
  assert.ok(fs.existsSync(path.join(repo, 'w.txt')));
});

test('a job started by an isolated job works in that same private directory', (t) => {
  const { base, run } = setup(t);
  const inner = path.join(base, 'inner');
  fs.mkdirSync(inner);
  const innerBin = fakeAgent(inner, "globalThis.reply = 'inner in ' + process.cwd();");
  const bin = fakeAgent(
    base,
    `const { spawnSync } = await import('node:child_process');
     const r = spawnSync(process.execPath, [${JSON.stringify(COSPAN_BIN)}, 'send', '--to', 'claude',
       '--readonly', '--wait', '--prompt', 'x'], {
       encoding: 'utf8', env: { ...process.env, CLAUDE_BIN: ${JSON.stringify(innerBin)} },
     });
     globalThis.reply = 'outer in ' + process.cwd() + ' / ' + r.stdout + r.stderr;`
  );
  const { waited } = run(['send', '--to', 'claude', '--readonly'], { CLAUDE_BIN: bin });
  assert.match(waited.out, /workspace=in-place/);
  const place = (who) => new RegExp(`${who} in (\\S+)`, 'u').exec(waited.out)?.[1];
  assert.ok(place('inner'), waited.out);
  assert.equal(place('inner'), place('outer'));
});

test("cleaning up leaves the user's own unreachable worktrees registered", (t) => {
  const { base, repo, run } = setup(t);
  const other = path.join(base, 'other');
  git(repo, 'worktree', 'add', '-q', '--detach', other);
  fs.renameSync(other, `${other}-unplugged`);
  run(['send', '--to', 'claude', '--readonly']);
  assert.match(git(repo, 'worktree', 'list', '--porcelain'), /other/);
});

test('channels keep their exact environment, launcher, and profile access', async (t) => {
  const channel = { HTTPS_PROXY: 'http://a', https_proxy: 'http://b' };
  const withDefault = { defaults: { claude: { env: { HTTPS_PROXY: 'http://d' } } } };
  const env = buildTargetEnv(withDefault, 'claude', channel);
  assert.deepEqual([env.HTTPS_PROXY, env.https_proxy], ['http://a', 'http://b']);
  const single = buildTargetEnv(withDefault, 'claude', { HTTPS_PROXY: 'http://e' });
  assert.deepEqual([single.HTTPS_PROXY, single.https_proxy], ['http://e', 'http://e']);
  const unset = buildTargetEnv(withDefault, 'claude', { HTTPS_PROXY: null });
  assert.equal('https_proxy' in unset, false);
  const target = { defaults: { agy: { env: { HTTPS_PROXY: 'http://c' } } } };
  assert.equal(buildTargetEnv(target, 'agy').https_proxy, 'http://c');
  assert.equal(
    normalizeChannelEntry({ binary: './local/claude' }).binary,
    path.resolve('local/claude')
  );
  assert.equal(normalizeChannelEntry({ binary: 'claude' }).binary, 'claude');

  if (process.platform !== 'darwin') return;
  const { repo, run } = setup(t);
  const profile = path.join(repo, 'profile');
  const { job } = run(['send', '--to', 'claude', '--readonly'], { CLAUDE_CONFIG_DIR: profile });
  assert.match(job.write_guard, /^off \(the CLI keeps its state/);
  // A tool cache in the project is not the CLI's own state.
  const other = run(['send', '--to', 'claude', '--readonly'], {
    CARGO_HOME: path.join(repo, '.cargo'),
    CLAUDE_CONFIG_DIR: '',
  });
  assert.equal(other.job.write_guard, 'on');
});

test('a question is not asked again once the agent has answered anything', (t) => {
  const { base, cospan } = setup(t);
  const count = JSON.stringify(path.join(base, 'count'));
  const file = path.join(base, 'ask.mjs');
  fs.writeFileSync(
    file,
    `import fs from 'node:fs'; fs.appendFileSync(${count}, 'x');
     console.log(JSON.stringify({ type: 'result', is_error: true, result: '503 socket hang up' }));
     process.exit(1);\n`,
    { mode: 0o755 }
  );
  assert.equal(cospan(['ask', '--to', 'claude', '--prompt', 'q'], { CLAUDE_BIN: file }).code, 1);
  assert.equal(fs.readFileSync(path.join(base, 'count'), 'utf8'), 'x');
});

test('a proxy that hangs up cannot hold a failed job', async (t) => {
  const server = net.createServer((socket) => socket.end());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const env = { HTTPS_PROXY: `http://127.0.0.1:${server.address().port}` };
  assert.match(await explainProxyRefusal('codex', env), /closed the connection/);
});
