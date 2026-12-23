import { die } from '../runtime/jobs/contract.mjs';
import { repoRoot } from '../runtime/jobs/store.mjs';
import { reviewerStats } from '../runtime/review/ledger.mjs';
import {
  buildReview,
  decideFindings,
  findReviewJobs,
  startReview,
} from '../runtime/review/review.mjs';
import { validateSendTimeout } from './args.mjs';

const POLL_MS = 500;

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

function formatFinding(f) {
  const place = f.file ? `${f.file}${f.line ? `:${f.line}` : ''}` : '(no location)';
  const marks = [
    f.also_flagged_by.length ? `same place as ${f.also_flagged_by.join(', ')}` : 'one reviewer',
    f.stale ? 'file changed since the review' : null,
    f.decision,
  ].filter(Boolean);
  const body = [f.detail, f.fix ? `Fix: ${f.fix}` : ''].filter(Boolean).join('\n   ');
  return `${f.id} [${f.severity}] ${place} — ${f.title} (${marks.join('; ')})\n   ${body}`;
}

function formatReview(review) {
  const who = review.reviewers.map(
    (r) => `  ${r.reviewer} ${r.by}: ${r.status}, ${r.count} finding(s). ${r.summary}`
  );
  const lines = [
    `Review ${review.id} of code snapshot ${review.tree.slice(0, 12)}`,
    ...who,
    '',
    ...(review.findings.length ? review.findings.map(formatFinding) : ['No findings.']),
  ];
  if (review.undecided) {
    lines.push(
      '',
      `${review.undecided} undecided. After the user decides: ` +
        `cospan review accept ${review.id} <finding...> | cospan review reject ...`
    );
  }
  return `${lines.join('\n')}\n`;
}

function show(root, id, json) {
  const review = buildReview(findReviewJobs(root, id), root);
  if (json) printJson(review);
  else process.stdout.write(formatReview(review));
  if (!review.complete) process.exitCode = 2;
  else if (review.reviewers.every((r) => r.status !== 'done')) process.exitCode = 3;
}

function decide(root, decision, opts) {
  const [, reviewId, ...ids] = opts._;
  if (!reviewId || !ids.length) die(`usage: cospan review ${opts._[0]} <review-id> <finding...>`);
  const review = buildReview(findReviewJobs(root, reviewId), root);
  if (!review.complete) die(`review ${review.id} is still running`);
  const chosen = decideFindings(review, ids, decision);
  if (opts.json) printJson({ review_id: review.id, decision, findings: chosen.map((f) => f.id) });
  else process.stdout.write(`${chosen.map((f) => f.id).join(', ')}: ${decision}\n`);
}

function stats(root, opts) {
  const rows = reviewerStats({ workspace: opts.global ? null : root });
  if (opts.json) {
    printJson(rows);
    return;
  }
  if (!rows.length) {
    process.stdout.write('No decisions recorded yet.\n');
    return;
  }
  for (const r of rows) {
    const rate = `${Math.round(r.rate * 100)}% accepted (${r.accepted}/${r.total})`;
    const note = r.enough ? '' : ' — too few to rely on';
    process.stdout.write(`${r.by} reviewing ${r.author || 'unknown'}: ${rate}${note}\n`);
  }
}

async function start(root, opts) {
  const review = startReview({
    root,
    cwd: process.cwd(),
    by: opts.by,
    base: opts.base,
    focus: opts.prompt,
    author: opts.author,
    effort: opts.effort,
    timeout: validateSendTimeout(opts.timeout),
  });
  const jobIds = review.jobs.map((j) => j.id);
  if (!opts.wait) {
    if (opts.json) printJson({ review_id: review.id, tree: review.tree, job_ids: jobIds });
    else {
      process.stdout.write(
        `Review ${review.id} started: ${jobIds.join(', ')}\n` +
          `Collect with: cospan wait ${jobIds.join(' ')} && cospan review show ${review.id}\n`
      );
    }
    return;
  }
  process.stderr.write(`[cospan] review ${review.id} started (${jobIds.join(', ')})\n`);
  while (!buildReview(findReviewJobs(root, review.id), root).complete) {
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  show(root, review.id, opts.json);
}

export async function cmdReview(opts) {
  const root = repoRoot();
  const action = opts._[0];
  if (!action) return start(root, opts);
  if (action === 'show') return show(root, opts._[1] || null, opts.json);
  if (action === 'accept') return decide(root, 'accepted', opts);
  if (action === 'reject') return decide(root, 'rejected', opts);
  if (action === 'stats') return stats(root, opts);
  return die(`unknown review action "${action}" (show, accept, reject, stats)`);
}
