import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { COSPAN_BIN, FAKE_FILES } from '../helpers/paths.mjs';
import {
  ANSI,
  displayWidth,
  padLine,
  sanitizeText,
  stripAnsi,
  style,
  truncatePlain,
  wrapText,
} from '../../src/hosts/tui/ansi.mjs';
import {
  createBoardController,
  filterBoardJobs,
  parseInputEvents,
  parseKeyInput,
} from '../../src/hosts/tui/controller.mjs';
import {
  computeBoardLayout,
  computeTabSpans,
  renderBoardFrame,
} from '../../src/hosts/tui/render.mjs';

const BIN = COSPAN_BIN;
const FAKE_CLAUDE = FAKE_FILES.claude;

function makeFixtureBoard() {
  const jobs = [
    {
      id: 'claude-261127-aaa111',
      target: 'claude',
      channel: 'aione',
      fallback_used: true,
      fallback_from: 'official',
      fallback_reason: 'network_or_proxy_error: proxy unreachable',
      status: 'running',
      model: 'sonnet',
      effort: 'high',
      readonly: true,
      permissions: 'unrestricted',
      started_at: new Date(Date.now() - 15000).toISOString(),
      finished_at: null,
      elapsed_ms: 15000,
      phase: 'editing',
      prompt_preview: '审查认证模块的并发锁竞态问题',
      latest_text: 'Checking state-lock.mjs for races...',
      worktree_name: 'feat-lock',
      workspace_root: '/tmp/demo-wt',
      recent_activities: [
        { tool: 'Read', status: 'done', input_preview: 'src/state-lock.mjs' },
        { tool: 'Edit', status: 'running', input_preview: 'src/job-store.mjs' },
      ],
      touched_files: ['src/job-store.mjs'],
    },
    {
      id: 'codex-261127-bbb222',
      target: 'codex',
      status: 'done',
      model: 'gpt-6.2-sol',
      effort: 'xhigh',
      readonly: false,
      permissions: 'unrestricted',
      started_at: new Date(Date.now() - 180000).toISOString(),
      finished_at: new Date(Date.now() - 120000).toISOString(),
      elapsed_ms: 60000,
      phase: null,
      prompt_preview: 'Audit webhook retry backoff logic',
      worktree_name: null,
      workspace_root: '/tmp/demo',
    },
  ];
  const details = {
    'claude-261127-aaa111': {
      ok: true,
      job_id: 'claude-261127-aaa111',
      job: jobs[0],
      prompt: '审查认证模块的并发锁竞态问题，输出修复方案',
      progress: {
        phase: 'editing',
        recent_activities: jobs[0].recent_activities,
        touched_files: jobs[0].touched_files,
        latest_text: 'Checking state-lock.mjs for races...',
      },
      diagnostics: {
        job_id: 'claude-261127-aaa111',
        pid: 4100,
        target_pid: 4101,
        cwd: '/tmp/demo-wt',
        log_file: '/tmp/claude.log',
        events_file: '/tmp/claude.events.jsonl',
      },
      result_text: '',
      result_truncated: false,
      log_tail: '[cospan] worker started\n官方 Claude 专用链路已验证：47.180.14.100\n',
    },
    'codex-261127-bbb222': {
      ok: true,
      job_id: 'codex-261127-bbb222',
      job: jobs[1],
      prompt: 'Audit webhook retry backoff logic',
      progress: null,
      diagnostics: {
        job_id: 'codex-261127-bbb222',
        pid: 4200,
        target_pid: 4201,
        cwd: '/tmp/demo',
        log_file: '/tmp/codex.log',
        events_file: '/tmp/codex.events.jsonl',
      },
      result_text: 'Status: DONE\n\nNo race bugs found in retry backoff.\n',
      result_truncated: false,
      log_tail: '[cospan] target=codex duration=60.0s\n',
    },
  };
  return {
    board: { workspace: '/tmp/demo', updated_at: new Date().toISOString(), jobs },
    details,
  };
}

test('tui ansi helpers measure CJK widths, strip control codes, and pad exact columns', () => {
  assert.equal(displayWidth('abc'), 3);
  assert.equal(displayWidth('中文测试'), 8);
  assert.equal(displayWidth('a中b'), 4);
  assert.equal(displayWidth(style('中文', ANSI.cyan, ANSI.bold)), 4);

  assert.equal(truncatePlain('审查并发锁问题', 7), '审查并…');
  assert.equal(sanitizeText('\x1b[31mhello\x1b[0m\r\n\tworld\x07'), 'hello\n  world');

  const padded = padLine(style('◆ 中文任务', ANSI.brightCyan), 16);
  assert.equal(displayWidth(padded), 16);
  assert.equal(displayWidth(padLine(style('超长中文标题会被裁剪', ANSI.yellow), 10)), 10);

  const wrapped = wrapText('审查并发锁问题', 6);
  assert.equal(wrapped.length, 3);
  for (const line of wrapped) assert.ok(displayWidth(line) <= 6);
});

test('tui controller handles selection, tabs, filters, and two-step safe cancel', async () => {
  const { board, details } = makeFixtureBoard();
  const canceled = [];
  const ctrl = createBoardController({
    workspace: '/tmp/demo',
    listBoard: () => board,
    readDetail: (_ws, id) => details[id],
    cancelJob: async (_ws, id) => {
      canceled.push(id);
      board.jobs[0].status = 'canceled';
      return { ok: true, status: 'canceled', message: `Canceled job ${id}.` };
    },
  });

  ctrl.refresh();
  assert.equal(ctrl.getSnapshot().state.selectedId, 'claude-261127-aaa111');
  assert.equal(ctrl.hasRunningJobs(), true);

  // Move down & switch tabs
  await ctrl.handleAction(parseKeyInput('\x1b[B'));
  assert.equal(ctrl.getSnapshot().state.selectedId, 'codex-261127-bbb222');
  await ctrl.handleAction(parseKeyInput('\t'));
  assert.equal(ctrl.getSnapshot().state.tab, 'result');
  await ctrl.handleAction(parseKeyInput('3'));
  assert.equal(ctrl.getSnapshot().state.tab, 'log');

  // Cannot cancel finished job
  await ctrl.handleAction(parseKeyInput('c'));
  assert.equal(ctrl.getSnapshot().state.confirmCancelId, null);
  assert.match(ctrl.getSnapshot().state.toast, /already done/);

  // Move back up to running job -> abort cancel -> confirm cancel
  await ctrl.handleAction(parseKeyInput('\x1b[A'));
  await ctrl.handleAction(parseKeyInput('c'));
  assert.equal(ctrl.getSnapshot().state.confirmCancelId, 'claude-261127-aaa111');
  await ctrl.handleAction(parseKeyInput('n'));
  assert.equal(ctrl.getSnapshot().state.confirmCancelId, null);
  assert.equal(canceled.length, 0);

  await ctrl.handleAction(parseKeyInput('c'));
  await ctrl.handleAction(parseKeyInput('y'));
  assert.deepEqual(canceled, ['claude-261127-aaa111']);
  assert.equal(ctrl.hasRunningJobs(), false);

  // Filter cycling & quit
  assert.equal(filterBoardJobs(board.jobs, 'codex').length, 1);
  await ctrl.handleAction(parseKeyInput('f'));
  assert.equal(ctrl.getSnapshot().state.filter, 'running');
  const quitRes = await ctrl.handleAction(parseKeyInput('q'));
  assert.equal(quitRes.quit, true);
});

test('tui input supports arrows, h/l, CSI-u, IME digits, and SGR mouse', async () => {
  assert.equal(parseKeyInput('\x1b[C'), 'next_tab');
  assert.equal(parseKeyInput('\x1b[D'), 'prev_tab');
  assert.equal(parseKeyInput('l'), 'next_tab');
  assert.equal(parseKeyInput('h'), 'prev_tab');
  assert.equal(parseKeyInput('２'), 'tab_result');
  assert.equal(parseKeyInput('\x1b[50u'), 'tab_result');
  assert.equal(parseKeyInput('\x1b[9u'), 'next_tab');
  assert.equal(parseKeyInput('\x1b[9;2u'), 'prev_tab');
  assert.equal(parseKeyInput('\x1b[27;2;9~'), 'prev_tab');
  assert.deepEqual(
    parseInputEvents('2jj').map((e) => e.action),
    ['tab_result', 'scroll_down', 'scroll_down']
  );

  const { board, details } = makeFixtureBoard();
  const ctrl = createBoardController({
    workspace: '/tmp/demo',
    listBoard: () => board,
    readDetail: (_ws, id) => details[id],
  });
  ctrl.refresh();

  const spans = computeTabSpans();
  const resultSpan = spans.find((s) => s.id === 'result');
  const logSpan = spans.find((s) => s.id === 'log');

  for (const size of [
    { cols: 120, rows: 28 },
    { cols: 74, rows: 22 },
  ]) {
    const layout = computeBoardLayout(size.cols, size.rows);
    const resultCol = layout.detail.col + resultSpan.startCol - 1;
    const logCol = layout.detail.col + logSpan.startCol - 1;

    const clickResult = parseInputEvents(`\x1b[<0;${resultCol};${layout.detail.row}M`)[0];
    await ctrl.handleEvent(clickResult, size);
    assert.equal(ctrl.getSnapshot().state.tab, 'result');

    const clickLog = parseInputEvents(`\x1b[<0;${logCol};${layout.detail.row}M`)[0];
    await ctrl.handleEvent(clickLog, size);
    assert.equal(ctrl.getSnapshot().state.tab, 'log');

    const wheelDown = parseInputEvents(`\x1b[<65;${resultCol};${layout.detail.row + 3}M`)[0];
    await ctrl.handleEvent(wheelDown, size);
    assert.ok(ctrl.getSnapshot().state.detailScroll > 0);

    // Click second job row in roster
    const job2Row = layout.roster.row + 3;
    const clickJob2 = parseInputEvents(`\x1b[<0;${layout.roster.col + 2};${job2Row}M`)[0];
    await ctrl.handleEvent(clickJob2, size);
    assert.equal(ctrl.getSnapshot().state.selectedId, 'codex-261127-bbb222');
    // Reset back to job 1 for next layout iteration
    await ctrl.handleAction('up');
  }
});

test('tui render fits exact rows and columns in wide, narrow, and confirm views', () => {
  const { board, details } = makeFixtureBoard();
  const baseState = {
    selectedId: 'claude-261127-aaa111',
    tab: 'overview',
    filter: 'all',
    detailScroll: 0,
    confirmCancelId: null,
    toast: null,
    tick: 2,
  };

  for (const [cols, rows] of [
    [120, 28],
    [74, 22],
  ]) {
    for (const tab of ['overview', 'result', 'log']) {
      const frame = renderBoardFrame({
        board,
        visibleJobs: board.jobs,
        detail: details['claude-261127-aaa111'],
        state: { ...baseState, tab },
        cols,
        rows,
      });
      const lines = frame.split('\n');
      assert.equal(lines.length, rows, `expected ${rows} rows for ${cols}x${rows} tab=${tab}`);
      for (const line of lines) {
        assert.ok(
          displayWidth(line) <= cols,
          `line exceeded ${cols} cols (${displayWidth(line)}): ${stripAnsi(line)}`
        );
      }
      const plain = stripAnsi(frame);
      assert.match(plain, /COSPAN BOARD/);
      if (tab === 'overview') {
        assert.match(plain, /wt:feat-lock/);
        assert.match(plain, /\[fb:aione\]/);
        assert.match(plain, /Channel: aione \(fallback from official/);
        assert.match(plain, /Recent Activity/);
      }
      if (tab === 'log') {
        assert.match(plain, /47\.180\.14\.100/);
      }
    }
  }

  const confirmFrame = stripAnsi(
    renderBoardFrame({
      board,
      visibleJobs: board.jobs,
      detail: details['claude-261127-aaa111'],
      state: { ...baseState, confirmCancelId: 'claude-261127-aaa111' },
      cols: 110,
      rows: 24,
    })
  );
  assert.match(confirmFrame, /Cancel running job claude-261127-aaa111/);
});

test('cospan board --once renders live repo jobs and rejects invalid flags', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'cospan-tui-repo-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cospan-tui-home-'));
  const env = {
    ...process.env,
    COSPAN_HOME: home,
    COSPAN_CONFIG_DIR: home,
    CLAUDE_BIN: FAKE_CLAUDE,
  };
  try {
    spawnSync('git', ['init', '-q'], { cwd: repo });
    const send = spawnSync(
      process.execPath,
      [BIN, 'send', '--to', 'claude', '--readonly', '--json', '--prompt', 'Inspect TUI board'],
      { cwd: repo, env, encoding: 'utf8' }
    );
    assert.equal(send.status, 0, send.stderr);
    const jobId = JSON.parse(send.stdout).job_id;
    const wait = spawnSync(process.execPath, [BIN, 'wait', jobId, '--timeout', '15s'], {
      cwd: repo,
      env,
      encoding: 'utf8',
    });
    assert.equal(wait.status, 0, wait.stderr);

    const once = spawnSync(process.execPath, [BIN, 'board', repo, '--once'], {
      cwd: repo,
      env,
      encoding: 'utf8',
    });
    assert.equal(once.status, 0, once.stderr);
    const plain = stripAnsi(once.stdout);
    assert.match(plain, /COSPAN BOARD/);
    assert.match(plain, /Inspect TUI board/);

    const badFilter = spawnSync(process.execPath, [BIN, 'board', '--filter', 'bogus', '--once'], {
      cwd: repo,
      env,
      encoding: 'utf8',
    });
    assert.notEqual(badFilter.status, 0);
    assert.match(badFilter.stderr, /invalid --filter/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
