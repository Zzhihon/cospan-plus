import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { getDriver } from '../drivers/index.mjs';
import { extractStructuredJson } from '../flow/schema.mjs';
import { die } from '../jobs/contract.mjs';
import { sh, stripDeliverableFooter } from '../jobs/envelope.mjs';
import { captureTree } from '../jobs/isolation.mjs';
import { readTextRetry } from '../jobs/state-lock.mjs';
import { liveJobStatus, loadState } from '../jobs/store.mjs';
import { launchDetachedJob } from '../jobs/worker.mjs';
import { readDecisions, recordDecisions } from './ledger.mjs';

const REVIEWER_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const SEVERITIES = ['high', 'medium', 'low'];
const SAME_SPOT_LINES = 3;

function gitOut(root, args) {
  const r = sh('git', args, { cwd: root });
  return r.code === 0 ? r.out : null;
}

function defaultBase(root, tree) {
  if (gitOut(root, ['rev-parse', 'HEAD^{tree}']) !== tree) return 'HEAD';
  const upstream = gitOut(root, ['rev-parse', '--abbrev-ref', 'origin/HEAD']);
  const fork = upstream && gitOut(root, ['merge-base', 'HEAD', upstream]);
  if (fork && fork !== gitOut(root, ['rev-parse', 'HEAD'])) return fork;
  return 'HEAD~1';
}

function resolveScope(root, requestedBase) {
  if (!gitOut(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'])) {
    die('`review` needs a git repository with at least one commit');
  }
  const tree = captureTree(root);
  const wanted = requestedBase || defaultBase(root, tree);
  const base = gitOut(root, ['rev-parse', '--verify', '--quiet', `${wanted}^{commit}`]);
  if (!base) die(`cannot resolve the review base "${wanted}"`);
  const changed = gitOut(root, ['diff', '--name-only', base, tree]);
  if (!changed) die(`nothing to review: the workspace matches ${wanted}`);
  return { tree, base, files: changed.split('\n') };
}

export function parseReviewers(raw) {
  const specs = String(raw || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!specs.length) die('`review` requires `--by <target>[/<model>][,<target>[/<model>]...]`');
  if (specs.length > REVIEWER_LETTERS.length) die('too many reviewers');
  return specs.map((spec) => {
    const slash = spec.indexOf('/');
    const target = slash < 0 ? spec : spec.slice(0, slash);
    return { target: getDriver(target).id, model: slash < 0 ? undefined : spec.slice(slash + 1) };
  });
}

function reviewPrompt({ base, files, focus }) {
  const shown = files.slice(0, 200).map((f) => `- ${f}`);
  if (files.length > shown.length) shown.push(`- ... (${files.length - shown.length} more)`);
  return `Review the code change in this workspace. You are one independent reviewer.

See the change with \`git diff ${base}\`; new files may be untracked, so read those directly.
Changed files:
${shown.join('\n')}
${focus ? `\nFocus: ${focus.trim()}\n` : ''}
Report only defects you can support from the code: wrong behavior, data loss, security holes,
races, or broken callers. Check the surrounding code before you report. Skip style and praise.
An empty list is a good answer when the change is sound.

End your reply with one fenced json block in exactly this shape:
\`\`\`json
{"summary": "one or two sentences", "findings": [{"file": "path/from/repo/root", "line": 1,
"severity": "high|medium|low", "title": "short claim", "detail": "why it is wrong and when it
fails", "fix": "smallest correction"}]}
\`\`\``;
}

export function startReview({ root, cwd, by, base, focus, author, effort, timeout }) {
  const reviewers = parseReviewers(by);
  const scope = resolveScope(root, base);
  const stamp = new Date()
    .toISOString()
    .replace(/[-:TZ.]/g, '')
    .slice(2, 14);
  const id = `review-${stamp}-${randomUUID().slice(0, 6)}`;
  const prompt = reviewPrompt({ ...scope, focus });
  const jobs = reviewers.map(({ target, model }, index) =>
    launchDetachedJob({
      target,
      model,
      effort,
      timeout,
      prompt,
      readonly: true,
      cwd,
      review: {
        id,
        reviewer: REVIEWER_LETTERS[index],
        tree: scope.tree,
        base: scope.base,
        author: author || null,
      },
    })
  );
  return { id, ...scope, jobs };
}

function normalizeFinding(raw, id) {
  if (!raw || typeof raw !== 'object' || !raw.title) return null;
  const line = Number.parseInt(raw.line, 10);
  return {
    id,
    file: typeof raw.file === 'string' ? raw.file.replace(/^\.\//u, '') : null,
    line: Number.isInteger(line) && line > 0 ? line : null,
    severity: SEVERITIES.includes(raw.severity) ? raw.severity : 'medium',
    title: String(raw.title),
    detail: String(raw.detail || ''),
    fix: String(raw.fix || ''),
  };
}

function readReviewer(job, root) {
  const status = liveJobStatus(job);
  const info = {
    reviewer: job.review.reviewer,
    by: `${job.target}/${job.model || 'default'}`,
    job_id: job.id,
    status,
    summary: '',
    findings: [],
  };
  if (status !== 'done' || !fs.existsSync(job.result_file)) return info;
  const parsed = extractStructuredJson(stripDeliverableFooter(readTextRetry(job.result_file)));
  if (!parsed.ok || !Array.isArray(parsed.value?.findings)) {
    return { ...info, status: 'unreadable', summary: 'The report has no findings block.' };
  }
  const prefix = `${root}/`;
  info.summary = String(parsed.value.summary || '');
  info.findings = parsed.value.findings
    .map((raw, i) => normalizeFinding(raw, `${info.reviewer}${i + 1}`))
    .filter(Boolean)
    .map((f) => (f.file?.startsWith(prefix) ? { ...f, file: f.file.slice(prefix.length) } : f));
  return info;
}

function nearest(finding, candidates) {
  let best = null;
  let bestGap = SAME_SPOT_LINES + 1;
  for (const other of candidates) {
    if (!finding.line || !other.line || !finding.file || finding.file !== other.file) continue;
    const gap = Math.abs(finding.line - other.line);
    if (gap < bestGap) [best, bestGap] = [other, gap];
  }
  return best;
}

// Mutual, so two defects a few lines apart are not both tied to one finding.
function sameSpotIds(finding, own, others) {
  return others.flatMap((other) => {
    const match = nearest(finding, other.findings);
    return match && nearest(match, own.findings) === finding ? [match.id] : [];
  });
}

/** Files edited since the reviewed snapshot, or null when the snapshot is no longer stored. */
function changedSince(root, tree) {
  const out = gitOut(root, ['diff', '--name-only', tree, captureTree(root)]);
  return out === null ? null : new Set(out.split('\n').filter(Boolean));
}

/** Merge the reviewers' findings with the decisions made so far and the current code. */
export function buildReview(jobs, root, { checkEdits = true } = {}) {
  const { id, tree, base } = jobs[0].review;
  const reviewers = jobs.map((job) => readReviewer(job, root));
  const decisions = readDecisions();
  const edited = checkEdits ? changedSince(root, tree) : null;
  const findings = reviewers.flatMap((r) =>
    r.findings.map((f) => ({
      ...f,
      by: r.by,
      // Same location only: whether both reviewers mean the same defect is for the reader.
      also_flagged_by: sameSpotIds(
        f,
        r,
        reviewers.filter((o) => o !== r)
      ),
      stale: edited === null ? null : edited.has(f.file),
      decision: decisions.get(`${id}#${f.id}`)?.decision || null,
    }))
  );
  findings.sort(
    (a, b) =>
      SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
      b.also_flagged_by.length - a.also_flagged_by.length
  );
  return {
    id,
    workspace: root,
    tree,
    base,
    author: jobs[0].review.author || jobs[0].caller_host || null,
    started_at: jobs[0].started_at,
    complete: reviewers.every((r) => r.status !== 'running'),
    reviewers: reviewers.map(({ findings: own, ...r }) => ({ ...r, count: own.length })),
    findings,
    undecided: findings.filter((f) => !f.decision).length,
  };
}

export function findReviewJobs(root, reviewId = null) {
  const jobs = (loadState(root).jobs || []).filter((j) => j.review?.id);
  const id = reviewId || jobs.at(-1)?.review.id;
  const matching = jobs.filter((j) => j.review.id === id);
  if (!matching.length) die(id ? `no review "${id}" in this workspace` : 'no reviews yet');
  return matching;
}

export function decideFindings(review, ids, decision) {
  const wanted = new Set(ids.map((id) => id.toUpperCase()));
  const chosen = review.findings.filter((f) => wanted.delete(f.id));
  if (wanted.size) die(`no such finding in ${review.id}: ${[...wanted].join(', ')}`);
  recordDecisions(
    chosen.map((f) => ({
      kind: 'finding',
      review_id: review.id,
      finding: f.id,
      workspace: review.workspace,
      by: f.by,
      author: review.author,
      severity: f.severity,
      file: f.file,
      line: f.line,
      title: f.title,
      decision,
    }))
  );
  return chosen;
}
