import { cancelBoardJob, listWorkspaceBoard, readBoardJobDetail } from '../sidebar/state.mjs';
import { hitTestBoard } from './render.mjs';

export { parseInputEvents, parseKeyInput } from './input.mjs';

export const BOARD_FILTERS = [
  'all',
  'running',
  'claude',
  'codex',
  'agy',
  'dsh',
  'grok',
  'acpx',
  'flow',
];
export const BOARD_TABS = ['overview', 'result', 'log'];

export function filterBoardJobs(jobs, filter) {
  if (!Array.isArray(jobs)) return [];
  if (!filter || filter === 'all') return jobs;
  if (filter === 'running') return jobs.filter((j) => j.status === 'running');
  return jobs.filter((j) => j.target === filter);
}

function normalizeFilter(raw) {
  const v = String(raw || 'all').toLowerCase();
  return BOARD_FILTERS.includes(v) ? v : 'all';
}

function setToast(state, msg, durationMs = 3000) {
  state.toast = msg;
  state.toastUntil = Date.now() + durationMs;
}

function syncSelectionAndDetail(ctx) {
  const { state, deps } = ctx;
  ctx.visibleJobs = filterBoardJobs(ctx.board.jobs || [], state.filter);
  const exists = visibleJobExists(ctx.visibleJobs, state.selectedId);
  if (!exists) {
    state.selectedId = ctx.visibleJobs[0]?.id || null;
    state.detailScroll = 0;
  }
  if (state.confirmCancelId) {
    const target = (ctx.board.jobs || []).find((j) => j.id === state.confirmCancelId);
    if (!target || target.status !== 'running') state.confirmCancelId = null;
  }
  ctx.detail = state.selectedId ? deps.readDetail(ctx.board.workspace, state.selectedId) : null;
}

function visibleJobExists(jobs, id) {
  return Boolean(id && jobs.some((j) => j.id === id));
}

function selectJobById(ctx, jobId) {
  if (!jobId || jobId === ctx.state.selectedId) return;
  if (!visibleJobExists(ctx.visibleJobs, jobId)) return;
  ctx.state.selectedId = jobId;
  ctx.state.detailScroll = 0;
  ctx.detail = ctx.deps.readDetail(ctx.board.workspace, jobId);
}

function moveSelection(ctx, delta) {
  if (!ctx.visibleJobs.length) return;
  const cur = Math.max(
    0,
    ctx.visibleJobs.findIndex((j) => j.id === ctx.state.selectedId)
  );
  const next = Math.max(0, Math.min(ctx.visibleJobs.length - 1, cur + delta));
  selectJobById(ctx, ctx.visibleJobs[next].id);
}

function switchTab(state, nextTab) {
  if (state.tab !== nextTab) {
    state.tab = nextTab;
    state.detailScroll = 0;
  }
}

function cycleTab(state, delta) {
  const idx = BOARD_TABS.indexOf(state.tab);
  switchTab(state, BOARD_TABS[(idx + delta + BOARD_TABS.length) % BOARD_TABS.length]);
}

function requestCancel(ctx) {
  const job = ctx.visibleJobs.find((j) => j.id === ctx.state.selectedId);
  if (!job) {
    setToast(ctx.state, 'No job selected', 1800);
    return;
  }
  if (job.status !== 'running') {
    setToast(ctx.state, `Job ${job.id} is already ${job.status}`, 2000);
    return;
  }
  ctx.state.confirmCancelId = job.id;
}

async function executeCancel(ctx, refreshFn) {
  const { state, deps } = ctx;
  const targetId = state.confirmCancelId;
  if (!targetId || state.canceling) return;
  state.confirmCancelId = null;
  state.canceling = true;
  setToast(state, `Canceling ${targetId}…`, 5000);
  try {
    const res = await deps.cancelJob(ctx.board.workspace, targetId);
    setToast(state, res?.message || (res?.ok ? `Canceled ${targetId}` : 'Cancel failed'), 3500);
  } catch (err) {
    setToast(state, `Cancel error: ${err?.message || err}`, 3500);
  } finally {
    state.canceling = false;
    refreshFn();
  }
}

function handleMouseEvent(ctx, event, size) {
  if (ctx.state.confirmCancelId) return;
  const hit = hitTestBoard({
    col: event.col,
    row: event.row,
    cols: size.cols,
    rows: size.rows,
    visibleJobs: ctx.visibleJobs,
    selectedId: ctx.state.selectedId,
  });
  if (!hit) return;
  if (event.type === 'mouse_click') {
    if (hit.kind === 'tab') switchTab(ctx.state, hit.tab);
    else if (hit.kind === 'job') selectJobById(ctx, hit.jobId);
    return;
  }
  if (event.type === 'mouse_wheel') {
    if (hit.kind === 'job' || hit.kind === 'roster') moveSelection(ctx, event.dir);
    else ctx.state.detailScroll = Math.max(0, ctx.state.detailScroll + event.dir * 3);
  }
}

function buildActionHandlers(ctx, refreshFn) {
  const { state } = ctx;
  return {
    up: () => moveSelection(ctx, -1),
    down: () => moveSelection(ctx, 1),
    next_tab: () => cycleTab(state, 1),
    prev_tab: () => cycleTab(state, -1),
    tab_overview: () => switchTab(state, 'overview'),
    tab_result: () => switchTab(state, 'result'),
    tab_log: () => switchTab(state, 'log'),
    scroll_down: () => {
      state.detailScroll += 2;
    },
    scroll_up: () => {
      state.detailScroll = Math.max(0, state.detailScroll - 2);
    },
    pgdn: () => {
      state.detailScroll += 10;
    },
    pgup: () => {
      state.detailScroll = Math.max(0, state.detailScroll - 10);
    },
    scroll_top: () => {
      state.detailScroll = 0;
    },
    scroll_bottom: () => {
      state.detailScroll = 99999;
    },
    cycle_filter: () => {
      const idx = BOARD_FILTERS.indexOf(state.filter);
      state.filter = BOARD_FILTERS[(idx + 1) % BOARD_FILTERS.length];
      syncSelectionAndDetail(ctx);
      setToast(state, `Filter: ${state.filter}`, 1800);
    },
    request_cancel: () => requestCancel(ctx),
    refresh: () => {
      refreshFn();
      setToast(state, 'Refreshed', 1200);
    },
  };
}

export function createBoardController({
  workspace,
  initialFilter = 'all',
  listBoard = listWorkspaceBoard,
  readDetail = readBoardJobDetail,
  cancelJob = cancelBoardJob,
} = {}) {
  const ctx = {
    deps: { listBoard, readDetail, cancelJob },
    board: { workspace: workspace || process.cwd(), jobs: [], updated_at: null },
    visibleJobs: [],
    detail: null,
    state: {
      selectedId: null,
      tab: 'overview',
      filter: normalizeFilter(initialFilter),
      detailScroll: 0,
      confirmCancelId: null,
      toast: null,
      toastUntil: 0,
      tick: 0,
      canceling: false,
    },
  };

  const getSnapshot = () => ({
    board: ctx.board,
    visibleJobs: ctx.visibleJobs,
    detail: ctx.detail,
    state: { ...ctx.state },
  });

  const refresh = () => {
    ctx.board = ctx.deps.listBoard(workspace);
    syncSelectionAndDetail(ctx);
    return getSnapshot();
  };

  const handlers = buildActionHandlers(ctx, refresh);

  const handleAction = async (action) => {
    if (!action) return { quit: false };
    if (ctx.state.confirmCancelId) {
      if (action === 'confirm_yes') {
        await executeCancel(ctx, refresh);
        return { quit: false };
      }
      if (action === 'confirm_no' || action === 'escape') {
        ctx.state.confirmCancelId = null;
        setToast(ctx.state, 'Cancel aborted', 1500);
        return { quit: false };
      }
      return { quit: action === 'quit' };
    }
    if (action === 'quit') return { quit: true };
    if (handlers[action]) handlers[action]();
    return { quit: false };
  };

  const handleEvent = async (event, size = { cols: 110, rows: 30 }) => {
    if (!event) return { quit: false };
    if (event.type === 'key') return handleAction(event.action);
    if (event.type === 'mouse_click' || event.type === 'mouse_wheel') {
      handleMouseEvent(ctx, event, size);
    }
    return { quit: false };
  };

  const hasRunningJobs = () => (ctx.board.jobs || []).some((j) => j.status === 'running');

  const tick = () => {
    if (hasRunningJobs()) ctx.state.tick += 1;
    if (ctx.state.toast && Date.now() >= ctx.state.toastUntil) ctx.state.toast = null;
  };

  return { refresh, handleAction, handleEvent, tick, hasRunningJobs, getSnapshot };
}
