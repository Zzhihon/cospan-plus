import os from 'node:os';
import path from 'node:path';
import { computePorcelainDelta } from './envelope.mjs';
import { isExecutableFile, resolveTargetBinary, targetEnvVar } from './targets.mjs';

const FALLBACK_NETWORK_RE =
  /\b(econnrefused|econnreset|etimedout|enotfound|enetunreach|ehostunreach|eai_again|epipe|502|503|504)\b|proxy|tunnel|fetch failed|socket hang up|tls|ssl|cert|network error|connection (?:refused|reset|closed|failed)|专用链路|专用代理|出口与预期不一致|无法经专用链路/i;

const FALLBACK_AUTH_QUOTA_RE =
  /\b(401|403|429)\b|unauthoriz|forbidden|authentication|not logged in|login required|oauth|token expired|invalid.?api.?key|quota|rate.?limit|overloaded|exhausted|capacity|resource_exhausted|credit balance|account.*(suspend|ban|disabl|restrict)/i;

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
  const binary = expandHomePath(entry.binary);
  if (!binary) return null;
  const rawName = typeof entry.name === 'string' ? entry.name.trim() : '';
  const name = rawName || path.basename(binary) || `channel-${index + 1}`;
  const argsPrefix = Array.isArray(entry.argsPrefix) ? entry.argsPrefix.map((a) => String(a)) : [];
  const env =
    entry.env && typeof entry.env === 'object' && !Array.isArray(entry.env)
      ? Object.fromEntries(
          Object.entries(entry.env)
            .filter(([k, v]) => typeof k === 'string' && k && v !== undefined && v !== null)
            .map(([k, v]) => [k, String(v)])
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
    return [{ name: null, binary: fromEnv, argsPrefix: [] }];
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
    if (ch?.binary && isExecutableFile(ch.binary)) return ch;
  }
  return null;
}

export function classifyFallbackReason(error) {
  if (!error) return null;
  const reason = error.reason || '';
  if (reason === 'canceled' || reason === 'hard_timeout' || reason === 'response_timeout') {
    return null;
  }
  if (reason === 'launch_error') return 'launch_error';
  const haystack = [
    error.message || '',
    error.diagnosticText || '',
    error.native?.stream_error || '',
    ...(Array.isArray(error.native?.errors)
      ? error.native.errors.map((e) => (typeof e === 'string' ? e : e?.message || e?.status || ''))
      : []),
  ]
    .filter(Boolean)
    .join('\n');

  if (FALLBACK_NETWORK_RE.test(haystack)) return 'network_or_proxy_error';
  if (FALLBACK_AUTH_QUOTA_RE.test(haystack)) return 'auth_or_quota_error';
  if (reason === 'missing_result') return 'startup_failed';
  return null;
}

export function shouldFallbackOnFailure({
  error,
  beforePorcelain = null,
  afterPorcelain = null,
  hadToolActivity = false,
  aborted = false,
  hasNextChannel = false,
}) {
  if (!hasNextChannel || aborted || !error) {
    return { fallback: false, category: null };
  }
  if (hadToolActivity) {
    return { fallback: false, category: null };
  }
  const delta = computePorcelainDelta(beforePorcelain, afterPorcelain);
  if (delta.length > 0) {
    return { fallback: false, category: null };
  }
  const category = classifyFallbackReason(error);
  return { fallback: Boolean(category), category };
}

export function shortFailureSummary(error) {
  const firstLine = String(error?.message || error || 'unknown error')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);
  if (!firstLine) return 'unknown error';
  return firstLine.length > 140 ? `${firstLine.slice(0, 137)}...` : firstLine;
}
