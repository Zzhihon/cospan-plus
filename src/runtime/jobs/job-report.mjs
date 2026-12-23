import { FOOTER_DELTA_HEADER, FOOTER_ISOLATED_HEADER, FOOTER_WARNING_HEADER } from './envelope.mjs';

// Snapshots are gone once the job ends, so cite the caller's own files instead.
export function mapSnapshotPaths(text, spec) {
  const { mode, path: isolatedPath } = spec.isolation || {};
  return mode === 'snapshot' ? text.replaceAll(isolatedPath, spec.root) : text;
}

const UNDONE = { snapshot: ' (discarded with its snapshot)', 'pending-view': ' (undone)' };

/** Add what happened to files to the agent's answer. */
export function appendWorkspaceDeltaReport(baseDeliverable, spec, delta, initialWarnings, settled) {
  let deliverable = baseDeliverable;
  let hasWarnings = initialWarnings;
  if (settled?.state === 'pending') {
    const shown = settled.files.slice(0, 50).map((f) => `- ${f}`);
    const hidden = settled.files.length - shown.length;
    if (hidden > 0) shown.push(`- ... (${hidden} more)`);
    shown.push(...(settled.outputs || []).slice(0, 20).map((o) => `- ${o} (ignored by git)`));
    deliverable +=
      `\n\n---\n${FOOTER_ISOLATED_HEADER} Not applied to your workspace yet:\n` +
      `${shown.join('\n')}\n` +
      `Review: cospan diff ${spec.id} | Apply: cospan accept ${spec.id} | ` +
      `Discard: cospan reject ${spec.id}\n` +
      (settled.nested?.length
        ? `Contains git repositories a patch cannot carry: ${settled.nested.join(', ')}\n`
        : '') +
      'Applying needs the user to agree first.';
    return { deliverable, hasWarnings };
  }
  if (spec.readonly && delta.length > 0) {
    hasWarnings = true;
    deliverable +=
      `\n\n---\n${FOOTER_WARNING_HEADER} Job ran with --readonly, ` +
      'but working-tree changes were detected during execution' +
      `${UNDONE[settled?.mode] || ''}:\n` +
      delta.map((d) => `- ${d}`).join('\n');
  } else if (!spec.readonly && !spec.raw && delta.length > 0) {
    deliverable +=
      `\n\n---\n${FOOTER_DELTA_HEADER}\n` +
      delta
        .slice(0, 50)
        .map((d) => `- ${d}`)
        .join('\n') +
      (delta.length > 50 ? `\n- ... (${delta.length - 50} more)` : '');
  }
  return { deliverable, hasWarnings };
}
