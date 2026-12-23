import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { COSPAN_BIN, FAKE_FILES } from '../helpers/paths.mjs';
import { startupRetryDelayMs } from '../../src/runtime/targets/fallback.mjs';

function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

function setup(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cospan-iso-')));
  const repo = path.join(base, 'repo');
  const home = path.join(base, 'home');
  fs.mkdirSync(repo);
  fs.mkdirSync(home);
  git(repo, 'init', '-q');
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

function fakeAgent(base, body) {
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

test('writable job stays out of the workspace until accepted; dirty work is its base', (t) => {
  const { repo, home, cospan, run, read } = setup(t);
  fs.writeFileSync(path.join(repo, 'a.txt'), 'one\nmine\n');
  const { id, waited, job } = run(['send', '--to', 'claude'], { FAKE_CLAUDE_TOUCH_FILE: 'b.txt' });

  assert.equal(waited.code, 0, waited.err);
  assert.match(waited.out, /\[cospan isolated changes\]/);
  assert.equal(job.isolation.state, 'pending');
  assert.deepEqual(job.isolation.files, ['A b.txt']);
  assert.equal(fs.existsSync(path.join(repo, 'b.txt')), false);
  assert.equal(fs.readFileSync(path.join(job.isolation.path, 'a.txt'), 'utf8'), 'one\nmine\n');

  const diff = cospan(['diff', id]);
  assert.match(diff.out, /\+touched by fake-claude/);
  assert.doesNotMatch(diff.out, /mine/, 'the diff holds only what the agent changed');

  assert.equal(cospan(['accept', id]).code, 0);
  assert.equal(read('b.txt'), 'touched by fake-claude\n');
  assert.equal(read('a.txt'), 'one\nmine\n');
  assert.equal(git(repo, 'diff', '--cached', '--name-only'), '', 'nothing is staged');
  assert.equal(fs.existsSync(job.isolation.path), false);
  assert.equal(git(repo, 'branch', '--list', 'cospan/*'), '');
  assert.match(cospan(['accept', id]).err, /changes are accepted/);
  assert.ok(fs.readdirSync(path.join(home, 'isolated')).length <= 1);
});

test('conflicting accept applies nothing and keeps the copy; reject leaves a usable patch', (t) => {
  const { repo, cospan, run, read } = setup(t);
  const { id, job } = run(['send', '--to', 'claude'], { FAKE_CLAUDE_TOUCH_FILE: 'a.txt' });
  fs.writeFileSync(path.join(repo, 'a.txt'), 'changed meanwhile\n');

  const conflict = cospan(['accept', id]);
  assert.equal(conflict.code, 1);
  assert.match(conflict.err, /nothing was applied/);
  assert.equal(read('a.txt'), 'changed meanwhile\n');
  assert.ok(fs.existsSync(job.isolation.path));

  const rejected = JSON.parse(cospan(['reject', id, '--json']).out);
  assert.equal(fs.existsSync(job.isolation.path), false);
  git(repo, 'checkout', '-q', 'a.txt');
  git(repo, 'apply', rejected.patchFile);
  assert.equal(read('a.txt'), 'touched by fake-claude\n');
});

test('patch survives binary files, deletions, and a trailing blank context line', (t) => {
  const { base, repo, cospan, run, read } = setup(t);
  fs.writeFileSync(path.join(repo, 'ctx.txt'), 'x\n1\n2\n\n');
  fs.writeFileSync(path.join(repo, 'gone.txt'), 'bye\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'more');
  const bin = fakeAgent(
    base,
    "fs.writeFileSync('ctx.txt', 'y\\n1\\n2\\n\\n'); fs.rmSync('gone.txt');" +
      "fs.writeFileSync('z.bin', Buffer.from([0, 255, 1, 0, 10]));"
  );
  const { id } = run(['send', '--to', 'claude'], { CLAUDE_BIN: bin });
  const accepted = cospan(['accept', id]);
  assert.equal(accepted.code, 0, accepted.err);
  assert.equal(read('ctx.txt'), 'y\n1\n2\n\n');
  assert.equal(fs.existsSync(path.join(repo, 'gone.txt')), false);
  assert.deepEqual([...fs.readFileSync(path.join(repo, 'z.bin'))], [0, 255, 1, 0, 10]);
});

test('readonly job sees the dispatch-time code, cites original paths, leaves nothing', (t) => {
  const { base, repo, run } = setup(t);
  fs.writeFileSync(path.join(repo, 'new.txt'), 'untracked\n');
  fs.writeFileSync(path.join(repo, 'secret.env'), 'k=v\n');
  const bin = fakeAgent(
    base,
    'globalThis.reply = `${process.cwd()}/a.txt:1 ` + fs.readdirSync(".").sort().join(",");'
  );
  const { waited, job } = run(['send', '--to', 'claude', '--readonly'], { CLAUDE_BIN: bin });
  assert.equal(job.isolation.mode, 'snapshot');
  assert.equal(job.isolation.state, 'released');
  assert.ok(waited.out.includes(`${repo}/a.txt:1 .git,.gitignore,a.txt,new.txt`), waited.out);
  assert.equal(fs.existsSync(job.isolation.path), false);
  assert.equal(git(repo, 'worktree', 'list').trim().split('\n').length, 1);
});

test(
  'macOS write guard blocks shell writes to the original workspace in both modes',
  { skip: process.platform !== 'darwin' },
  (t) => {
    const { base, repo, run, read } = setup(t);
    const target = JSON.stringify(path.join(repo, 'a.txt'));
    const bin = fakeAgent(
      base,
      `const out = [];
       for (const p of [${target}, 'a.txt']) {
         try { fs.writeFileSync(p, 'overwritten'); out.push('wrote'); }
         catch (e) { out.push(e.code); }
       }
       globalThis.reply = out.join('|');`
    );
    const ro = run(['send', '--to', 'claude', '--readonly'], { CLAUDE_BIN: bin });
    assert.equal(ro.job.write_guard, 'on');
    assert.match(ro.waited.out, /EPERM\|wrote/);
    assert.match(ro.waited.out, /discarded with its snapshot\):\n- M a\.txt/);
    const rw = run(['send', '--to', 'claude'], { CLAUDE_BIN: bin });
    assert.match(rw.waited.out, /EPERM\|wrote/);
    assert.equal(read('a.txt'), 'one\n');
  }
);

test('follow-ups reuse the session directory and extend the pending change', (t) => {
  const { cospan, run } = setup(t);
  const first = run(['send', '--to', 'claude'], { FAKE_CLAUDE_TOUCH_FILE: 'b.txt' });
  const second = run(['continue', '--id', first.id], { FAKE_CLAUDE_TOUCH_FILE: 'c.txt' });
  assert.equal(second.job.isolation.path, first.job.isolation.path);
  assert.deepEqual(second.job.isolation.files, ['A b.txt', 'A c.txt']);
  assert.match(cospan(['accept', first.id]).err, /superseded/);
  assert.equal(cospan(['accept', second.id]).code, 0);

  const ro = run(['send', '--to', 'claude', '--readonly']);
  const again = run(['continue', '--id', ro.id]);
  assert.equal(again.job.isolation.path, ro.job.isolation.path);
  assert.notEqual(again.job.isolation.tree, '', 'a readonly follow-up sees current code');
});

test('--in-place and repositories without commits keep the direct behavior', (t) => {
  const { repo, run } = setup(t);
  const direct = run(['send', '--to', 'claude', '--in-place'], { FAKE_CLAUDE_TOUCH_FILE: 'd.txt' });
  assert.equal(direct.job.isolation.mode, 'in-place');
  assert.ok(fs.existsSync(path.join(repo, 'd.txt')));
});

test('delegation depth is capped and passed to targets', (t) => {
  const { base, cospan, run } = setup(t);
  const blocked = cospan(['send', '--to', 'claude', '--prompt', 'x'], { COSPAN_DEPTH: '2' });
  assert.equal(blocked.code, 1);
  assert.match(blocked.err, /depth limit/);
  const bin = fakeAgent(base, 'globalThis.reply = `depth=${process.env.COSPAN_DEPTH}`;');
  assert.match(run(['send', '--to', 'claude'], { CLAUDE_BIN: bin }).waited.out, /depth=1/);
});

test('transient startup failure is retried, and target env can drop the host proxy', (t) => {
  const { base, home, run } = setup(t);
  fs.writeFileSync(
    path.join(home, 'config.json'),
    JSON.stringify({ defaults: { claude: { env: { HTTPS_PROXY: null, EXTRA: 'yes' } } } })
  );
  const counter = JSON.stringify(path.join(base, 'count'));
  const bin = fakeAgent(
    base,
    `const n = fs.existsSync(${counter}) ? Number(fs.readFileSync(${counter}, 'utf8')) : 0;
     fs.writeFileSync(${counter}, String(n + 1));
     if (n < 2) {
       console.error('error: Eligibility check failed: Post "https://x": Service Unavailable');
       process.exit(1);
     }
     globalThis.reply = \`proxy=\${process.env.HTTPS_PROXY} extra=\${process.env.EXTRA}\`;`
  );
  const { waited, job } = run(['send', '--to', 'claude'], {
    CLAUDE_BIN: bin,
    HTTPS_PROXY: 'http://h',
  });
  assert.equal(waited.code, 0, waited.out);
  assert.equal(job.startup_retries, 2);
  assert.match(waited.out, /proxy=undefined extra=yes/);
});

test('retries never follow tool activity, file changes, quota errors, or cancellation', () => {
  const error = { reason: 'target_error', message: 'Service Unavailable' };
  assert.equal(startupRetryDelayMs({ error, attempt: 0 }), 2000);
  assert.equal(startupRetryDelayMs({ error, attempt: 2 }), null);
  assert.equal(startupRetryDelayMs({ error, attempt: 0, hadToolActivity: true }), null);
  assert.equal(startupRetryDelayMs({ error, attempt: 0, workspaceMutated: true }), null);
  assert.equal(startupRetryDelayMs({ error, attempt: 0, aborted: true }), null);
  const quota = { reason: 'target_error', message: "You've hit your usage limit." };
  assert.equal(startupRetryDelayMs({ error: quota, attempt: 0 }), null);
});

test('a failed job keeps its partial changes for a decision', (t) => {
  const { base, repo, cospan, run } = setup(t);
  const bin = path.join(base, 'fake-fail.mjs');
  fs.writeFileSync(
    bin,
    "import fs from 'node:fs'; fs.writeFileSync('part.txt', 'half\\n'); process.exit(1);\n",
    { mode: 0o755 }
  );
  const { id, waited, job } = run(['send', '--to', 'claude'], { CLAUDE_BIN: bin });
  assert.equal(waited.code, 3);
  assert.match(waited.out, /Partial changes are kept/);
  assert.equal(job.isolation.state, 'pending');
  assert.equal(cospan(['accept', id]).code, 0);
  assert.ok(fs.existsSync(path.join(repo, 'part.txt')));
});

test('a refusing inherited proxy is named as the cause, with its fix', async (t) => {
  const { base, repo, home } = setup(t);
  const proxy = http.createServer();
  proxy.on('connect', (_req, socket) => socket.end('HTTP/1.1 503 Service Unavailable\r\n\r\n'));
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  t.after(() => proxy.close());
  const bin = path.join(base, 'fake-refused.mjs');
  fs.writeFileSync(bin, "console.error('Service Unavailable'); process.exit(1);\n", {
    mode: 0o755,
  });
  const url = `http://127.0.0.1:${proxy.address().port}`;
  const child = spawn(
    process.execPath,
    [COSPAN_BIN, 'send', '--to', 'claude', '--wait', '--prompt', 'x'],
    {
      cwd: repo,
      windowsHide: true,
      env: {
        ...process.env,
        COSPAN_HOME: home,
        COSPAN_CONFIG_DIR: home,
        COSPAN_DEPTH: '',
        CLAUDE_BIN: bin,
        COSPAN_STARTUP_RETRY_MS: '1',
        HTTPS_PROXY: url,
        https_proxy: url,
      },
    }
  );
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  await new Promise((r) => child.once('close', r));
  assert.match(out, /answered 503 for this background job/);
  assert.match(out, /"defaults":\{"claude":\{"env"/);
});

test('hook state in the working directory never counts as a change, ignored or not', (t) => {
  const { base, repo, run } = setup(t);
  const bin = fakeAgent(
    base,
    "fs.mkdirSync('.omx', { recursive: true }); fs.writeFileSync('.omx/s', 'x');"
  );
  assert.equal(
    run(['send', '--to', 'claude'], { CLAUDE_BIN: bin }).job.isolation.state,
    'released'
  );
  fs.appendFileSync(path.join(repo, '.gitignore'), '.omx\n');
  fs.mkdirSync(path.join(repo, '.omx'));
  assert.equal(
    run(['send', '--to', 'claude'], { CLAUDE_BIN: bin }).job.isolation.state,
    'released'
  );
});

test(
  'a CLI whose profile lives in the workspace still runs, without the guard',
  { skip: process.platform !== 'darwin' },
  (t) => {
    const { repo, run } = setup(t);
    const profile = JSON.stringify(path.join(repo, 'profile.json'));
    const bin = fakeAgent(repo, `fs.writeFileSync(${profile}, '{}');`);
    const { waited, job } = run(['send', '--to', 'claude', '--readonly'], { CLAUDE_BIN: bin });
    assert.equal(waited.code, 0, waited.out);
    assert.match(job.write_guard, /^off \(the CLI keeps its state/);
  }
);
