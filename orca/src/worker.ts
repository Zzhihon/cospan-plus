import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { OrcaWorkerApi } from 'orca/worker';
import type { Outcome, Overview, Project } from './protocol';

const POLL_MS = 15_000;
const MAX_TEXT = 200_000;

function firstExisting(paths: string[]): string | null {
  return paths.find((path) => path && existsSync(path)) ?? null;
}

async function textSetting(orca: OrcaWorkerApi, key: string): Promise<string> {
  const value = await orca.settings.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

/** Orca is started from the Dock, so its PATH often lacks Homebrew and version managers. */
async function findNode(orca: OrcaWorkerApi): Promise<string | null> {
  const onPath = (process.env.PATH ?? '').split(delimiter).map((dir) => join(dir, 'node'));
  return firstExisting([
    await textSetting(orca, 'nodePath'),
    ...onPath,
    '/opt/homebrew/bin/node',
    '/usr/local/bin/node',
  ]);
}

async function findCospan(orca: OrcaWorkerApi): Promise<string | null> {
  return firstExisting([
    await textSetting(orca, 'cospanPath'),
    fileURLToPath(new URL('../../bin/cospan.mjs', import.meta.url)),
    join(homedir(), '.cospan', 'repo', 'bin', 'cospan.mjs'),
  ]);
}

async function run(orca: OrcaWorkerApi, args: string[], cwd = homedir()): Promise<Outcome> {
  const [node, cospan] = [await findNode(orca), await findCospan(orca)];
  if (!node) return { ok: false, text: '找不到 Node.js，请在插件设置里填写路径。' };
  if (!cospan) return { ok: false, text: '找不到 cospan，请在插件设置里填写 cospan.mjs 的路径。' };
  if (!existsSync(cwd)) return { ok: false, text: `目录已不存在：${cwd}` };
  return new Promise((resolve) => {
    const options = { cwd, maxBuffer: 32 * 1024 * 1024, timeout: 60_000 };
    execFile(node, [cospan, ...args], options, (error, stdout, stderr) => {
      const text = (error ? stderr || stdout || error.message : stdout).trim();
      resolve({ ok: !error, text });
    });
  });
}

function count({ inbox, projects }: Overview): { waiting: number; running: number } {
  const sum = (of: (p: Project) => number): number => projects.reduce((n, p) => n + of(p), 0);
  const dispatches = inbox.changes.length + inbox.reviews.length + inbox.failures.length;
  return {
    waiting: dispatches + sum((p) => p.waiting.length + p.agents_blocked),
    running: inbox.running.length + sum((p) => p.agents_working),
  };
}

/** What a person would notice; the clock in every answer is not a change. */
function fingerprint({ projects, inbox, sources }: Overview): string {
  return JSON.stringify([projects, inbox, sources.orca.ok, sources.board.ok, sources.board.stale]);
}

let stop = (): void => {};

export default function activate(orca: OrcaWorkerApi): void {
  let last = '';
  let current: Overview | null = null;
  let error: string | null = null;

  function waitingNames(): string {
    const names = current?.projects.filter((p) => p.stage === 'needs_you').map((p) => p.name);
    return names?.length ? `等你：${names.join('、')}` : '各项目进度和派发的任务';
  }

  async function showStatus(): Promise<void> {
    const down = current?.inbox.targets.filter((t) => t.state !== 'ok') ?? [];
    const { waiting, running } = current ? count(current) : { waiting: 0, running: 0 };
    const parts = [waiting ? `${waiting} 等你` : '', running ? `${running} 在跑` : ''];
    await orca.host.call('statusBar.update', {
      id: 'inbox',
      text: (parts.filter(Boolean).join(' · ') || '总览').slice(0, 64),
      tone: error || down.length ? 'warning' : waiting ? 'accent' : 'neutral',
      tooltip: (
        error ??
        (down.map((t) => `${t.target}：${t.message}`).join('\n') || waitingNames())
      ).slice(0, 256),
    });
  }

  async function refresh(): Promise<void> {
    const statusUrl = await textSetting(orca, 'statusUrl');
    const board = statusUrl ? ['--status-url', statusUrl] : [];
    const answer = await run(orca, ['overview', '--json', ...board]);
    const before = error;
    try {
      if (!answer.ok) throw new Error(answer.text);
      current = JSON.parse(answer.text) as Overview;
      error = null;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
    const now = current ? fingerprint(current) : '';
    if (now === last && before === error) return;
    last = now;
    if (current) orca.panels.post('overview.changed', { overview: current });
    await showStatus();
  }

  /** Every action changes the inbox, so the panel sees the new state before its button settles. */
  async function act(args: string[], cwd: string): Promise<Outcome> {
    const outcome = await run(orca, args, cwd);
    await refresh();
    return outcome;
  }

  orca.panels.handle('overview.get', async () => {
    await refresh();
    return { overview: current, error };
  });
  orca.panels.handle('job.act', ({ id, cwd, action }) => act([action, id], cwd));
  orca.panels.handle('job.read', async ({ id, cwd, what }) => {
    const { ok, text } = await run(orca, [what, id], cwd);
    return { ok, text: text.slice(0, MAX_TEXT) };
  });
  orca.panels.handle('finding.decide', ({ review, cwd, finding, decision }) =>
    act(['review', decision, review, finding], cwd)
  );
  orca.panels.handle('review.start', async () => {
    const focused = await orca.host.call('workspace.readContext', {});
    const { workspaces } = await orca.host.call('workspace.list', {});
    const workspace = workspaces.find((w) => w.id === focused?.workspaceId);
    if (!workspace) return { ok: false, text: '请先打开一个工作区。' };
    if (workspace.hostId && workspace.hostId !== 'local') {
      return { ok: false, text: '目前只能复核本机上的工作区。' };
    }
    return act(['review', '--by', await textSetting(orca, 'reviewers')], workspace.path);
  });

  let timer: ReturnType<typeof setTimeout>;
  let stopped = false;
  const loop = async (): Promise<void> => {
    await refresh().catch((cause) => orca.log(String(cause)));
    if (!stopped) timer = setTimeout(loop, POLL_MS);
  };
  timer = setTimeout(loop, 0);
  stop = () => {
    stopped = true;
    clearTimeout(timer);
  };
}

export function deactivate(): void {
  stop();
}
