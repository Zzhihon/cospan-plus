import path from 'node:path';
import { ANSI, displayWidth, padLine, sanitizeInline, style, truncatePlain } from './ansi.mjs';
import {
  buildLogLines,
  buildOverviewLines,
  buildResultLines,
  formatDuration,
  formatRelativeTime,
  SPINNER_FRAMES,
  statusInfo,
  TARGET_COLOR,
} from './format.mjs';

export const BOARD_TAB_DEFS = [
  { id: 'overview', label: '1 Overview' },
  { id: 'result', label: '2 Result' },
  { id: 'log', label: '3 Log' },
];

export function computeTabSpans() {
  const spans = [];
  let col = 2; // leading space is 1-based col 1
  for (let i = 0; i < BOARD_TAB_DEFS.length; i += 1) {
    const w = displayWidth(` ${BOARD_TAB_DEFS[i].label} `);
    spans.push({ id: BOARD_TAB_DEFS[i].id, startCol: col, endCol: col + w - 1 });
    col += w + 1; // +1 for '│' separator
  }
  return spans;
}

const TAB_SPANS = computeTabSpans();

export function computeBoardLayout(cols = 110, rows = 30) {
  const safeCols = Math.max(40, cols);
  const safeRows = Math.max(12, rows);
  const contentHeight = Math.max(6, safeRows - 2);
  if (safeCols >= 100) {
    const leftW = Math.max(34, Math.min(48, Math.floor(safeCols * 0.38)));
    const rightW = Math.max(20, safeCols - leftW - 1);
    return {
      mode: 'wide',
      cols: safeCols,
      rows: safeRows,
      contentHeight,
      roster: { col: 1, row: 2, width: leftW, height: contentHeight },
      detail: { col: leftW + 2, row: 2, width: rightW, height: contentHeight },
    };
  }
  const topH = Math.max(4, Math.min(11, Math.floor(contentHeight * 0.38)));
  const botH = Math.max(4, contentHeight - topH - 1);
  return {
    mode: 'narrow',
    cols: safeCols,
    rows: safeRows,
    contentHeight,
    roster: { col: 1, row: 2, width: safeCols, height: topH },
    detail: { col: 1, row: 3 + topH, width: safeCols, height: botH },
  };
}

export function computeRosterWindow(jobs, selectedId, height) {
  const bodyHeight = Math.max(1, height - 1);
  const idx = Math.max(
    0,
    jobs.findIndex((j) => j.id === selectedId)
  );
  const maxVisible = Math.max(1, Math.floor(bodyHeight / 2));
  const maxStart = Math.max(0, jobs.length - maxVisible);
  const startIdx = Math.max(0, Math.min(idx - Math.floor(maxVisible / 2), maxStart));
  return { idx, startIdx, maxVisible, bodyHeight };
}

function inRect(col, row, rect) {
  return (
    col >= rect.col &&
    col < rect.col + rect.width &&
    row >= rect.row &&
    row < rect.row + rect.height
  );
}

export function hitTestBoard({ col, row, cols, rows, visibleJobs, selectedId }) {
  const { detail, roster } = computeBoardLayout(cols, rows);
  if (row === detail.row && col >= detail.col && col < detail.col + detail.width) {
    const localCol = col - detail.col + 1;
    const hitTab = TAB_SPANS.find((s) => localCol >= s.startCol && localCol <= s.endCol);
    if (hitTab) return { kind: 'tab', tab: hitTab.id };
  }
  if (inRect(col, row, roster) && row > roster.row) {
    const { startIdx } = computeRosterWindow(visibleJobs || [], selectedId, roster.height);
    const job = visibleJobs?.[startIdx + Math.floor((row - roster.row - 1) / 2)];
    return job ? { kind: 'job', jobId: job.id } : { kind: 'roster' };
  }
  return inRect(col, row, detail) ? { kind: 'detail' } : null;
}

function summarizeCounts(jobs) {
  const counts = { running: 0, done: 0, error: 0, attention: 0, canceled: 0 };
  for (const job of jobs) {
    if (job.status === 'running') counts.running += 1;
    else if (job.status === 'done') counts.done += 1;
    else if (job.status === 'attention') counts.attention += 1;
    else if (job.status === 'canceled') counts.canceled += 1;
    else counts.error += 1;
  }
  return counts;
}

function formatClock(iso) {
  const d = iso ? new Date(iso) : new Date();
  return Number.isNaN(d.getTime()) ? '' : d.toTimeString().slice(0, 8);
}

function buildHeaderPills(counts) {
  const pills = [];
  if (counts.running) pills.push(style(`${counts.running} running`, ANSI.brightYellow));
  if (counts.done) pills.push(style(`${counts.done} done`, ANSI.green));
  if (counts.error) pills.push(style(`${counts.error} err`, ANSI.brightRed));
  if (counts.attention) pills.push(style(`${counts.attention} attn`, ANSI.yellow));
  return pills.length ? pills.join(style(' / ', ANSI.dim)) : style('0 tasks', ANSI.dim);
}

function renderHeader(board, state, cols) {
  const counts = summarizeCounts(board?.jobs || []);
  const wsName = path.basename(board?.workspace || process.cwd()) || 'workspace';
  const spinner = SPINNER_FRAMES[state.tick % SPINNER_FRAMES.length];
  const liveGlyph = counts.running
    ? style(`${spinner} LIVE`, ANSI.brightYellow, ANSI.bold)
    : style('● IDLE', ANSI.green);
  const filterBadge =
    state.filter !== 'all' ? ` ${style(`[filter:${state.filter}]`, ANSI.cyan)}` : '';
  const clockText = formatClock(board?.updated_at);
  const sep = style(' · ', ANSI.dim);
  const left =
    ` ${style('◆ COSPAN BOARD', ANSI.bold, ANSI.brightCyan)}${sep}` +
    `${style(wsName, ANSI.bold)}${sep}${liveGlyph}${sep}` +
    `${buildHeaderPills(counts)}${filterBadge}`;
  const rightBudget = clockText ? displayWidth(clockText) + 2 : 0;
  const leftPadded = padLine(left, Math.max(10, cols - rightBudget));
  const full = clockText ? `${leftPadded} ${style(clockText, ANSI.dim)} ` : leftPadded;
  return style(padLine(full, cols), ANSI.bgHeader);
}

function formatChannelTag(job) {
  if (!job.channel) return '';
  const name = truncatePlain(job.channel, 10, '');
  if (job.fallback_used) return style(` [fb:${name}]`, ANSI.brightYellow);
  return style(`@${name}`, ANSI.dim);
}

function formatJobTitleRow(job, width, selected, tick) {
  const st = statusInfo(job.status, tick);
  const pointer = selected ? style('▸', ANSI.brightCyan, ANSI.bold) : ' ';
  const targetColor = TARGET_COLOR[job.target] || ANSI.white;
  const modelStr = job.model ? truncatePlain(job.model, 16, '') : 'default';
  const effortStr = job.effort ? `/${job.effort}` : '';
  const roTag = job.readonly ? style(' [ro]', ANSI.dim) : '';
  const wtLabel = job.worktree_name ? truncatePlain(job.worktree_name, 10, '') : '';
  const wtTag = wtLabel ? style(` [wt:${wtLabel}]`, ANSI.magenta) : '';
  const timeText =
    job.status === 'running'
      ? formatDuration(job.elapsed_ms)
      : formatRelativeTime(job.finished_at || job.started_at);

  const leftPart =
    `${pointer} ${style(st.icon, st.color)} ` +
    `${style(job.target, targetColor, ANSI.bold)}` +
    `${formatChannelTag(job)} ` +
    `${style(`${modelStr}${effortStr}`, ANSI.dim)}${roTag}${wtTag}`;
  const timeW = displayWidth(timeText);
  const leftMax = Math.max(8, width - timeW - 2);
  const leftClipped = padLine(leftPart, leftMax);
  const timeColor = job.status === 'running' ? ANSI.brightYellow : ANSI.dim;
  const row = `${leftClipped} ${style(timeText, timeColor)} `;
  return selected ? style(padLine(row, width), ANSI.bgSelected) : padLine(row, width);
}

function formatJobSubRow(job, width, selected) {
  const phasePrefix = job.status === 'running' && job.phase ? `[${job.phase}] ` : '';
  const summary = sanitizeInline(job.prompt_preview || job.latest_text || job.id);
  const text = `    ${truncatePlain(`${phasePrefix}${summary}`, Math.max(6, width - 5))}`;
  return selected
    ? style(padLine(text, width), ANSI.bgSelected, ANSI.white)
    : style(padLine(text, width), ANSI.dim);
}

function renderEmptyRoster(width, height, filter) {
  const lines = [];
  const title =
    filter !== 'all'
      ? `No jobs matching filter "${filter}"`
      : 'No cospan jobs recorded in this workspace';
  lines.push(padLine(style(` ${title}`, ANSI.yellow), width));
  lines.push(padLine('', width));
  lines.push(padLine(style(' Dispatch via agy or CLI:', ANSI.dim), width));
  lines.push(padLine(style('   /cospan-claude <task>', ANSI.cyan), width));
  lines.push(padLine(style('   /cospan-codex  <task>', ANSI.cyan), width));
  if (filter !== 'all') {
    lines.push(padLine(style(' Press [f] to switch filter back to all.', ANSI.dim), width));
  }
  while (lines.length < height) lines.push(padLine('', width));
  return lines.slice(0, height);
}

function renderRosterPane(jobs, selectedId, { width, height, tick, filter }) {
  const out = [];
  const { idx, startIdx, maxVisible, bodyHeight } = computeRosterWindow(jobs, selectedId, height);
  const titleText = jobs.length ? ` Tasks (${idx + 1}/${jobs.length})` : ' Tasks (0)';
  out.push(padLine(style(titleText, ANSI.bold, ANSI.cyan), width));
  if (!jobs.length) {
    return [...out, ...renderEmptyRoster(width, bodyHeight, filter)];
  }
  for (const job of jobs.slice(startIdx, startIdx + maxVisible)) {
    const isSel = job.id === selectedId;
    out.push(formatJobTitleRow(job, width, isSel, tick));
    if (out.length < height) out.push(formatJobSubRow(job, width, isSel));
  }
  while (out.length < height) out.push(padLine('', width));
  return out.slice(0, height);
}

function renderTabBar(activeTab, scrollInfo, width) {
  const parts = BOARD_TAB_DEFS.map((t) =>
    t.id === activeTab
      ? style(` ${t.label} `, ANSI.bold, ANSI.brightCyan, ANSI.underline)
      : style(` ${t.label} `, ANSI.dim)
  );
  const pos = scrollInfo ? style(`  ${scrollInfo}`, ANSI.dim) : '';
  return padLine(` ${parts.join(style('│', ANSI.dim))}${pos}`, width);
}

function buildDetailContent(detail, tab, width) {
  if (!detail || !detail.ok) {
    return [style(detail?.error || 'Select a task to inspect details.', ANSI.dim)];
  }
  if (tab === 'result') return buildResultLines(detail, width);
  if (tab === 'log') return buildLogLines(detail, width);
  return buildOverviewLines(detail, width);
}

function renderDetailPane(detail, state, { width, height }) {
  const out = [];
  const innerWidth = Math.max(10, width - 2);
  const allLines = buildDetailContent(detail, state.tab, innerWidth);
  const bodyHeight = Math.max(1, height - 2);
  const maxScroll = Math.max(0, allLines.length - bodyHeight);
  const scroll = Math.max(0, Math.min(state.detailScroll || 0, maxScroll));
  const scrollInfo =
    allLines.length > bodyHeight
      ? `L${scroll + 1}-${Math.min(allLines.length, scroll + bodyHeight)}/${allLines.length}`
      : '';

  out.push(renderTabBar(state.tab, scrollInfo, width));
  out.push(padLine(style('─'.repeat(Math.max(1, width)), ANSI.dim), width));
  for (const line of allLines.slice(scroll, scroll + bodyHeight)) {
    out.push(padLine(` ${line}`, width));
  }
  while (out.length < height) out.push(padLine('', width));
  return out.slice(0, height);
}

function renderFooter(state, cols) {
  if (state.confirmCancelId) {
    const prompt =
      ` Cancel running job ${state.confirmCancelId}? ` +
      `${style('[y]', ANSI.bold, ANSI.brightRed)} Confirm  ` +
      `${style('[n/Esc]', ANSI.bold)} Abort`;
    return style(padLine(prompt, cols), ANSI.bgWarn);
  }
  const keys =
    cols >= 94
      ? ' ↑/↓ Select · ←/→/1-3/Click Tab · j/k Scroll · f Filter · c Cancel · r Refresh · q Quit'
      : ' ↑↓ Sel · ←→/1-3/Click Tab · j/k Scr · f Flt · c Kill · r Ref · q Quit';
  const toast = state.toast ? `  ${style(`│ ${state.toast}`, ANSI.brightCyan, ANSI.bold)}` : '';
  return style(padLine(`${style(keys, ANSI.dim)}${toast}`, cols), ANSI.bgHeader);
}

export function renderBoardFrame({ board, visibleJobs, detail, state, cols = 110, rows = 30 }) {
  const layout = computeBoardLayout(cols, rows);
  const header = renderHeader(board, state, layout.cols);
  const footer = renderFooter(state, layout.cols);

  const rosterLines = renderRosterPane(visibleJobs, state.selectedId, {
    width: layout.roster.width,
    height: layout.roster.height,
    tick: state.tick,
    filter: state.filter,
  });
  const detailLines = renderDetailPane(detail, state, {
    width: layout.detail.width,
    height: layout.detail.height,
  });

  let middleLines;
  if (layout.mode === 'wide') {
    const sep = style('│', ANSI.dim);
    middleLines = rosterLines.map(
      (l, i) => `${l}${sep}${detailLines[i] || padLine('', layout.detail.width)}`
    );
  } else {
    const divider = padLine(style('─'.repeat(layout.cols), ANSI.dim), layout.cols);
    middleLines = [...rosterLines, divider, ...detailLines];
  }

  return [header, ...middleLines.slice(0, layout.contentHeight), footer].join('\n');
}
