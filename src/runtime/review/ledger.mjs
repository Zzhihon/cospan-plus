import fs from 'node:fs';
import path from 'node:path';
import { cospanHomeDir } from '../targets/config.mjs';

const MIN_SAMPLE = 10;

function ledgerPath() {
  return path.join(cospanHomeDir(), 'ledger.jsonl');
}

/** Append decisions. One write per call keeps concurrent appends from interleaving. */
export function recordDecisions(entries) {
  if (!entries.length) return;
  fs.mkdirSync(cospanHomeDir(), { recursive: true });
  const at = new Date().toISOString();
  const lines = entries.map((entry) => JSON.stringify({ v: 1, at, ...entry }) + '\n');
  fs.appendFileSync(ledgerPath(), lines.join(''));
}

const decisionKey = (e) => (e.kind === 'finding' ? `${e.review_id}#${e.finding}` : e.job_id);

/** Current decision per finding or change: a later entry replaces an earlier one. */
export function readDecisions() {
  let raw;
  try {
    raw = fs.readFileSync(ledgerPath(), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return new Map();
    throw error;
  }
  const latest = new Map();
  for (const line of raw.split('\n')) {
    if (!line) continue;
    try {
      const entry = JSON.parse(line);
      latest.set(decisionKey(entry), entry);
    } catch {}
  }
  return latest;
}

/**
 * How often each reviewer's findings were accepted, per author. Pairing matters: a model can be
 * a good reviewer for one author's code and a poor one for another's.
 */
export function reviewerStats({ workspace = null } = {}) {
  const rows = new Map();
  for (const entry of readDecisions().values()) {
    if (entry.kind !== 'finding' || (workspace && entry.workspace !== workspace)) continue;
    const key = `${entry.by}\0${entry.author || ''}`;
    const row = rows.get(key) || { by: entry.by, author: entry.author, accepted: 0, rejected: 0 };
    row[entry.decision] += 1;
    rows.set(key, row);
  }
  return [...rows.values()]
    .map((row) => {
      const total = row.accepted + row.rejected;
      return { ...row, total, rate: row.accepted / total, enough: total >= MIN_SAMPLE };
    })
    .sort((a, b) => b.total - a.total);
}
