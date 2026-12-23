import { buildInbox } from '../hosts/inbox.mjs';
import { die } from '../runtime/jobs/contract.mjs';
import { liveJobStatus, repoRoot, resolveJob, updateJob } from '../runtime/jobs/store.mjs';
import { findReviewJobs } from '../runtime/review/review.mjs';

function section(title, items, format) {
  return items.length ? [`${title} (${items.length})`, ...items.map((i) => `  ${format(i)}`)] : [];
}

export function cmdInbox(opts) {
  const inbox = buildInbox();
  if (opts.json) {
    process.stdout.write(`${JSON.stringify(inbox)}\n`);
    return;
  }
  const lines = [
    ...section(
      'Changes to accept or reject',
      inbox.changes,
      (j) => `${j.id} ${j.files.length + j.outputs.length} file(s) in ${j.cwd}: ${j.title}`
    ),
    ...section(
      'Review findings to decide',
      inbox.reviews,
      (r) => `${r.id} ${r.undecided} finding(s) in ${r.workspace}`
    ),
    ...section('Failed', inbox.failures, (j) => `${j.id} ${j.message}`),
    ...section('Running', inbox.running, (j) => `${j.id} ${j.title}`),
    ...section(
      'Unavailable targets',
      inbox.targets.filter((t) => t.state !== 'ok'),
      (t) => `${t.target}: ${t.message}`
    ),
  ];
  process.stdout.write(`${lines.length ? lines.join('\n') : 'Nothing waits for you.'}\n`);
}

export function cmdDismiss(opts) {
  const id = opts._[0] || opts.id;
  if (!id) die('`dismiss` requires a job or review id');
  const root = repoRoot();
  if (id.startsWith('review-')) {
    for (const job of findReviewJobs(root, id)) updateJob(job.id, { dismissed: true }, root);
  } else {
    const found = resolveJob(id, root);
    if (liveJobStatus(found.job) === 'running') die(`job ${id} is still running`);
    updateJob(id, { dismissed: true }, found.root);
  }
  process.stdout.write(`Dismissed ${id}.\n`);
}
