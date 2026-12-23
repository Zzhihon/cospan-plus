import os from 'node:os';
import path from 'node:path';
import { isExecutableFile, resolveTargetBinary, targetEnvVar } from './registry.mjs';

const FALLBACK_NETWORK_RE =
  /\b(econnrefused|econnreset|etimedout|enotfound|enetunreach|ehostunreach|eai_again|epipe|502|503|504)\b|proxy|tunnel|fetch failed|socket hang up|service unavailable|bad gateway|gateway time-?out|unexpected eof|tls|ssl|cert|network error|connection (?:refused|reset|closed|failed)|专用链路|专用代理|出口与预期不一致|无法经专用链路/i;

const FALLBACK_AUTH_QUOTA_RE =
  /\b(401|403|429)\b|unauthoriz|forbidden|authentication|not logged in|login required|oauth|token expired|invalid.?api.?key|quota|usage limit|payment is past due|rate.?limit|overloaded|exhausted|capacity|resource_exhausted|credit balance|account.*(suspend|ban|disabl|restrict)/i;

// Failures that usually clear within seconds (e.g. a local proxy refusing one CONNECT).
const TRANSIENT_STARTUP_RE =
  /\b(502|503|504|econnreset|etimedout|eai_again)\b|service unavailable|bad gateway|gateway time-?out|unexpected eof|tls handshake timeout|socket hang up/i;
const STARTUP_RETRY_DELAYS_MS = [2000, 6000];

function expandHomePath(rawPath) {
  const s = String(rawPath || '').trim();
  if (!s) return '';
  if (s === '~') return os.homedir();
  if (s.startsWith('~/') || s.startsWith('~\\')) {
    return path.join(os.homedir(), s.slice(2));
  }
  return s;
}

export function normalizeChannelEntry(entry, index = 0) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const configured = expandHomePath(entry.binary);
  if (!configured) return null;
  // Jobs run in another directory, so a relative launcher path is settled here.
  const binary = /[\\/]/u.test(configured) ? path.resolve(configured) : configured;
  const rawName = typeof entry.name === 'string' ? entry.name.trim() : '';
  const name = rawName || path.basename(binary) || `channel-${index + 1}`;
  const argsPrefix = Array.isArray(entry.argsPrefix) ? entry.argsPrefix.map((a) => String(a)) : [];
  const env =
    entry.env && typeof entry.env === 'object' && !Array.isArray(entry.env)
      ? Object.fromEntries(
          Object.entries(entry.env)
            .filter(([k, v]) => k && v !== undefined)
            .map(([k, v]) => [k, v === null ? null : String(v)])
        )
      : null;
  return { name, binary, argsPrefix, ...(env ? { env } : {}) };
}

export function normalizeTargetChannelsList(rawList) {
  if (!Array.isArray(rawList)) return [];
  const out = [];
  for (let i = 0; i < rawList.length; i += 1) {
    const normalized = normalizeChannelEntry(rawList[i], i);
    if (normalized) out.push(normalized);
  }
  return out;
}

/**
 * Resolve ordered execution channels for a target harness.
 * Explicit `<TARGET>_BIN` env overrides always win as a single channel so tests
 * and one-off CLI overrides remain deterministic.
 */
export function resolveTargetChannels(targetId, config = null) {
  const envVar = targetEnvVar(targetId);
  const fromEnv = envVar ? process.env[envVar] : null;
  if (fromEnv) {
    return [{ name: null, binary: fromEnv, argsPrefix: [], explicitEnv: true }];
  }
  const configured = normalizeTargetChannelsList(config?.channels?.[targetId]);
  if (configured.length > 0) {
    return configured;
  }
  const single = resolveTargetBinary(targetId);
  return single ? [{ name: null, binary: single, argsPrefix: [] }] : [];
}

export function pickFirstRunnableChannel(channels) {
  for (const ch of channels || []) {
    if (ch?.binary && (ch.explicitEnv || isExecutableFile(ch.binary))) return ch;
  }
  return null;
}

const NON_RETRYABLE_REASONS = new Set(['canceled', 'hard_timeout', 'response_timeout']);

function failureText(error) {
  return [
    error.message || '',
    error.diagnosticText || '',
    error.native?.stream_error || '',
    ...(Array.isArray(error.native?.errors)
      ? error.native.errors.map((e) => (typeof e === 'string' ? e : e?.message || e?.status || ''))
      : []),
  ]
    .filter(Boolean)
    .join('\n');
}

export function classifyFallbackReason(error) {
  if (!error) return null;
  const reason = error.reason || '';
  if (NON_RETRYABLE_REASONS.has(reason)) return null;
  if (reason === 'launch_error') return 'launch_error';
  const haystack = failureText(error);

  if (FALLBACK_NETWORK_RE.test(haystack)) return 'network_or_proxy_error';
  if (FALLBACK_AUTH_QUOTA_RE.test(haystack)) return 'auth_or_quota_error';
  if (reason === 'missing_result') return 'startup_failed';
  return null;
}

export function shouldFallbackOnFailure({
  error,
  workspaceMutated = false,
  hadToolActivity = false,
  aborted = false,
  hasNextChannel = false,
}) {
  if (!hasNextChannel || aborted || !error || hadToolActivity || workspaceMutated) {
    return { fallback: false, category: null };
  }
  const category = classifyFallbackReason(error);
  return { fallback: Boolean(category), category };
}

/**
 * Delay before retrying the same channel, or null when the failure must not be retried.
 * Only startup failures qualify: once the agent used a tool or changed a file, a rerun could
 * repeat side effects.
 */
export function startupRetryDelayMs({
  error,
  attempt,
  workspaceMutated = false,
  hadToolActivity = false,
  aborted = false,
}) {
  if (!error || error.producedOutput || aborted || workspaceMutated || hadToolActivity) return null;
  if (NON_RETRYABLE_REASONS.has(error.reason || '') || attempt >= STARTUP_RETRY_DELAYS_MS.length) {
    return null;
  }
  if (!TRANSIENT_STARTUP_RE.test(failureText(error))) return null;
  const override = Number(process.env.COSPAN_STARTUP_RETRY_MS);
  return process.env.COSPAN_STARTUP_RETRY_MS && override >= 0
    ? override
    : STARTUP_RETRY_DELAYS_MS[attempt];
}

export function shortFailureSummary(error) {
  const firstLine = String(error?.message || error || 'unknown error')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);
  if (!firstLine) return 'unknown error';
  return firstLine.length > 140 ? `${firstLine.slice(0, 137)}...` : firstLine;
}
