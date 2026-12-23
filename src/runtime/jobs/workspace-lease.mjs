import { workspaceTrajectoryDir } from '../targets/config.mjs';
import { die } from './contract.mjs';
import { isProcessIdentityAlive, processIdentity } from './process-tree.mjs';
import { liveJobStatus, loadTrajectoryJobs, pidAlive, updateState } from './store.mjs';

/*
 * One job at a time owns an isolated directory. `isolation.state` says who:
 *
 *   active     the running job            pending   nobody; the user decides
 *   settling   whoever collects changes   resolving whoever applies or drops them
 *   removing   whoever deletes the directory after a decision
 *
 * The -ing states name their process, so another one can take over after a crash. Every change
 * of hands happens under the state lock. All other states no longer own a directory.
 */
const UNSETTLED = new Set(['active', 'settling', 'pending', 'resolving', 'removing']);

/** Whether a job's own directory may still hold work, or is about to be deleted. */
export function hasUnsettledIsolation(job) {
  return UNSETTLED.has(job.isolation?.state);
}

// A slow step is not an abandoned one: only the end of its process frees a claim.
const claimIsStale = ({ claim_pid: pid, claim_identity: identity }) =>
  !isProcessIdentityAlive(pid, identity);

let self = null;
const ownIdentity = () => (self ||= processIdentity(process.pid));

/** The worker or, when only the worker was killed, the agent it left behind. */
export function jobStillRuns(job) {
  if (liveJobStatus(job) === 'running') return true;
  const abandoned = job.isolation?.state === 'active' && !pidAlive(job.pid);
  return Boolean(abandoned && isProcessIdentityAlive(job.target_pid, job.target_identity));
}

/** Jobs an agent started from inside an isolated directory; they work in that directory. */
export function jobsRunningInside(directory) {
  const jobs = loadTrajectoryJobs(workspaceTrajectoryDir(directory));
  return jobs.filter((j) => liveJobStatus(j) === 'running');
}

export function assertNothingRunsInside(directory) {
  const ids = jobsRunningInside(directory).map((j) => j.id);
  if (ids.length) die(`jobs started in ${directory} are still running: ${ids.join(', ')}`);
}

export function assertDirectoryFree(jobs, isolation, selfId, expectedId = null) {
  for (const j of jobs) {
    if (j.id === selfId || j.isolation?.path !== isolation.path) continue;
    if (jobStillRuns(j)) {
      die(`job ${j.id} is still using this session's workspace; wait for it or cancel it`);
    }
    if (j.id !== expectedId && hasUnsettledIsolation(j)) {
      die(
        `job ${j.id} still has changes in ${isolation.path}; ` +
          `run \`cospan diff ${j.id}\`, then accept or reject them first`
      );
    }
  }
}

/**
 * Take a job's directory for one step. Returns the isolation as it was, or null when it is not in
 * one of the `from` states and nobody abandoned the same step.
 */
export function claimIsolation(jobId, root, { from, to, check = () => {} }) {
  const claim = { claim_pid: process.pid, claim_identity: ownIdentity() };
  return updateState((state) => {
    const job = state.jobs.find((j) => j.id === jobId);
    const current = job?.isolation;
    if (!current) return null;
    const abandoned = current.state === to && claimIsStale(current);
    if (!from.includes(current.state) && !abandoned) return null;
    check(state.jobs, job);
    job.isolation = { ...current, state: to, ...claim };
    return current;
  }, root);
}

/** End a step this process claimed. Does nothing when somebody else has taken over since. */
export function releaseClaim(jobId, root, step, fields, superseded = null) {
  updateState((state) => {
    const job = state.jobs.find((j) => j.id === jobId);
    if (job?.isolation?.state !== step || job.isolation.claim_pid !== process.pid) return;
    job.isolation = { ...job.isolation, ...fields };
    if (!['settling', 'resolving', 'removing'].includes(job.isolation.state)) {
      delete job.isolation.claim_pid;
      delete job.isolation.claim_identity;
    }
    const older = superseded && state.jobs.find((j) => j.id === superseded);
    if (older) older.isolation.state = 'superseded';
  }, root);
}
