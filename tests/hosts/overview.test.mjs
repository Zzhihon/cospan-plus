import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { COSPAN_BIN } from '../helpers/paths.mjs';
import { mergeProjects } from '../../src/hosts/projects.mjs';

const NOW = Date.parse('2026-12-24T10:00:00Z');
const minutesAgo = (n) => NOW - n * 60_000;
const EMPTY_INBOX = { changes: [], reviews: [], failures: [], running: [] };
const EMPTY_BOARD = { projects: [], waiting: [], working: [] };

const row = (repo, extra = {}) => ({
  repoId: repo,
  repo,
  path: `/work/${repo}`,
  isMainWorktree: true,
  lastActivityAt: minutesAgo(5000),
  agents: [],
  ...extra,
});
const agent = (state, minutes) => ({ state, updatedAt: minutesAgo(minutes) });
const session = (project, minutes, extra = {}) => ({
  project,
  source: 'claude',
  session_id: `${project}-${minutes}`,
  last_active: minutesAgo(minutes) / 1000,
  ...extra,
});
const merge = (input) =>
  mergeProjects({ rows: [], board: EMPTY_BOARD, inbox: EMPTY_INBOX, now: NOW, ...input });

test('projects are ordered by who needs the user, then by what runs', () => {
  const projects = merge({
    rows: [
      row('quiet'),
      row('busy', { agents: [agent('working', 0)] }),
      row('blocked', { agents: [agent('waiting', 3)] }),
      row('fresh', { lastActivityAt: minutesAgo(60) }),
    ],
  });
  assert.deepEqual(
    projects.map((p) => [p.name, p.stage]),
    [
      ['blocked', 'needs_you'],
      ['busy', 'working'],
      ['fresh', 'recent'],
      ['quiet', 'quiet'],
    ]
  );
});

test('an app restart does not make old work look recent or running', () => {
  const board = {
    ...EMPTY_BOARD,
    projects: [{ name: 'old', stage: 'active', repos: [{ path: '/work/old' }] }],
    working: [session('old', 7000, { last_user: 'long finished' })],
  };
  const [project] = merge({ rows: [row('old', { agents: [agent('done', 1)] })], board });
  assert.equal(project.stage, 'quiet');
  assert.deepEqual(project.doing, []);
  assert.equal(project.last_activity, new Date(minutesAgo(5000)).toISOString());
});

test('worktrees and dispatched jobs belong to their project; similar paths do not', () => {
  const inbox = { ...EMPTY_INBOX, changes: [{ cwd: '/wt/app-fix/src' }, { cwd: '/work/app2' }] };
  const projects = merge({
    rows: [
      row('app'),
      row('app', { path: '/wt/app-fix', isMainWorktree: false, agents: [agent('working', 0)] }),
      row('app2'),
    ],
    inbox,
  });
  const app = projects.find((p) => p.name === 'app');
  assert.equal(app.path, '/work/app');
  assert.equal(app.agents_working, 1);
  assert.equal(app.dispatched.changes, 1);
  assert.equal(app.stage, 'needs_you');
  assert.equal(projects.find((p) => p.name === 'app2').dispatched.changes, 1);
});

test('a project missing from the board shows state but never conversation text', () => {
  const secret = 'words from a private session';
  const rows = [
    row('private', { agents: [{ ...agent('working', 0), prompt: secret, preview: secret }] }),
  ];
  const [project] = merge({ rows });
  assert.equal(project.tracked, false);
  assert.ok(!JSON.stringify(project).includes(secret));
});

function serve(t, handler) {
  const server = http.createServer(handler);
  t.after(() => server.close());
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`))
  );
}

function runOverview(home, args) {
  const orca = path.join(home, 'orca');
  fs.writeFileSync(
    orca,
    `#!${process.execPath}\nconsole.log(${JSON.stringify(
      JSON.stringify({ result: { worktrees: [row('app'), row('app-docs')] } })
    )});\n`,
    { mode: 0o755 }
  );
  const child = spawn(process.execPath, [COSPAN_BIN, 'overview', ...args], {
    windowsHide: true,
    env: { ...process.env, COSPAN_HOME: home, COSPAN_CONFIG_DIR: home, ORCA_CLI_COMMAND: orca },
  });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => (out += d));
  return new Promise((resolve) => child.once('close', (code) => resolve({ code, out })));
}

test(
  'overview answers about one project and says when a source is missing or old',
  { skip: process.platform === 'win32' },
  async (t) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cospan-over-'));
    t.after(() => fs.rmSync(home, { recursive: true, force: true }));
    const now = Date.now() / 1000;
    const waiting = [
      {
        project: 'app',
        source: 'codex',
        session_id: 's',
        last_active: now,
        last_agent: 'Ship it?',
      },
    ];
    const url = await serve(t, (req, res) => {
      const items = req.url.includes('/projects')
        ? [{ name: 'app', stage: 'waiting', repos: [{ path: '/work/app' }], open_prs: 2 }]
        : [];
      res.end(JSON.stringify({ items, attention: { waiting }, collected_at: now, stale: true }));
    });
    const one = await runOverview(home, ['app', '--status-url', url]);
    assert.equal(one.code, 0, one.out);
    assert.match(one.out, /\[needs_you\] app: 1 session\(s\) waiting for an answer, 2 open PR/);
    assert.match(one.out, /Ship it\?/);
    assert.match(one.out, /OUT OF DATE/);

    const closed = http.createServer();
    await new Promise((r) => closed.listen(0, '127.0.0.1', r));
    const { port } = closed.address();
    await new Promise((r) => closed.close(r));
    const down = await runOverview(home, ['--status-url', `http://127.0.0.1:${port}`]);
    assert.equal(down.code, 0, down.out);
    assert.match(down.out, /project board unavailable \(ECONNREFUSED\)/);
    assert.match((await runOverview(home, ['nope'])).out, /no project matches "nope": app/);
  }
);
