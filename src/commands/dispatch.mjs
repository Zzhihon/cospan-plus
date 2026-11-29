import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { getDriver } from '../drivers/index.mjs';
import {
  pickFirstRunnableChannel,
  resolveTargetChannels,
  shortFailureSummary,
  shouldFallbackOnFailure,
} from '../fallback.mjs';
import {
  buildSpawnCommand,
  isExecutableFile,
  loadEffectiveConfig,
  resolveEffectivePermissions,
} from '../targets.mjs';
import {
  DEFAULT_ASK_TIMEOUT,
  die,
  durationToMs,
  pickExplicitPermission,
  readTaskPrompt,
  validatePermissionsFlags,
  validateSendTimeout,
} from '../cli-args.mjs';
import { liveJobStatus, loadState, repoRoot, resolveJob } from '../job-store.mjs';
import { launchDetachedJob } from '../job-worker.mjs';
import { consumeCachedUpdateNotice, triggerBackgroundUpdateCheck } from '../update-check.mjs';

function maybeEmitUpdateNotice(config) {
  triggerBackgroundUpdateCheck({ config });
  const notice = consumeCachedUpdateNotice({ config });
  if (notice) process.stderr.write(`${notice}\n`);
}

export function cmdSend(opts) {
  if (!opts.to) die('`send` requires `--to <agy|codex|claude|dsh>`');
  validatePermissionsFlags(opts);
  const prompt = readTaskPrompt(opts);
  const timeout = validateSendTimeout(opts.timeout);
  const root = repoRoot(process.cwd());
  const { config } = loadEffectiveConfig({ workspaceRoot: root, explicitConfigPath: opts.config });
  const permissions = resolveEffectivePermissions(config, String(opts.to).toLowerCase(), {
    restricted: Boolean(opts.restricted),
    unrestricted: Boolean(opts.unrestricted),
  });
  maybeEmitUpdateNotice(config);
  const record = launchDetachedJob({
    target: opts.to,
    prompt,
    readonly: Boolean(opts.readonly),
    permissions,
    explicitConfigPath: opts.config,
    raw: Boolean(opts.raw),
    model: opts.model,
    effort: opts.effort,
    timeout,
    cwd: process.cwd(),
  });

  if (opts.json) {
    process.stdout.write(
      JSON.stringify({
        job_id: record.id,
        target: record.target,
        status: record.status,
        readonly: record.readonly,
        permissions: record.permissions,
        model: record.model,
        effort: record.effort,
        ...(record.channel ? { channel: record.channel } : {}),
        timeout: record.timeout,
        started_at: record.started_at,
      }) + '\n'
    );
    return;
  }

  const access = record.readonly ? 'readonly' : 'writable';
  const channelNote = record.channel ? `, channel=${record.channel}` : '';
  process.stdout.write(
    `Job ${record.id} started (target=${record.target}${channelNote}, access=${access}, ` +
      `permissions=${record.permissions}, model=${record.model || 'default'}` +
      (record.effort ? `, effort=${record.effort}` : '') +
      `).\nCollect with: cospan wait ${record.id}\n`
  );
}

function executeForegroundAsk(driver, channel, inv, workspace, timeout, timeoutMs) {
  const fullArgs = [...(channel.argsPrefix || []), ...inv.args];
  const spawnCmd = buildSpawnCommand(channel.binary, fullArgs);
  const env = channel.env ? { ...process.env, ...channel.env } : process.env;
  const r = spawnSync(spawnCmd.cmd, spawnCmd.args, {
    cwd: inv.cwd || workspace,
    env,
    input: inv.stdinText !== null ? inv.stdinText : undefined,
    encoding: 'utf8',
    timeout: timeoutMs + 15000,
    maxBuffer: 32 * 1024 * 1024,
    windowsHide: true,
    windowsVerbatimArguments: Boolean(spawnCmd.windowsVerbatimArguments),
  });
  if (r.error) {
    if (r.error.code === 'ETIMEDOUT') {
      throw Object.assign(new Error(`ask timed out after ${timeout}`), {
        reason: 'response_timeout',
      });
    }
    throw Object.assign(new Error(`failed to launch ${driver.id}: ${r.error.message}`), {
      reason: 'launch_error',
    });
  }
  try {
    return driver.parseForegroundOutput({
      stdout: r.stdout || '',
      stderr: r.stderr || '',
      exitCode: r.status ?? 1,
    });
  } catch (err) {
    const diag = `${r.stdout || ''}\n${r.stderr || ''}`.trim();
    throw Object.assign(err, { reason: err.reason || 'target_error', diagnosticText: diag });
  }
}

function runAskAcrossChannels({ driver, channels, inv, workspace, timeout, timeoutMs }) {
  let fallbackFrom = null;
  for (let i = 0; i < channels.length; i += 1) {
    const ch = channels[i];
    const hasNext = i < channels.length - 1;
    const chLabel = ch.name || path.basename(ch.binary);
    if (!isExecutableFile(ch.binary)) {
      if (!hasNext) die(`target binary not found or not executable: ${ch.binary}`);
      const nextLabel = channels[i + 1].name || path.basename(channels[i + 1].binary);
      fallbackFrom ||= chLabel;
      process.stderr.write(
        `[cospan] ask channel=${chLabel} unavailable; falling back to channel=${nextLabel}\n`
      );
      continue;
    }
    try {
      const parsed = executeForegroundAsk(driver, ch, inv, workspace, timeout, timeoutMs);
      return { parsed, channel: ch.name || null, fallbackFrom };
    } catch (err) {
      const decision = shouldFallbackOnFailure({
        error: err,
        hadToolActivity: false,
        hasNextChannel: hasNext,
      });
      if (!decision.fallback) die(err.message);
      const nextLabel = channels[i + 1].name || path.basename(channels[i + 1].binary);
      fallbackFrom ||= chLabel;
      process.stderr.write(
        `[cospan] ask channel=${chLabel} failed (${decision.category}: ` +
          `${shortFailureSummary(err)}); falling back to channel=${nextLabel}\n`
      );
    }
  }
  die(`no runnable channel available for target "${driver.id}"`);
}

export function cmdAsk(opts) {
  if (!opts.to) die('`ask` requires `--to <agy|codex|claude|dsh>`');
  validatePermissionsFlags(opts);
  const driver = getDriver(opts.to);
  const workspace = repoRoot(process.cwd());
  const { config } = loadEffectiveConfig({
    workspaceRoot: workspace,
    explicitConfigPath: opts.config,
  });
  const channels = resolveTargetChannels(driver.id, config);
  if (!pickFirstRunnableChannel(channels)) {
    const hint = driver.installHint || '';
    die(`target CLI "${driver.id}" is not installed or not found on PATH.\n${hint}`);
  }
  const prompt = readTaskPrompt(opts);
  const timeout = opts.timeout || DEFAULT_ASK_TIMEOUT;
  const timeoutMs = durationToMs(timeout);
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) die(`invalid --timeout "${timeout}"`);

  const permissions = resolveEffectivePermissions(config, driver.id, {
    restricted: Boolean(opts.restricted),
    unrestricted: Boolean(opts.unrestricted),
  });
  const resolvedCfg = driver.resolveConfig({
    kind: 'ask',
    model: opts.model,
    effort: opts.effort,
    config,
  });
  const inv = driver.buildInvocation({
    kind: 'ask',
    prompt,
    model: resolvedCfg.model,
    effort: resolvedCfg.effort,
    timeout,
    workspace,
    readonly: true,
    permissions,
  });

  const t0 = Date.now();
  const { parsed, channel, fallbackFrom } = runAskAcrossChannels({
    driver,
    channels,
    inv,
    workspace,
    timeout,
    timeoutMs,
  });
  const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
  maybeEmitUpdateNotice(config);
  const channelTag = channel ? ` channel=${channel}` : '';
  const fbTag = fallbackFrom ? ` (fallback from ${fallbackFrom})` : '';
  const modelVal = resolvedCfg.model || 'default';
  process.stderr.write(
    `[cospan] ask target=${driver.id}${channelTag}${fbTag} model=${modelVal}` +
      (resolvedCfg.effort ? ` effort=${resolvedCfg.effort}` : '') +
      ` permissions=${permissions} duration=${elapsed}s\n`
  );
  process.stdout.write((parsed.response || '').trimEnd() + '\n');
}

function resolveContinuationSourceJob(opts, root) {
  if (!opts.last) {
    const prevId = opts.id || opts._[0];
    if (!prevId) die('`continue` requires `--id <job-id>` or `--last`');
    return resolveJob(prevId, root);
  }
  const targetFilter = opts.to ? String(opts.to).toLowerCase() : null;
  const jobs = loadState(root).jobs || [];
  const prev = [...jobs]
    .reverse()
    .find(
      (j) =>
        liveJobStatus(j) !== 'running' &&
        j.conversation_id &&
        (!targetFilter || j.target === targetFilter)
    );
  if (!prev) {
    die(
      opts.to
        ? `no previous resumable "${opts.to}" job found in this workspace`
        : 'no previous resumable cospan job found in this workspace'
    );
  }
  return { job: prev, root };
}

function resolveExistingJobCwd(job, fallbackRoot, explicitCwd = null) {
  const targetCwd = explicitCwd || job.cwd || fallbackRoot || process.cwd();
  if (!fs.existsSync(targetCwd)) {
    die(`recorded working directory "${targetCwd}" for job ${job.id} no longer exists`);
  }
  return targetCwd;
}

export function cmdContinue(opts) {
  validatePermissionsFlags(opts);
  const root = repoRoot();
  const { job: prev, root: jobRoot } = resolveContinuationSourceJob(opts, root);
  if (liveJobStatus(prev) === 'running') {
    die(`job ${prev.id} is still running — wait for it or cancel it before continuing`);
  }
  if (!prev.conversation_id) {
    die(
      `job ${prev.id} has no recorded session/conversation ID to continue ` +
        `(use \`restart ${prev.id}\` instead)`
    );
  }
  const targetCwd = resolveExistingJobCwd(prev, jobRoot);
  const prompt = readTaskPrompt(opts);
  const timeout = validateSendTimeout(opts.timeout || prev.timeout);
  const { config } = loadEffectiveConfig({
    workspaceRoot: jobRoot,
    explicitConfigPath: opts.config,
  });
  maybeEmitUpdateNotice(config);
  const record = launchDetachedJob({
    target: prev.target,
    prompt,
    readonly: opts.readonly !== undefined ? Boolean(opts.readonly) : Boolean(prev.readonly),
    permissions: pickExplicitPermission(opts, prev.permissions || null),
    explicitConfigPath: opts.config,
    raw: opts.raw !== undefined ? Boolean(opts.raw) : Boolean(prev.raw),
    model: opts.model,
    effort: opts.effort,
    prior: prev,
    timeout,
    conversationId: prev.conversation_id,
    continuedFrom: prev.id,
    cwd: targetCwd,
  });

  if (opts.json) {
    process.stdout.write(
      JSON.stringify({
        job_id: record.id,
        continued_from: prev.id,
        conversation_id: record.conversation_id,
        target: record.target,
        status: record.status,
        readonly: record.readonly,
        permissions: record.permissions,
        model: record.model,
        effort: record.effort,
      }) + '\n'
    );
    return;
  }

  process.stdout.write(
    `Job ${record.id} started (continuing ${prev.id} on ${record.target}, ` +
      `session=${record.conversation_id}).\nCollect with: cospan wait ${record.id}\n`
  );
}

export function cmdRestart(opts) {
  validatePermissionsFlags(opts);
  const prevId = opts._[0] || opts.id;
  if (!prevId) die('`restart` requires `<job-id>`');
  const root = repoRoot();
  const { job: prev, root: jobRoot } = resolveJob(prevId, root);
  if (liveJobStatus(prev) === 'running') {
    die(`job ${prev.id} is still running — cancel it before restarting`);
  }
  if (!prev.spec_file || !fs.existsSync(prev.spec_file)) {
    die(`job ${prev.id} has no stored spec_file to restart`);
  }
  const spec = JSON.parse(fs.readFileSync(prev.spec_file, 'utf8'));
  const targetCwd = resolveExistingJobCwd(prev, jobRoot, spec.cwd);
  const timeout = validateSendTimeout(opts.timeout || spec.timeout);
  const record = launchDetachedJob({
    target: spec.target,
    prompt: spec.prompt,
    readonly: spec.readonly,
    permissions: pickExplicitPermission(opts, spec.permissions || null),
    explicitConfigPath: opts.config,
    raw: spec.raw,
    model: opts.model,
    effort: opts.effort,
    prior: spec,
    timeout,
    restartedFrom: prev.id,
    cwd: targetCwd,
  });
  process.stdout.write(
    `Restarted ${prev.id} as new job ${record.id} (${record.target}).\n` +
      `Collect with: cospan wait ${record.id}\n`
  );
}
