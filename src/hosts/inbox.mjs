import fs from 'node:fs';
import path from 'node:path';
import { cospanHomeDir } from '../runtime/targets/config.mjs';
import { classifyFallbackReason, shortFailureSummary } from '../runtime/targets/fallback.mjs';
import { liveJobStatus } from '../runtime/jobs/store.mjs';
import { hasUnsettledIsolation } from '../runtime/jobs/workspace-lease.mjs';
import { buildReview } from '../runtime/review/review.mjs';
import { boardSpecMeta } from './sidebar/board-spec.mjs';
import { trajectoryHeaders } from './sidebar/global-index.mjs';

const FAILURE_WINDOW_MS = 48 * 3600 * 1000;
const RECENT_LIMIT = 20;
const FAILED = new Set(['error', 'crashed', 'attention']);

function allJobs() {
  const base = path.join(cospanHomeDir(), 'trajectories');
  let dirs = [];
  try {
    dirs = fs.readdirSync(base);
  } catch {}
  return dirs
    .flatMap((dir) => trajectoryHeaders(path.join(base, dir)))
    .map((job) => ({ job, status: liveJobStatus(job) }));
}

function failureText(job) {
  const recorded = job.native?.stream_error;
  if (recorded) return recorded;
  try {
    return fs.readFileSync(job.result_file, 'utf8').split('\n{')[0].replace(/^.*\n/u, '').trim();
  } catch {
    return job.reason || 'no report';
  }
}

function describe({ job, status }) {
  return {
    id: job.id,
    status,
    target: job.target,
    model: job.model || null,
    channel: job.channel || null,
    readonly: Boolean(job.readonly),
    cwd: job.cwd,
    title: boardSpecMeta(job)?.prompt_preview || job.id,
    caller_host: job.caller_host || null,
    caller_session_id: job.caller_session_id || null,
    conversation_id: job.conversation_id || null,
    started_at: job.started_at,
    finished_at: job.finished_at || null,
  };
}

// The same task given again to the same target, as people do instead of `restart`.
const taskKey = (job) => [job.cwd, job.target, boardSpecMeta(job)?.prompt_preview].join('\0');

// Includes changes that could not be collected, or whose accept was interrupted.
const awaitsUser = (job) =>
  job.isolation?.mode === 'worktree' &&
  job.isolation.state !== 'removing' &&
  hasUnsettledIsolation(job);

const endedAt = (job) => Date.parse(job.finished_at || job.started_at) || 0;

function describeFailure(entry) {
  const message = failureText(entry.job);
  return {
    ...describe(entry),
    message: shortFailureSummary({ message }),
    category: classifyFallbackReason({ reason: entry.job.reason, message }),
    resumable: entry.status === 'attention',
  };
}

/** The latest outcome per target: enough to see which one is signed out or out of quota. */
function targetHealth(entries) {
  const latest = new Map();
  for (const entry of entries) {
    if (entry.status === 'running' || entry.status === 'canceled') continue;
    if (entry.job.target === 'flow') continue;
    const known = latest.get(entry.job.target);
    if (!known || endedAt(entry.job) > endedAt(known.job)) latest.set(entry.job.target, entry);
  }
  return [...latest.values()].map((entry) => {
    const failure = FAILED.has(entry.status) ? describeFailure(entry) : null;
    // A task-level failure says nothing about whether the target is reachable.
    const down = Boolean(failure?.category);
    return {
      target: entry.job.target,
      state: down ? failure.category : 'ok',
      message: down ? failure.message : '',
      at: entry.job.finished_at || entry.job.started_at,
    };
  });
}

function openReviews(entries) {
  const groups = new Map();
  for (const { job } of entries) {
    if (!job.review?.id || job.dismissed) continue;
    groups.set(job.review.id, [...(groups.get(job.review.id) || []), job]);
  }
  const reviews = [];
  for (const jobs of groups.values()) {
    if (!fs.existsSync(jobs[0].cwd)) continue;
    const { root = jobs[0].cwd } = readSpecRoot(jobs[0]);
    const review = buildReview(jobs, root, { checkEdits: false });
    if (review.complete && review.undecided) reviews.push({ ...review, cwd: jobs[0].cwd });
  }
  return reviews.sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
}

function readSpecRoot(job) {
  try {
    return JSON.parse(fs.readFileSync(job.spec_file, 'utf8'));
  } catch {
    return {};
  }
}

/** Everything across all workspaces that waits for the user, runs now, or ended recently. */
export function buildInbox(now = Date.now()) {
  const entries = allJobs();
  const followedUp = new Set(
    entries.flatMap(({ job }) => [job.continued_from, job.restarted_from]).filter(Boolean)
  );
  const finished = entries
    .filter((e) => e.status !== 'running' && !e.job.flow_id)
    .sort((a, b) => endedAt(b.job) - endedAt(a.job));
  const solved = new Map();
  for (const { job, status } of finished) {
    const key = taskKey(job);
    if (status === 'done' && !solved.has(key)) solved.set(key, endedAt(job));
  }
  return {
    changes: finished
      .filter(({ job }) => awaitsUser(job))
      .map((e) => ({
        ...describe(e),
        files: e.job.isolation.files || [],
        outputs: e.job.isolation.outputs || [],
      })),
    reviews: openReviews(entries),
    failures: finished
      .filter(
        ({ job, status }) =>
          FAILED.has(status) &&
          !job.dismissed &&
          !followedUp.has(job.id) &&
          !(solved.get(taskKey(job)) > endedAt(job)) &&
          !awaitsUser(job) &&
          fs.existsSync(job.cwd) &&
          now - endedAt(job) < FAILURE_WINDOW_MS
      )
      .map(describeFailure),
    running: entries.filter((e) => e.status === 'running').map(describe),
    recent: finished
      .filter((e) => e.status === 'done')
      .slice(0, RECENT_LIMIT)
      .map(describe),
    targets: targetHealth(entries),
  };
}
