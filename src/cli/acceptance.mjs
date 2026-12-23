import { die } from '../runtime/jobs/contract.mjs';
import { listIgnoredOutputs } from '../runtime/jobs/ignored-outputs.mjs';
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
  const outputs = listIgnoredOutputs(isolation.path);
  if (outputs.length) {
    process.stderr.write(`Also wrote files git ignores: ${outputs.join(', ')}\n`);
  }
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
  decide(opts, 'accept', 'accepted', (job, root, { files, outputs, kept, outputsDir }) =>
    [
      `Applied ${files.length} file(s) from ${job.id} to ${root} (not staged or committed).`,
      outputs.length ? `Copied files git ignores: ${outputs.join(', ')}` : '',
      kept.length ? `Kept yours; the job's versions are in ${outputsDir}: ${kept.join(', ')}` : '',
    ]
      .filter(Boolean)
      .join('\n')
  );
}

export function cmdReject(opts) {
  decide(opts, 'reject', 'rejected', (job, _root, { files, patchFile, kept, outputsDir }) =>
    [
      `Dropped the changes of ${job.id}.`,
      files.length ? `Recover with: git apply ${patchFile}` : '',
      kept.length ? `Files git ignores are kept in ${outputsDir}` : '',
    ]
      .filter(Boolean)
      .join(' ')
  );
}
