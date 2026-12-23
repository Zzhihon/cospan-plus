import fs from 'node:fs';
import path from 'node:path';
import {
  computePorcelainDelta,
  FOOTER_DELTA_HEADER,
  FOOTER_ISOLATED_HEADER,
  FOOTER_WARNING_HEADER,
  gitBranch,
  gitPorcelain,
  wrapPrompt,
} from './envelope.mjs';
import { getDriver } from '../drivers/index.mjs';
import { runStreaming } from './stream-worker.mjs';
import { buildSpawnCommand, isExecutableFile } from '../targets/registry.mjs';
import {
  classifyFallbackReason,
  pickFirstRunnableChannel,
  resolveTargetChannels,
  shortFailureSummary,
  shouldFallbackOnFailure,
  startupRetryDelayMs,
} from '../targets/fallback.mjs';
import { explainProxyRefusal } from '../targets/proxy-check.mjs';
import { guardWouldBlockLauncher, wrapWithWriteGuard } from '../targets/write-guard.mjs';
import {
  assertDelegationDepth,
  buildTargetEnv,
  loadEffectiveConfig,
  resolveEffectivePermissions,
  resolveJobModelAndEffort,
} from '../targets/config.mjs';
import { die, durationToMs } from './contract.mjs';
import {
  materializeIsolation,
  planIsolation,
  reserveJob,
  settleAbandonedIsolation,
  settleIsolation,
  writeGuardPlan,
} from './isolation.mjs';
import {
  finishJob,
  makeJobId,
  repoRoot,
  updateJob,
  updateState,
  workspaceStateDir,
} from './store.mjs';
import {
  buildJobArtifactPaths,
  resolveJobAttribution,
  runWorkerLifecycle,
  spawnDetachedWorkerProcess,
} from './worker-shared.mjs';

function buildInitialJobRecord(p) {
  return {
    id: p.id,
    target: p.driverId,
    ...p.baseMeta,
    status: 'running',
    pid: p.pid,
    worker_identity: null,
    started_at: new Date().toISOString(),
    conversation_id: p.conversationId,
    ...(p.continuedFrom ? { continued_from: p.continuedFrom } : {}),
    ...(p.restartedFrom ? { restarted_from: p.restartedFrom } : {}),
    ...p.paths,
  };
}

function resolveRequiredTargetChannels(driver, config) {
  const channels = resolveTargetChannels(driver.id, config);
  const firstChannel = pickFirstRunnableChannel(channels);
  if (!firstChannel) {
    const hint = driver.installHint || '';
    die(`target CLI "${driver.id}" is not installed or not found on PATH.\n${hint}`);
  }
  return { channels, firstChannel };
}

function planJobWorkspace(opts, { id, root, cwd, config }) {
  settleAbandonedIsolation(root);
  return planIsolation({
    id,
    root,
    cwd,
    readonly: Boolean(opts.readonly),
    config,
    disabled: Boolean(opts.disableIsolation),
    isFlow: Boolean(opts.flowMeta || process.env.COSPAN_FLOW_ID),
    prior: opts.conversationId ? opts.prior || {} : null,
    tree: opts.review?.tree || null,
  });
}

export function launchDetachedJob(opts) {
  const {
    target,
    prompt,
    readonly,
    permissions = null,
    explicitConfigPath = null,
    raw,
    model,
    effort,
    timeout,
    prior = null,
    conversationId = null,
    continuedFrom = null,
    restartedFrom = null,
    callerHost = null,
    callerSessionId = null,
    env = null,
    flowMeta = null,
    cwd = process.cwd(),
    review = null,
  } = opts;
  const driver = getDriver(target);
  const root = repoRoot(cwd);
  const { config } = loadEffectiveConfig({ workspaceRoot: root, explicitConfigPath });
  assertDelegationDepth(config);
  const { channels, firstChannel } = resolveRequiredTargetChannels(driver, config);
  const effectivePermissions = permissions || resolveEffectivePermissions(config, driver.id);
  const resolvedCfg = resolveJobModelAndEffort({ driver, model, effort, config, prior });
  const id = makeJobId(driver.id);
  const isolation = planJobWorkspace(opts, { id, root, cwd, config });
  const paths = buildJobArtifactPaths(path.join(workspaceStateDir(root), 'jobs'), id);

  const baseMeta = {
    readonly: Boolean(readonly),
    permissions: effectivePermissions,
    raw: Boolean(raw),
    model: resolvedCfg.model,
    effort: resolvedCfg.effort,
    model_inherit: resolvedCfg.model === null,
    effort_inherit: driver.id !== 'agy' && resolvedCfg.effort === null,
    timeout,
    cwd,
    isolation,
    ...(review ? { review } : {}),
    ...(firstChannel.name ? { channel: firstChannel.name } : {}),
    ...resolveJobAttribution(callerHost, callerSessionId, flowMeta),
  };
  const spec = {
    id,
    target: driver.id,
    binary: firstChannel.binary,
    channels,
    prompt,
    ...baseMeta,
    conversation_id: conversationId,
    continued_from: continuedFrom,
    restarted_from: restartedFrom,
    ...(env ? { env } : {}),
    root,
    ...(explicitConfigPath ? { config_path: path.resolve(explicitConfigPath) } : {}),
    created_at: new Date().toISOString(),
  };
  fs.writeFileSync(paths.spec_file, JSON.stringify(spec, null, 2) + '\n');

  const record = buildInitialJobRecord({
    id,
    driverId: driver.id,
    baseMeta,
    pid: process.pid, // this process owns the job until its worker exists
    conversationId,
    continuedFrom,
    restartedFrom,
    paths,
  });
  return startReservedJob(record, root);
}

function startReservedJob(record, root) {
  reserveJob(record, root);
  let child;
  try {
    child = spawnDetachedWorkerProcess(record.id, record.cwd, record.log_file);
  } catch (error) {
    updateState((state) => {
      state.jobs = state.jobs.filter((j) => j.id !== record.id);
    }, root);
    throw error;
  }
  updateJob(record.id, { pid: child.pid }, root);
  return { ...record, pid: child.pid };
}

// Snapshots are gone once the job ends, so cite the caller's own files instead.
function mapSnapshotPaths(text, spec) {
  const { mode, path: isolatedPath } = spec.isolation || {};
  return mode === 'snapshot' ? text.replaceAll(isolatedPath, spec.root) : text;
}

function appendWorkspaceDeltaReport(baseDeliverable, spec, delta, initialWarnings, settled) {
  let deliverable = baseDeliverable;
  let hasWarnings = initialWarnings;
  if (settled?.state === 'pending') {
    const shown = settled.files.slice(0, 50).map((f) => `- ${f}`);
    const hidden = settled.files.length - shown.length;
    deliverable +=
      `\n\n---\n${FOOTER_ISOLATED_HEADER} Not applied to your workspace yet:\n` +
      `${shown.join('\n')}${hidden > 0 ? `\n- ... (${hidden} more)` : ''}\n` +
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
      `${settled?.mode === 'snapshot' ? ' (discarded with its snapshot)' : ''}` +
      `${settled?.restored ? ' (undone)' : ''}:\n` +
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

function logCompletion({ spec, driver, started, runResult, channelMeta }) {
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  const effortTag = spec.effort ? ` effort=${spec.effort}` : '';
  const permTag = spec.permissions || 'unrestricted';
  const sessionTag = runResult.payload?.conversation_id || 'none';
  const channelTag = channelMeta?.channel ? ` channel=${channelMeta.channel}` : '';
  const fbTag = channelMeta?.fallback_used ? ` (fallback from ${channelMeta.fallback_from})` : '';
  const modelVal = spec.model || 'default';
  process.stderr.write(
    `[cospan] target=${driver.id}${channelTag}${fbTag} model=${modelVal}${effortTag} ` +
      `permissions=${permTag} duration=${elapsed}s session=${sessionTag}\n`
  );
}

/** A workspace that cannot be settled keeps its files; the agent's answer must survive too. */
function trySettle(jobId, root) {
  try {
    return { settled: settleIsolation(jobId, root), problem: null };
  } catch (error) {
    const problem =
      `Could not collect the isolated changes (${error.message}). They are kept; ` +
      `fix the cause, then run \`cospan diff ${jobId}\`.`;
    return { settled: null, problem };
  }
}

function finalizeCompletedWorkerJob({
  jobId,
  spec,
  driver,
  started,
  beforePorcelain,
  runResult,
  channelMeta,
  root,
}) {
  const delta = computePorcelainDelta(beforePorcelain, gitPorcelain(execCwd(spec)));
  const reply = mapSnapshotPaths((runResult.payload?.response || '').trimEnd(), spec);
  const { settled, problem } = trySettle(jobId, root);
  const { deliverable, hasWarnings } = appendWorkspaceDeltaReport(
    problem ? `${reply}\n\n---\n${FOOTER_WARNING_HEADER} ${problem}` : reply,
    spec,
    delta,
    Boolean(problem || runResult.observationWarnings?.length),
    settled
  );
  logCompletion({ spec, driver, started, runResult, channelMeta });

  const job = finishJob(
    jobId,
    deliverable + '\n',
    {
      status: 'done',
      warnings: hasWarnings,
      native: runResult.native,
      ...(channelMeta || {}),
      ...(runResult.payload?.usage ? { usage: runResult.payload.usage } : {}),
    },
    root
  );
  if (job.status === 'done' && !job.warnings && job.progress_file) {
    try {
      fs.unlinkSync(job.progress_file);
    } catch {}
  }
}

function rememberWorkerSession(jobId, driverId, convId, root) {
  updateState((state) => {
    const j = state.jobs.find((x) => x.id === jobId);
    if (j) j.conversation_id = convId;
    state.sessions[jobId] = {
      target: driverId,
      conversation_id: convId,
      updated_at: new Date().toISOString(),
    };
  }, root);
}

function buildWorkerTargetEnv(spec, config, channelEnv = null) {
  const flowEnv = spec.flow_id
    ? { COSPAN_FLOW_ID: spec.flow_id, COSPAN_PARENT_JOB_ID: spec.id }
    : null;
  return buildTargetEnv(config, spec.target, channelEnv, flowEnv, spec.env);
}

function execCwd(spec) {
  return spec.isolation?.exec_cwd || spec.cwd;
}

/** Run one channel, retrying short-lived connection failures that happen before any work. */
async function runChannelWithRetries({ ch, spec, signal, job, root, beforePorcelain, run }) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      const workspaceMutated =
        computePorcelainDelta(beforePorcelain, gitPorcelain(execCwd(spec))).length > 0;
      const delay = startupRetryDelayMs({
        error,
        attempt,
        workspaceMutated,
        hadToolActivity: Boolean(error.hadToolActivity),
        aborted: signal.aborted,
      });
      if (delay === null) throw Object.assign(error, { workspaceMutated });
      process.stderr.write(
        `[cospan] channel=${channelLabel(ch)} failed to start (${shortFailureSummary(error)}); ` +
          `retry ${attempt + 1} in ${delay}ms\n`
      );
      updateJob(job.id, { startup_retries: attempt + 1 }, root);
      await new Promise((r) => setTimeout(r, delay));
      if (signal.aborted) throw error;
    }
  }
}

function channelLabel(ch) {
  return ch.name || path.basename(ch.binary);
}

function specChannels(spec) {
  if (Array.isArray(spec.channels) && spec.channels.length > 0) return spec.channels;
  return [{ name: spec.channel || null, binary: spec.binary, argsPrefix: [] }];
}

function buildChannelMeta(ch, fallbackFrom, fallbackReason) {
  return {
    ...(ch.name ? { channel: ch.name } : {}),
    ...(fallbackFrom
      ? { fallback_used: true, fallback_from: fallbackFrom, fallback_reason: fallbackReason }
      : {}),
  };
}

function guardChannel({ guard, ch, env, directCmd, jobId, root }) {
  if (!guard) return directCmd;
  const off =
    guard.unavailable ||
    (guardWouldBlockLauncher(guard, ch.binary, env)
      ? 'the CLI keeps its state in this workspace'
      : '');
  updateJob(jobId, { write_guard: off ? `off (${off})` : 'on' }, root);
  return off ? directCmd : wrapWithWriteGuard(directCmd, guard);
}

async function runChannelsWithFallback({
  channels,
  driver,
  inv,
  spec,
  job,
  beforePorcelain,
  signal,
  root,
  rememberSession,
  config,
  guard,
}) {
  let fallbackFrom = null;
  let fallbackReason = null;

  for (let i = 0; i < channels.length; i += 1) {
    const ch = channels[i];
    const hasNext = i < channels.length - 1;
    const chLabel = channelLabel(ch);
    if (!ch.explicitEnv && !isExecutableFile(ch.binary)) {
      if (!hasNext) {
        throw Object.assign(new Error(`target binary not found or not executable: ${ch.binary}`), {
          reason: 'launch_error',
        });
      }
      fallbackFrom ||= chLabel;
      fallbackReason = `launch_error: binary not found (${ch.binary})`;
      const nextLabel = channelLabel(channels[i + 1]);
      process.stderr.write(
        `[cospan] channel=${chLabel} unavailable (${ch.binary}); falling back to ${nextLabel}\n`
      );
      continue;
    }

    const channelMeta = buildChannelMeta(ch, fallbackFrom, fallbackReason);
    if (Object.keys(channelMeta).length > 0) updateJob(job.id, channelMeta, root);

    const directCmd = buildSpawnCommand(ch.binary, [...(ch.argsPrefix || []), ...inv.args]);
    const env = buildWorkerTargetEnv(spec, config, ch.env || null);
    const spawnCmd = guardChannel({ guard, ch, env, directCmd, jobId: job.id, root });
    const run = () =>
      runStreaming({
        driver,
        binary: spawnCmd.cmd,
        args: spawnCmd.args,
        windowsVerbatimArguments: Boolean(spawnCmd.windowsVerbatimArguments),
        stdinText: inv.stdinText,
        cwd: inv.cwd || execCwd(spec),
        env,
        job,
        budget: durationToMs(spec.timeout),
        signal,
        update: (fields) => updateJob(job.id, fields, root),
        conversation: rememberSession,
      });
    try {
      const retry = { ch, spec, signal, job, root, beforePorcelain, run };
      return { runResult: await runChannelWithRetries(retry), channelMeta };
    } catch (error) {
      const decision = shouldFallbackOnFailure({
        error,
        workspaceMutated: Boolean(error.workspaceMutated),
        hadToolActivity: Boolean(error.hadToolActivity),
        aborted: signal.aborted,
        hasNextChannel: hasNext,
      });
      if (!decision.fallback) throw error;
      fallbackFrom ||= chLabel;
      fallbackReason = `${decision.category}: ${shortFailureSummary(error)}`;
      const nextLabel = channelLabel(channels[i + 1]);
      process.stderr.write(
        `[cospan] channel=${chLabel} failed (${fallbackReason}); falling back to ${nextLabel}\n`
      );
    }
  }
  throw Object.assign(new Error(`no runnable channel available for target "${driver.id}"`), {
    reason: 'launch_error',
  });
}

export async function cmdWorker(jobId) {
  const started = Date.now();
  await runWorkerLifecycle(jobId, {
    async run({ job, spec, root, signal }) {
      const driver = getDriver(spec.target);
      const { config } = loadEffectiveConfig({
        workspaceRoot: root,
        explicitConfigPath: spec.config_path || null,
      });
      materializeIsolation(root, spec.isolation);
      const guard = writeGuardPlan({ root, ...spec });
      const cwd = execCwd(spec);
      const beforePorcelain = gitPorcelain(cwd);
      const wrappedPrompt = wrapPrompt({
        prompt: spec.prompt,
        cwd,
        branch: gitBranch(cwd),
        isolation: spec.isolation,
        originRoot: root,
        readonly: spec.readonly,
        preExistingPorcelain: beforePorcelain,
        isContinuation: Boolean(spec.conversation_id),
        raw: spec.raw,
      });
      const inv = driver.buildInvocation({
        kind: 'send',
        prompt: wrappedPrompt,
        model: spec.model,
        effort: spec.effort,
        timeout: spec.timeout,
        workspace: spec.isolation?.path || spec.root,
        readonly: spec.readonly,
        permissions: spec.permissions || 'unrestricted',
        conversationId: spec.conversation_id,
      });
      const rememberSession = (convId) => rememberWorkerSession(jobId, driver.id, convId, root);
      const { runResult, channelMeta } = await runChannelsWithFallback({
        channels: specChannels(spec),
        driver,
        inv,
        spec,
        job,
        beforePorcelain,
        signal,
        root,
        rememberSession,
        config,
        guard,
      });
      if (runResult.payload?.conversation_id) rememberSession(runResult.payload.conversation_id);
      if (signal.aborted) {
        throw Object.assign(new Error('Execution canceled.'), {
          reason: 'canceled',
          native: runResult.native,
        });
      }
      finalizeCompletedWorkerJob({
        jobId,
        spec,
        driver,
        started,
        beforePorcelain,
        runResult,
        channelMeta,
        root,
      });
    },
    // Before the failure is recorded, so nobody sees a finished job with an unsettled workspace.
    onError: async ({ error, spec, root }) => {
      if (classifyFallbackReason(error) === 'network_or_proxy_error') {
        const { config } = loadEffectiveConfig({ workspaceRoot: root });
        const cause = await explainProxyRefusal(spec.target, buildWorkerTargetEnv(spec, config));
        if (cause) error.message += `\n${cause}`;
      }
      const { settled, problem } = trySettle(jobId, root);
      if (problem) error.message += `\n${problem}`;
      if (settled?.state === 'pending') {
        error.message += `\nPartial changes are kept: cospan diff ${jobId}`;
      }
    },
  });
}
