import { cancelJobTree } from './tree.mjs';
import { jobsRunningInside } from './workspace-lease.mjs';

const POLL_MS = 500;
const CANCEL_GRACE_MS = 15_000;

/**
 * Wait for jobs an agent started in its own directory: they work there, so the job is not over
 * until they are. Past the deadline, or once the job is canceled, they are canceled too.
 */
export async function finishNestedJobs(directory, { deadline, signal }) {
  let cancelUntil = 0;
  for (;;) {
    const nested = jobsRunningInside(directory);
    if (!nested.length || (cancelUntil && Date.now() > cancelUntil)) return;
    if (!cancelUntil && (signal.aborted || Date.now() > deadline)) {
      cancelUntil = Date.now() + CANCEL_GRACE_MS;
      for (const job of nested) cancelJobTree(job.id, directory);
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}
