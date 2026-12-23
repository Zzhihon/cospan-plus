import path from 'node:path';
import { execFile } from 'node:child_process';
import { isExecutableFile } from '../runtime/targets/registry.mjs';
import { excerpt } from '../runtime/observation.mjs';

const SOURCE_TIMEOUT_MS = 5000;
const WRITING_MS = 15 * 60 * 1000;
const RECENT_MS = 24 * 3600 * 1000;
const NEEDS_PERSON = new Set(['blocked', 'waiting']);
const STAGES = ['needs_you', 'working', 'stalled', 'recent', 'quiet'];

function orcaBinary() {
  if (process.env.ORCA_CLI_COMMAND) return process.env.ORCA_CLI_COMMAND;
  // Only the app's own path: on Linux a bare `orca` is the GNOME screen reader.
  const bundled = '/Applications/Orca.app/Contents/Resources/bin/orca';
  return isExecutableFile(bundled) ? bundled : null;
}

function readOrca() {
  const binary = orcaBinary();
  if (!binary) return Promise.resolve({ rows: [], source: { ok: false, error: 'not installed' } });
  return new Promise((resolve) => {
    const options = {
      timeout: SOURCE_TIMEOUT_MS,
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
    };
    execFile(binary, ['worktree', 'ps', '--json'], options, (error, stdout) => {
      try {
        const { result } = JSON.parse(stdout);
        resolve({ rows: result.worktrees, source: { ok: true } });
      } catch {
        const reason = error ? error.message.split('\n')[0] : 'unreadable answer';
        resolve({ rows: [], source: { ok: false, error: reason } });
      }
    });
  });
}

/**
 * Optional project board (`kg serve`): stages, questions left open by sessions, and notes. It
 * lists only projects its owner allowed, so for anything else no conversation text is shown.
 */
async function readBoard(statusUrl) {
  const none = { projects: [], waiting: [], working: [] };
  if (!statusUrl) return { ...none, source: { ok: false, error: 'not configured' } };
  const get = async (route) => {
    const url = `${statusUrl.replace(/\/+$/u, '')}/api/plane/${route}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };
  try {
    const [board, working] = await Promise.all([
      get('projects'),
      get('sessions?state=working&limit=50'),
    ]);
    return {
      projects: board.items,
      waiting: board.attention.waiting,
      working: working.items,
      source: { ok: true, collected_at: iso(board.collected_at), stale: Boolean(board.stale) },
    };
  } catch (error) {
    return {
      ...none,
      source: { ok: false, error: error.cause?.code || error.cause?.message || error.message },
    };
  }
}

const iso = (seconds) => (seconds ? new Date(seconds * 1000).toISOString() : null);
const millisIso = (ms) => (ms ? new Date(ms).toISOString() : null);
const latest = (times) => times.reduce((a, b) => (b && (!a || b > a) ? b : a), null);

function inside(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function groupOrcaRows(rows) {
  const groups = new Map();
  for (const row of rows) {
    if (row.isArchived) continue;
    groups.set(row.repoId || row.path, [...(groups.get(row.repoId || row.path) || []), row]);
  }
  return [...groups.values()].map((group) => {
    const main = group.find((r) => r.isMainWorktree) || group[0];
    return { name: main.repo || path.basename(main.path), path: main.path, rows: group };
  });
}

function orcaFacts(group) {
  const agents = group?.rows.flatMap((r) => r.agents || []) || [];
  const count = (test) => agents.filter(test).length;
  return {
    agents_working: count((a) => a.state === 'working'),
    agents_blocked: count((a) => NEEDS_PERSON.has(a.state)),
    // A finished agent's `updatedAt` moves when Orca restarts, so only a busy one's counts.
    last: latest([
      ...(group?.rows.map((r) => millisIso(r.lastActivityAt)) || []),
      ...agents.filter((a) => a.state !== 'done').map((a) => millisIso(a.updatedAt)),
    ]),
  };
}

function sessionFact(session, text) {
  return {
    agent: session.source,
    session_id: session.session_id,
    at: iso(session.last_active),
    text: excerpt(String(text || '').trim(), 600, true).text,
  };
}

function boardFacts(item, board, now) {
  if (!item) return { tracked: false, waiting: [], doing: [] };
  const mine = (list) => list.filter((s) => s.project === item.name);
  return {
    tracked: true,
    waiting: mine(board.waiting).map((s) => ({
      ...sessionFact(s, s.last_agent_tail || s.last_agent),
      why: s.waiting_reason || null,
    })),
    // The board goes by file times, which a restart also touches; go by the last message.
    doing: mine(board.working)
      .filter((s) => now - s.last_active * 1000 < WRITING_MS)
      .map((s) => sessionFact(s, s.last_user)),
    dirty: item.dirty ?? null,
    open_prs: item.open_prs ?? null,
    note: item.kb ? { text: item.kb.state, updated: item.kb.updated } : null,
    last_conclusion: item.last_conclusion
      ? { text: item.last_conclusion.text, at: iso(item.last_conclusion.ts) }
      : null,
  };
}

function inboxFacts(inbox, paths) {
  const count = (items) => items.filter((i) => paths.some((p) => inside(i.cwd, p))).length;
  return {
    changes: count(inbox.changes),
    reviews: count(inbox.reviews),
    failures: count(inbox.failures),
    running: count(inbox.running),
  };
}

function stageOf(project, boardStage, now) {
  const { waiting, agents_blocked: blocked, dispatched } = project;
  if (waiting.length || blocked || dispatched.changes || dispatched.reviews) return 'needs_you';
  if (project.agents_working || project.doing.length || dispatched.running) return 'working';
  if (boardStage === 'stalled') return 'stalled';
  return now - Date.parse(project.last_activity || 0) < RECENT_MS ? 'recent' : 'quiet';
}

/** Join the sources by directory; pure, so every judgement can be tested. */
export function mergeProjects({ rows, board, inbox, now }) {
  const groups = groupOrcaRows(rows);
  const claimed = new Set();
  const pairs = board.projects.map((item) => {
    const roots = (item.repos || []).map((r) => r.path);
    const group = groups.find(
      (g) => !claimed.has(g) && (roots.includes(g.path) || g.name === item.name)
    );
    if (group) claimed.add(group);
    return { item, group };
  });
  pairs.push(...groups.filter((g) => !claimed.has(g)).map((group) => ({ item: null, group })));

  return pairs
    .map(({ item, group }) => {
      const { last, ...agents } = orcaFacts(group);
      const paths = [
        ...new Set([
          ...(group?.rows.map((r) => r.path) || []),
          ...(item?.repos || []).map((r) => r.path),
        ]),
      ];
      const facts = boardFacts(item, board, now);
      const seen = [...facts.waiting, ...facts.doing].map((s) => s.at);
      const project = {
        name: item?.name || group.name,
        path: group?.path || paths[0] || null,
        ...agents,
        ...facts,
        dispatched: inboxFacts(inbox, paths),
        last_activity: latest([last, facts.last_conclusion?.at, ...seen]) || iso(item?.last_action),
      };
      return { stage: stageOf(project, item?.stage, now), ...project };
    })
    .sort(
      (a, b) =>
        STAGES.indexOf(a.stage) - STAGES.indexOf(b.stage) ||
        String(b.last_activity).localeCompare(String(a.last_activity))
    );
}

export async function buildOverview({ inbox, statusUrl, now = Date.now() }) {
  const [orca, board] = await Promise.all([readOrca(), readBoard(statusUrl)]);
  return {
    at: new Date(now).toISOString(),
    sources: { orca: orca.source, board: board.source },
    projects: mergeProjects({ rows: orca.rows, board, inbox, now }),
    inbox,
  };
}
