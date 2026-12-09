import { die, durationToMs } from '../runtime/jobs/contract.mjs';
import { ANSI } from '../hosts/tui/ansi.mjs';
import {
  BOARD_FILTERS,
  createBoardController,
  parseInputEvents,
} from '../hosts/tui/controller.mjs';
import { renderBoardFrame } from '../hosts/tui/render.mjs';

const DEFAULT_RUNNING_POLL_MS = 1000;
const DEFAULT_IDLE_POLL_MS = 2500;
const TICK_INTERVAL_MS = 300;
const MIN_POLL_MS = 250;

function parseBoardFilter(raw) {
  if (!raw) return 'all';
  const v = String(raw).toLowerCase();
  if (!BOARD_FILTERS.includes(v)) {
    die(`invalid --filter "${raw}" (expected ${BOARD_FILTERS.join('|')})`);
  }
  return v;
}

function parseBoardInterval(raw) {
  if (!raw) return null;
  const ms = durationToMs(raw);
  if (!Number.isFinite(ms) || ms < MIN_POLL_MS) {
    die(`invalid --interval "${raw}" (minimum ${MIN_POLL_MS}ms, e.g. 1s, 2s)`);
  }
  return ms;
}

function terminalSize() {
  return {
    cols: process.stdout.columns || 110,
    rows: process.stdout.rows || 30,
  };
}

function renderOnce(controller) {
  const { cols, rows } = terminalSize();
  const snap = controller.refresh();
  const frame = renderBoardFrame({ ...snap, cols, rows });
  process.stdout.write(`${frame}\n`);
}

function runInteractiveBoard(controller, fixedIntervalMs) {
  return new Promise((resolve) => {
    let closed = false;
    let pollTimer = null;
    let tickTimer = null;

    const draw = (clearFirst = false) => {
      if (closed) return;
      const { cols, rows } = terminalSize();
      const frame = renderBoardFrame({ ...controller.getSnapshot(), cols, rows });
      process.stdout.write(`${clearFirst ? ANSI.clearHome : ANSI.home}${frame}`);
    };

    const schedulePoll = () => {
      if (closed) return;
      clearTimeout(pollTimer);
      const delay =
        fixedIntervalMs ??
        (controller.hasRunningJobs() ? DEFAULT_RUNNING_POLL_MS : DEFAULT_IDLE_POLL_MS);
      pollTimer = setTimeout(() => {
        if (closed) return;
        controller.refresh();
        draw();
        schedulePoll();
      }, delay);
    };

    const cleanup = () => {
      if (closed) return;
      closed = true;
      clearTimeout(pollTimer);
      clearInterval(tickTimer);
      process.stdin.removeListener('data', onData);
      process.stdout.removeListener('resize', onResize);
      process.removeListener('SIGINT', cleanup);
      process.removeListener('SIGTERM', cleanup);
      try {
        if (process.stdin.isTTY) process.stdin.setRawMode(false);
        process.stdin.pause();
      } catch {}
      process.stdout.write(`${ANSI.disableMouse}${ANSI.showCursor}${ANSI.exitAlt}`);
      resolve();
    };

    const onResize = () => draw(true);

    const onData = (chunk) => {
      const events = parseInputEvents(chunk);
      if (!events.length) return;
      void (async () => {
        const size = terminalSize();
        for (const event of events) {
          const res = await controller.handleEvent(event, size);
          if (res?.quit) {
            cleanup();
            return;
          }
        }
        draw();
        schedulePoll();
      })();
    };

    process.stdout.write(`${ANSI.enterAlt}${ANSI.hideCursor}${ANSI.enableMouse}${ANSI.clearHome}`);
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', onData);
    process.stdout.on('resize', onResize);
    process.once('SIGINT', cleanup);
    process.once('SIGTERM', cleanup);

    controller.refresh();
    draw(true);
    schedulePoll();
    tickTimer = setInterval(() => {
      if (closed) return;
      const prevToast = controller.getSnapshot().state.toast;
      controller.tick();
      const curToast = controller.getSnapshot().state.toast;
      if (controller.hasRunningJobs() || prevToast !== curToast) draw();
    }, TICK_INTERVAL_MS);
  });
}

export async function cmdBoard(opts) {
  const filter = parseBoardFilter(opts.filter);
  const fixedIntervalMs = parseBoardInterval(opts.interval);
  const workspace = opts._[0] || process.cwd();
  const controller = createBoardController({ workspace, initialFilter: filter });

  if (opts.once || !process.stdout.isTTY || !process.stdin.isTTY) {
    renderOnce(controller);
    return;
  }
  await runInteractiveBoard(controller, fixedIntervalMs);
}
