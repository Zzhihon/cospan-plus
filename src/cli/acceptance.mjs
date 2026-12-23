import { die } from '../runtime/jobs/contract.mjs';
import {
  isolatedPatch,
  isolatedStat,
  requirePendingIsolation,
  resolveIsolation,
} from '../runtime/jobs/isolation.mjs';
import { recordDecisions } from '../runtime/review/ledger.mjs';
import { resolveJob } from '../runtime/jobs/store.mjs';

function resolveTargetJob(opts, command) {
  const id = opts._[0] || opts.id;
  if (!id) die(`\`${command}\` requires a job id (see \`cospan status\`)`);
  return resolveJob(id);
}

export function cmdDiff(opts) {
  const { job, root } = resolveTargetJob(opts, 'diff');
  const isolation = requirePendingIsolation(job, root);
  process.stdout.write(opts.stat ? `${isolatedStat(isolation)}\n` : isolatedPatch(isolation));
}

function decide(opts, command, decision, describe) {
  const { job, root } = resolveTargetJob(opts, command);
  const result = resolveIsolation(job, root, decision);
  recordDecisions([
    {
      kind: 'change',
      job_id: job.id,
      workspace: root,
      by: `${job.target}/${job.model || 'default'}`,
      author: job.caller_host || null,
      files: result.files.length,
      decision,
    },
  ]);
  if (opts.json) {
    process.stdout.write(
      JSON.stringify({ job_id: job.id, decision, workspace: root, ...result }) + '\n'
    );
    return;
  }
  process.stdout.write(`${describe(job, root, result)}\n`);
}

export function cmdAccept(opts) {
  decide(
    opts,
    'accept',
    'accepted',
    (job, root, { files }) =>
      `Applied ${files.length} file(s) from ${job.id} to ${root} (not staged or committed).`
  );
}

export function cmdReject(opts) {
  decide(
    opts,
    'reject',
    'rejected',
    (job, _root, { patchFile }) =>
      `Dropped the changes of ${job.id}. Recover with: git apply ${patchFile}`
  );
}
