import { buildInbox } from '../hosts/inbox.mjs';
import { buildOverview } from '../hosts/projects.mjs';
import { die } from '../runtime/jobs/contract.mjs';

function age(at, now) {
  if (!at) return 'unknown time';
  const minutes = Math.max(0, Math.round((now - Date.parse(at)) / 60_000));
  if (minutes < 60) return `${minutes}m ago`;
  return minutes < 48 * 60
    ? `${Math.round(minutes / 60)}h ago`
    : `${Math.round(minutes / 1440)}d ago`;
}

function facts(p) {
  const { changes, reviews, failures, running } = p.dispatched;
  return [
    [p.waiting.length, 'session(s) waiting for an answer'],
    [p.agents_blocked, 'agent(s) blocked on the user'],
    [changes, 'change(s) to accept'],
    [reviews, 'review(s) to decide'],
    [failures, 'failed dispatch(es)'],
    [p.agents_working, 'agent(s) working'],
    [running, 'dispatch(es) running'],
    [p.dirty, 'uncommitted file(s)'],
    [p.open_prs, 'open PR(s)'],
  ]
    .filter(([n]) => n)
    .map(([n, label]) => `${n} ${label}`)
    .join(', ');
}

function formatLine(p, now) {
  const what = facts(p) || 'nothing open';
  const limit = p.tracked ? '' : ' (state only: not on the board)';
  return `[${p.stage}] ${p.name}: ${what}; last activity ${age(p.last_activity, now)}${limit}`;
}

function formatDetail(p, now) {
  const lines = [formatLine(p, now), `path: ${p.path}`];
  for (const s of p.waiting) {
    lines.push(`waiting (${s.agent}, ${age(s.at, now)}${s.why ? `, ${s.why}` : ''}):`, s.text);
  }
  for (const s of p.doing) lines.push(`working on (${s.agent}, ${age(s.at, now)}): ${s.text}`);
  if (p.last_conclusion) {
    lines.push(`last conclusion (${age(p.last_conclusion.at, now)}): ${p.last_conclusion.text}`);
  }
  if (p.note?.text) lines.push(`project note (written ${p.note.updated}): ${p.note.text}`);
  return lines.join('\n');
}

function findProject(projects, wanted) {
  const name = wanted.toLowerCase();
  const exact = projects.filter((p) => p.name.toLowerCase() === name);
  const matches = exact.length
    ? exact
    : projects.filter((p) => p.name.toLowerCase().includes(name));
  if (matches.length === 1) return matches[0];
  const options = (matches.length ? matches : projects).map((p) => p.name).join(', ');
  return die(
    `${matches.length ? 'several projects match' : 'no project matches'} "${wanted}": ${options}`
  );
}

function formatSources({ orca, board }) {
  const state = (s) => {
    if (!s.ok) return `unavailable (${s.error})`;
    if (!s.collected_at) return 'live';
    return `collected ${s.collected_at}${s.stale ? ', OUT OF DATE' : ''}`;
  };
  return `Sources: Orca ${state(orca)}; project board ${state(board)}.`;
}

export async function cmdOverview(opts) {
  const overview = await buildOverview({
    inbox: buildInbox(),
    statusUrl: opts.statusUrl || process.env.COSPAN_STATUS_URL || null,
  });
  const wanted = opts._[0];
  const chosen = wanted ? [findProject(overview.projects, wanted)] : overview.projects;
  if (opts.json) {
    process.stdout.write(`${JSON.stringify({ ...overview, projects: chosen })}\n`);
    return;
  }
  const now = Date.parse(overview.at);
  const body = wanted
    ? chosen.map((p) => formatDetail(p, now))
    : chosen.filter((p) => p.stage !== 'quiet').map((p) => formatLine(p, now));
  const quiet = wanted ? 0 : chosen.length - body.length;
  if (quiet) body.push(`${quiet} more project(s) had no activity in the last day.`);
  process.stdout.write(`${[...body, formatSources(overview.sources)].join('\n')}\n`);
}
