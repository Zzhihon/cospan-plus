import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { fakeAgent, git, setup } from '../helpers/isolation.mjs';
import { COSPAN_BIN, SRC_DIR } from '../helpers/paths.mjs';
import { unlinkJobArtifacts } from '../../src/runtime/jobs/store.mjs';
import { shouldFallbackOnFailure } from '../../src/runtime/targets/fallback.mjs';
import { guardWouldBlockLauncher } from '../../src/runtime/targets/write-guard.mjs';

const posixOnly = { skip: process.platform === 'win32' };
const DEAD_PID = 2 ** 22 + 12345; // above every system's limit

const statusOf = (cospan, id) => JSON.parse(cospan(['status', id]).out);

async function until(check, what) {
  for (let i = 0; i < 200; i += 1) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`timed out waiting until ${what}`);
}

/** Change one job's recorded isolation, as a crash at that moment would have left it. */
function rewriteIsolation(home, id, change) {
  const base = path.join(home, 'trajectories');
  for (const dir of fs.readdirSync(base)) {
    const file = path.join(base, dir, 'state.json');
    const state = JSON.parse(fs.readFileSync(file, 'utf8'));
    const job = state.jobs.find((j) => j.id === id);
    if (!job) continue;
    job.isolation = change(job.isolation);
    fs.writeFileSync(file, JSON.stringify(state));
    return;
  }
  assert.fail(`no job ${id}`);
}

test('an accept or cleanup that was killed half-way can be finished, once', (t) => {
  const { repo, home, cospan, run } = setup(t);
  const first = run(['send', '--to', 'claude'], { FAKE_CLAUDE_TOUCH_FILE: 'b.txt' });
  const crashed = { claim_pid: DEAD_PID };
  rewriteIsolation(home, first.id, (iso) => ({ ...iso, ...crashed, state: 'resolving' }));
  const inbox = JSON.parse(cospan(['inbox', '--json']).out);
  assert.deepEqual(
    inbox.changes.map((c) => c.id),
    [first.id]
  );
  assert.equal(cospan(['accept', first.id]).code, 0);
  assert.ok(fs.existsSync(path.join(repo, 'b.txt')));

  const second = run(['send', '--to', 'claude'], { FAKE_CLAUDE_TOUCH_FILE: 'c.txt' });
  const decided = { ...crashed, state: 'removing', decision: 'rejected' };
  rewriteIsolation(home, second.id, (iso) => ({ ...iso, ...decided }));
  assert.match(cospan(['accept', second.id]).err, /its changes are rejected/);
  assert.equal(fs.existsSync(second.job.isolation.path), false);
  assert.equal(statusOf(cospan, second.id).isolation.state, 'rejected');
});

test('while another process decides or cleans up, nobody else touches the directory', (t) => {
  const { home, cospan, run } = setup(t);
  const { id, job } = run(['send', '--to', 'claude'], { FAKE_CLAUDE_TOUCH_FILE: 'b.txt' });
  const mine = { claim_pid: process.pid };
  for (const state of ['settling', 'resolving', 'removing']) {
    rewriteIsolation(home, id, (iso) => ({ ...iso, ...mine, state, decision: 'accepted' }));
    assert.equal(cospan(['reject', id]).code, 1, state);
    assert.match(cospan(['continue', '--id', id, '--prompt', 'x']).err, /still has changes in/);
    assert.ok(fs.existsSync(path.join(job.isolation.path, 'b.txt')), state);
    assert.equal(statusOf(cospan, id).isolation.state, state);
  }
});

test('settling at the same time from several processes agrees on one result', async (t) => {
  const { repo, home, cospan, run } = setup(t);
  const { id } = run(['send', '--to', 'claude'], { FAKE_CLAUDE_TOUCH_FILE: 'b.txt' });
  rewriteIsolation(home, id, ({ files: _f, result_tree: _t, ...iso }) => ({
    ...iso,
    state: 'active',
  }));
  const file = path.join(SRC_DIR, 'runtime', 'jobs', 'isolation.mjs');
  const module = JSON.stringify(pathToFileURL(file).href);
  const code = `const { settleIsolation } = await import(${module});
    const { state } = settleIsolation(${JSON.stringify(id)}, ${JSON.stringify(repo)});
    console.log(state);`;
  const env = { ...process.env, COSPAN_HOME: home, COSPAN_CONFIG_DIR: home };
  const results = await Promise.all(
    Array.from({ length: 5 }, () => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
        cwd: repo,
        env,
        windowsHide: true,
      });
      let out = '';
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (out += d));
      return new Promise((r) => child.once('close', () => r(out.trim())));
    })
  );
  for (const r of results) assert.match(r, /^(pending|settling)$/);
  assert.ok(results.includes('pending'));
  assert.equal(statusOf(cospan, id).isolation.state, 'pending');
  assert.equal(cospan(['accept', id]).code, 0);
});

test('a job waits for the jobs its agent started in its directory', (t) => {
  const { base, repo, cospan, run } = setup(t);
  const inner = path.join(base, 'inner');
  fs.mkdirSync(inner);
  const slow = fakeAgent(
    inner,
    "await new Promise((r) => setTimeout(r, 1500)); fs.writeFileSync('late.txt', 'late');"
  );
  const bin = fakeAgent(
    base,
    `const { spawnSync } = await import('node:child_process');
     const send = () => spawnSync(process.execPath,
       [${JSON.stringify(COSPAN_BIN)}, 'send', '--to', 'claude', '--prompt', 'x'],
       { encoding: 'utf8', env: { ...process.env, CLAUDE_BIN: ${JSON.stringify(slow)} } });
     const first = send();
     globalThis.reply = first.stdout + ' second: ' + send().stderr;`
  );
  const { id, waited, job } = run(['send', '--to', 'claude'], { CLAUDE_BIN: bin });
  assert.match(waited.out, /second: .*is already changing files here/);
  assert.deepEqual(job.isolation.files, ['A late.txt']);
  assert.equal(cospan(['accept', id]).code, 0);
  assert.equal(fs.readFileSync(path.join(repo, 'late.txt'), 'utf8'), 'late');
});

test(
  'changes are not collected while the agent of a killed worker still runs',
  posixOnly,
  async (t) => {
    const { base, repo, cospan } = setup(t);
    const go = JSON.stringify(path.join(base, 'go'));
    const bin = fakeAgent(
      base,
      `fs.writeFileSync('w.txt', 'half');
     for (let i = 0; i < 400 && !fs.existsSync(${go}); i += 1) {
       await new Promise((r) => setTimeout(r, 25));
     }
     fs.writeFileSync('w.txt', 'whole');`
    );
    const sent = cospan(['send', '--to', 'claude', '--json', '--prompt', 'x'], { CLAUDE_BIN: bin });
    const id = JSON.parse(sent.out).job_id;
    await until(() => statusOf(cospan, id).target_pid, 'the agent runs');
    const job = statusOf(cospan, id);
    const file = path.join(job.isolation.path, 'w.txt');
    await until(() => fs.existsSync(file), 'it wrote a file');
    process.kill(job.pid, 'SIGKILL');
    await until(() => statusOf(cospan, id).status === 'crashed', 'the crash shows');

    assert.match(cospan(['accept', id]).err, /its agent still runs/);
    assert.equal(cospan(['send', '--to', 'claude', '--prompt', 'other']).code, 0);
    assert.ok(fs.existsSync(file), 'another dispatch leaves it alone');
    fs.writeFileSync(path.join(base, 'go'), '');
    await until(() => fs.readFileSync(file, 'utf8') === 'whole', 'the agent finishes');
    await until(() => cospan(['accept', id]).code === 0, 'the change can be accepted');
    assert.equal(fs.readFileSync(path.join(repo, 'w.txt'), 'utf8'), 'whole');
  }
);

test('a readonly follow-up puts back staged files and commits too', (t) => {
  const { base, cospan, run } = setup(t);
  const first = run(['send', '--to', 'claude'], { FAKE_CLAUDE_TOUCH_FILE: 'b.txt' });
  const place = first.job.isolation.path;
  git(place, 'add', 'b.txt');
  const head = git(place, 'rev-parse', 'HEAD');
  const bin = fakeAgent(
    base,
    `const { spawnSync } = await import('node:child_process');
     fs.writeFileSync('b.txt', 'spoiled'); fs.writeFileSync('secret.env', 'x');
     spawnSync('git', ['-c', 'user.name=a', '-c', 'user.email=a@a', 'commit', '-qam', 'no']);`
  );
  run(['continue', '--id', first.id, '--readonly', '--restricted'], { CLAUDE_BIN: bin });
  assert.equal(git(place, 'diff', '--cached', '--name-only'), 'b.txt\n');
  assert.equal(git(place, 'rev-parse', 'HEAD'), head);
  assert.equal(fs.existsSync(path.join(place, 'secret.env')), false);
  assert.equal(cospan(['accept', first.id]).code, 0);
});

test('a workspace that cannot be copied stops the job instead of editing it directly', (t) => {
  const { repo, cospan } = setup(t);
  fs.mkdirSync(path.join(repo, 'broken'));
  spawnSync('git', ['init', '-q'], { cwd: path.join(repo, 'broken'), windowsHide: true });
  const sent = cospan(['send', '--to', 'claude', '--prompt', 'x'], {
    FAKE_CLAUDE_TOUCH_FILE: 'b.txt',
  });
  assert.equal(sent.code, 1);
  assert.match(sent.err, /cannot copy the workspace.*[\s\S]*--in-place/);
  assert.equal(fs.existsSync(path.join(repo, 'b.txt')), false);
});

test('repositories with submodules run in place, reviews included, and say why', (t) => {
  const { base, repo, cospan, run } = setup(t);
  const library = path.join(base, 'library');
  fs.mkdirSync(library);
  git(library, 'init', '-q');
  fs.writeFileSync(path.join(library, 'lib.txt'), 'lib');
  git(library, 'add', '-A');
  git(library, 'commit', '-qm', 'lib');
  git(repo, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', library, 'library');
  const direct = run(['send', '--to', 'claude', '--readonly']);
  assert.match(direct.job.isolation.reason, /submodules/);
  const review = JSON.parse(cospan(['review', '--by', 'claude', '--json']).out);
  cospan(['wait', review.job_ids[0], '--timeout', '20s']);
  assert.match(statusOf(cospan, review.job_ids[0]).isolation.reason, /submodules/);
});

test('a session whose directory was deleted by hand can be continued', (t) => {
  const { repo, run } = setup(t);
  const first = run(['send', '--to', 'claude'], { FAKE_CLAUDE_TOUCH_FILE: 'b.txt' });
  fs.rmSync(first.job.isolation.path, { recursive: true, force: true });
  const second = run(['continue', '--id', first.id], { FAKE_CLAUDE_TOUCH_FILE: 'c.txt' });
  assert.equal(second.waited.code, 0, second.waited.out);
  assert.deepEqual(second.job.isolation.files, ['A c.txt']);
  assert.equal(git(repo, 'branch', '--list', 'cospan/*').trim().split('\n').length, 1);
});

test('an account problem reported as output still moves on to the next channel', () => {
  // Claude Code prints "can't use your subscription" as its result, so having produced output
  // must not stop the fallback from one Claude channel to the next.
  const error = {
    reason: 'target_error',
    producedOutput: true,
    message: "Claude Code can't use your Claude subscription: a payment is past due",
  };
  assert.equal(shouldFallbackOnFailure({ error, hasNextChannel: true }).fallback, true);
});

test('an accept killed while it copied ignored files delivers them later', (t) => {
  const { base, repo, home, cospan, run } = setup(t);
  fs.appendFileSync(path.join(repo, '.gitignore'), 'dist/\nreports/\n');
  const bin = fakeAgent(
    base,
    "for (const d of ['dist', 'reports']) { fs.mkdirSync(d); fs.writeFileSync(d + '/f', d); }"
  );
  const { id, job } = run(['send', '--to', 'claude'], { CLAUDE_BIN: bin });
  const patch = job.result_file.replace('.result.md', '.patch');
  const saved = patch.replace('.patch', '.files');
  fs.writeFileSync(patch, '');
  fs.mkdirSync(saved);
  // The process died after moving one of the two directories into the workspace.
  fs.renameSync(path.join(job.isolation.path, 'dist'), path.join(repo, 'dist'));
  fs.renameSync(path.join(job.isolation.path, 'reports'), path.join(saved, 'reports'));
  const crashed = { claim_pid: DEAD_PID, state: 'removing', decision: 'accepted' };
  rewriteIsolation(home, id, (iso) => ({ ...iso, ...crashed, patch_file: patch }));

  run(['send', '--to', 'claude', '--readonly']); // any later dispatch picks it up
  assert.equal(statusOf(cospan, id).isolation.state, 'accepted');
  for (const d of ['dist', 'reports']) {
    assert.equal(fs.readFileSync(path.join(repo, d, 'f'), 'utf8'), d);
  }
});

test('ignored files added after the job ended are kept, and older records work', (t) => {
  const { repo, home, cospan, run } = setup(t);
  const { id, job } = run(['send', '--to', 'claude'], { FAKE_CLAUDE_TOUCH_FILE: 'b.txt' });
  fs.writeFileSync(path.join(job.isolation.path, 'secret.env'), 'later');
  rewriteIsolation(home, id, ({ outputs: _none, ...iso }) => iso);
  assert.match(cospan(['diff', id]).err, /secret\.env/);
  assert.equal(cospan(['accept', id]).code, 0);
  assert.equal(fs.readFileSync(path.join(repo, 'secret.env'), 'utf8'), 'later');
});

test('symbolic links are moved as links, and one of the user is never replaced', posixOnly, (t) => {
  const { base, repo, cospan, run } = setup(t);
  fs.appendFileSync(path.join(repo, '.gitignore'), 'dist/\nlatest\n');
  fs.symlinkSync('/not/mounted/secret', path.join(repo, 'secret.env'));
  const bin = fakeAgent(
    base,
    `fs.mkdirSync('dist'); fs.writeFileSync('dist/app', 'app');
     fs.symlinkSync('dist/app', 'latest'); fs.writeFileSync('secret.env', 'agent');`
  );
  const { id } = run(['send', '--to', 'claude'], { CLAUDE_BIN: bin });
  const accepted = cospan(['accept', id]);
  assert.equal(accepted.code, 0, accepted.err);
  assert.equal(fs.readlinkSync(path.join(repo, 'latest')), 'dist/app');
  assert.equal(fs.readFileSync(path.join(repo, 'latest'), 'utf8'), 'app');
  assert.equal(fs.readlinkSync(path.join(repo, 'secret.env')), '/not/mounted/secret');
});

test('saved files that cannot be deleted do not block later jobs', posixOnly, (t) => {
  const { base } = setup(t);
  const locked = path.join(base, 'x.files', 'inner');
  fs.mkdirSync(locked, { recursive: true });
  fs.writeFileSync(path.join(locked, 'f'), '');
  fs.chmodSync(locked, 0o500);
  const isolation = { patch_file: path.join(base, 'x.patch') };
  try {
    assert.doesNotThrow(() => unlinkJobArtifacts({ id: 'x', isolation }));
  } finally {
    fs.chmodSync(locked, 0o700);
  }
});

test('a relative profile path is read from where the CLI runs', () => {
  const plan = { denyRoots: ['/work/repo'] };
  const launch = { target: 'claude', binary: '/bin/claude', env: { CLAUDE_CONFIG_DIR: 'profile' } };
  assert.equal(guardWouldBlockLauncher(plan, { ...launch, cwd: '/isolated/copy' }), false);
  assert.equal(guardWouldBlockLauncher(plan, { ...launch, cwd: '/work/repo' }), true);
});
