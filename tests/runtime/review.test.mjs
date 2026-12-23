import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { COSPAN_BIN } from '../helpers/paths.mjs';

function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
  });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

function reviewerScript(dir, name, reply) {
  const file = path.join(dir, name);
  const result = typeof reply === 'string' ? reply : '```json\n' + JSON.stringify(reply) + '\n```';
  fs.writeFileSync(
    file,
    `const result = ${JSON.stringify(result)};\n` +
      "const model = process.argv[process.argv.indexOf('--model') + 1];\n" +
      "const isB = model === 'opus';\n" +
      'const pick = result.split("@@")[isB ? 1 : 0] ?? result;\n' +
      "console.log(JSON.stringify({ type: 'result', subtype: 'success', session_id: 's', " +
      'result: pick }));\n',
    { mode: 0o755 }
  );
  return file;
}

function setup(t, bin) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'cospan-rev-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  const home = path.join(base, 'home');
  fs.mkdirSync(repo);
  fs.mkdirSync(home);
  git(repo, 'init', '-q');
  fs.writeFileSync(path.join(repo, 'a.js'), 'one\n');
  fs.writeFileSync(path.join(repo, 'b.js'), 'one\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'init');
  const env = {
    ...process.env,
    COSPAN_HOME: home,
    COSPAN_CONFIG_DIR: home,
    COSPAN_DEPTH: '',
    CLAUDE_BIN: bin(base),
  };
  const cospan = (...args) => {
    const r = spawnSync(process.execPath, [COSPAN_BIN, ...args], {
      cwd: repo,
      encoding: 'utf8',
      windowsHide: true,
      env,
    });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  return { repo, cospan, write: (f, s) => fs.writeFileSync(path.join(repo, f), s) };
}

const finding = (file, line, title, severity = 'high') => ({ file, line, title, severity });
const block = (findings) => '```json\n' + JSON.stringify({ summary: 's', findings }) + '\n```';
const TWO_REVIEWERS =
  block([finding('a.js', 10, 'shared'), finding('b.js', 1, 'only A', 'low')]) +
  '@@' +
  block([finding('./a.js', 12, 'shared too'), finding('a.js', 8, 'near but other')]);

test('review merges reviewers on one snapshot, flags edited files, and keeps score', (t) => {
  const { cospan, write } = setup(t, (dir) => reviewerScript(dir, 'r.mjs', TWO_REVIEWERS));
  write('a.js', 'two\n');
  const by = 'claude/fable,claude/opus';
  const started = cospan('review', '--by', by, '--author', 'codex', '--wait', '--json');
  assert.equal(started.code, 0, started.err);
  const review = JSON.parse(started.out);
  assert.deepEqual(
    review.findings.map((f) => [f.id, f.also_flagged_by, f.stale]),
    [
      ['A1', ['B1'], false],
      ['B1', ['A1'], false],
      ['B2', [], false],
      ['A2', [], false],
    ]
  );
  assert.equal(JSON.parse(cospan('inbox', '--json').out).reviews[0].undecided, 4);

  write('b.js', 'edited after the review\n');
  const later = JSON.parse(cospan('review', 'show', review.id, '--json').out);
  assert.deepEqual(
    later.findings.filter((f) => f.stale).map((f) => f.id),
    ['A2']
  );

  assert.equal(cospan('review', 'accept', review.id, 'a1', 'B1', 'B2').code, 0);
  assert.equal(cospan('review', 'reject', review.id, 'A2').code, 0);
  assert.match(cospan('review', 'accept', review.id, 'Z9').err, /no such finding/);
  const stats = JSON.parse(cospan('review', 'stats', '--json').out);
  const fable = stats.find((r) => r.by === 'claude/fable');
  assert.deepEqual([fable.author, fable.accepted, fable.rejected], ['codex', 1, 1]);
  assert.equal(fable.enough, false);

  // Changing one's mind replaces the decision instead of counting twice.
  cospan('review', 'accept', review.id, 'A2');
  const revised = JSON.parse(cospan('review', 'stats', '--json').out);
  assert.equal(revised.find((r) => r.by === 'claude/fable').accepted, 2);
  assert.equal(revised.find((r) => r.by === 'claude/fable').total, 2);
  assert.equal(JSON.parse(cospan('inbox', '--json').out).reviews.length, 0);
});

test('a report without a findings block is shown as unreadable, never as clean', (t) => {
  const { cospan, write } = setup(t, (dir) => reviewerScript(dir, 'r.mjs', 'Looks good to me'));
  assert.match(cospan('review', '--by', 'claude').err, /cannot resolve the review base/);
  write('a.js', 'two\n');
  const shown = cospan('review', '--by', 'claude', '--wait');
  assert.equal(shown.code, 3);
  assert.match(shown.out, /unreadable/);
});

test('inbox lists failures with a cause until they are dismissed', (t) => {
  const { cospan } = setup(t, (dir) => {
    const file = path.join(dir, 'fail.mjs');
    fs.writeFileSync(file, 'console.error("You\'ve hit your usage limit."); process.exit(1);\n', {
      mode: 0o755,
    });
    return file;
  });
  const sent = cospan('send', '--to', 'claude', '--wait', '--prompt', 'do it');
  assert.equal(sent.code, 3);
  const inbox = JSON.parse(cospan('inbox', '--json').out);
  assert.equal(inbox.failures.length, 1);
  assert.equal(inbox.failures[0].category, 'auth_or_quota_error');
  assert.equal(inbox.targets[0].state, 'auth_or_quota_error');
  assert.equal(cospan('dismiss', inbox.failures[0].id).code, 0);
  assert.equal(JSON.parse(cospan('inbox', '--json').out).failures.length, 0);
});

test('a failure disappears once the same task succeeds', (t) => {
  const { cospan } = setup(t, (dir) => {
    const file = path.join(dir, 'flaky.mjs');
    fs.writeFileSync(
      file,
      `import fs from 'node:fs';
const mark = ${JSON.stringify(path.join(dir, 'ran'))};
if (!fs.existsSync(mark)) { fs.writeFileSync(mark, ''); process.exit(1); }
console.log(JSON.stringify({ type: 'result', subtype: 'success', session_id: 's', result: 'ok' }));
`,
      { mode: 0o755 }
    );
    return file;
  });
  const task = ['send', '--to', 'claude', '--wait', '--prompt', 'same task'];
  assert.equal(cospan(...task).code, 3);
  assert.equal(JSON.parse(cospan('inbox', '--json').out).failures.length, 1);
  assert.equal(cospan(...task).code, 0);
  assert.equal(JSON.parse(cospan('inbox', '--json').out).failures.length, 0);
});
