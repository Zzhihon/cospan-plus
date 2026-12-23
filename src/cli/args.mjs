import fs from 'node:fs';
import {
  DEFAULT_SEND_TIMEOUT,
  die,
  MAX_INLINE_BYTES,
  parseValidSendTimeout,
} from '../runtime/jobs/contract.mjs';
import { PACKAGE_VERSION } from '../runtime/targets/package-bin.mjs';

const VALUE_FLAGS = new Set([
  '--to',
  '--id',
  '--job',
  '--model',
  '--effort',
  '--timeout',
  '--prompt',
  '--prompt-file',
  '--host',
  '--config',
  '--filter',
  '--interval',
  '--by',
  '--base',
  '--author',
  '--status-url',
]);

const BOOL_FLAGS = new Set([
  '--readonly',
  '--in-place',
  '--stat',
  '--foreground',
  '--restricted',
  '--unrestricted',
  '--full-access',
  '--raw',
  '--last',
  '--stdin',
  '--json',
  '--wait',
  '--markdown',
  '--force',
  '--init',
  '--global',
  '--workspace',
  '--trajectory',
  '--no-codex-cli',
  '--check',
  '--ping',
  '--offline',
  '--once',
  '--help',
  '-h',
  '--version',
  '-v',
]);

const BOOL_FLAG_ALIASES = {
  '-h': 'help',
  '--help': 'help',
  '-v': 'version',
  '--version': 'version',
  '--no-codex-cli': 'noCodexCli',
  '--in-place': 'inPlace',
  '--full-access': 'unrestricted',
  '--unrestricted': 'unrestricted',
};

const VALUE_FLAG_ALIASES = {
  '--prompt-file': 'promptFile',
  '--job': 'id',
  '--status-url': 'statusUrl',
};

function assignBoolFlag(opts, token) {
  const key = BOOL_FLAG_ALIASES[token] || token.slice(2);
  opts[key] = true;
}

function assignValueFlag(opts, flag, val) {
  const key = VALUE_FLAG_ALIASES[flag] || flag.slice(2);
  opts[key] = val;
}

function tryConsumeInlineValueFlag(opts, token) {
  if (!token.startsWith('--') || !token.includes('=')) return false;
  const eq = token.indexOf('=');
  const flag = token.slice(0, eq);
  if (!VALUE_FLAGS.has(flag)) return false;
  assignValueFlag(opts, flag, token.slice(eq + 1));
  return true;
}

export function parseCliArgs(argv) {
  const opts = { _: [] };
  const hasSubcmd = argv.length > 0 && !argv[0].startsWith('-');
  const subcmd = hasSubcmd ? argv[0] : null;
  let i = hasSubcmd ? 1 : 0;

  while (i < argv.length) {
    const token = argv[i];
    if (token === '--') {
      opts._.push(...argv.slice(i + 1));
      break;
    }
    if (BOOL_FLAGS.has(token)) {
      assignBoolFlag(opts, token);
      i += 1;
      continue;
    }
    if (VALUE_FLAGS.has(token)) {
      if (i + 1 >= argv.length) die(`${token} requires a value`);
      assignValueFlag(opts, token, argv[i + 1]);
      i += 2;
      continue;
    }
    if (tryConsumeInlineValueFlag(opts, token)) {
      i += 1;
      continue;
    }
    if (token.startsWith('-')) {
      die(`unknown flag "${token}" (pass task text via --prompt, --prompt-file, or --stdin)`);
    }
    opts._.push(token);
    i += 1;
  }
  return { subcmd, opts };
}

export function validatePermissionsFlags(opts) {
  if (opts.restricted && opts.unrestricted) {
    die('cannot combine `--restricted` and `--unrestricted`');
  }
}

function loadRawPromptText(opts) {
  if (opts.prompt !== undefined) return String(opts.prompt);
  if (opts.promptFile !== undefined) {
    try {
      return fs.readFileSync(opts.promptFile, 'utf8');
    } catch (err) {
      die(`cannot read --prompt-file "${opts.promptFile}": ${err.message}`);
    }
  }
  return fs.readFileSync(0, 'utf8');
}

export function readTaskPrompt(opts) {
  const sources = [
    opts.prompt !== undefined,
    opts.promptFile !== undefined,
    Boolean(opts.stdin),
  ].filter(Boolean).length;
  if (sources === 0) {
    die(
      'task prompt required: pass exactly one of ' +
        '`--prompt <text>`, `--prompt-file <path>`, or `--stdin`'
    );
  }
  if (sources > 1) {
    die('ambiguous prompt source: pass only ONE of `--prompt`, `--prompt-file`, or `--stdin`');
  }
  const text = loadRawPromptText(opts);
  if (!text.trim()) die('task prompt cannot be empty');
  if (Buffer.byteLength(text, 'utf8') > MAX_INLINE_BYTES) {
    die(
      `task prompt exceeds ${MAX_INLINE_BYTES} bytes ceiling; ` +
        'reference files in the workspace instead of inlining them.'
    );
  }
  return text;
}

export function validateSendTimeout(rawTimeout, fallback = DEFAULT_SEND_TIMEOUT) {
  try {
    return parseValidSendTimeout(rawTimeout, fallback);
  } catch (err) {
    const cliMsg = err.message
      .replace(/^invalid timeout /u, 'invalid --timeout ')
      .replace(/^timeout /u, '--timeout ');
    die(cliMsg);
  }
}

export function pickExplicitPermission(opts, fallback = null) {
  if (opts.restricted) return 'restricted';
  if (opts.unrestricted) return 'unrestricted';
  return fallback;
}

export function printHelp() {
  const lines = [
    `cospan v${PACKAGE_VERSION} — Persona-free point-to-point cross-harness ` +
      'headless session primitive',
    '',
    'Usage:',
    '  cospan send --to <agy|codex|claude|dsh|grok|acpx> [--readonly] [--in-place] [--wait]',
    '    [--restricted|--unrestricted] [--raw] [--model <id>] [--timeout <dur>]',
    '    [--effort <low|medium|high|xhigh|max>] [--config <path>]',
    '    (--prompt <t> | --prompt-file <p> | --stdin)',
    '  cospan ask  --to <agy|codex|claude|dsh|grok|acpx> [--restricted|--unrestricted]',
    '    [--model <id>] [--effort <lvl>] [--timeout <dur>] [--config <path>]',
    '    (--prompt <t> | --prompt-file <p> | --stdin)',
    '  cospan continue (--id <job-id> | --last [--to <target>]) [--wait]',
    '    [--restricted|--unrestricted] [--timeout <dur>] [--model <id>] [--effort <lvl>]',
    '    (--prompt <t> | --prompt-file <p> | --stdin)',
    '  cospan wait [<job-id>...] [--timeout <dur>]',
    '  cospan observe [<job-id>]',
    '  cospan result [<job-id>]',
    '  cospan cancel <job-id>',
    '  cospan restart <job-id> [--wait] [--timeout <dur>]',
    '  cospan diff <job-id> [--stat]   isolated changes waiting for a decision',
    '  cospan accept <job-id>          apply them to your working tree (no commit)',
    '  cospan reject <job-id>          drop them (the patch is kept with the job)',
    '  cospan review --by <target[/model]>[,...] [--base <ref>] [--prompt <focus>] [--wait]',
    '    [--author <who wrote the code>] [--effort <lvl>] [--timeout <dur>] [--json]',
    '    independent reviewers read one pinned code snapshot',
    '  cospan review show [<review-id>] | accept|reject <review-id> <finding...>',
    '  cospan review stats [--global]  how often each reviewer was right',
    '  cospan overview [<project>] [--status-url <url>] [--json]   where every project stands',
    '  cospan inbox [--json] | dismiss <job-id|review-id>   what waits for you, across workspaces',
    '  (acpx runs any ACP agent once: --to acpx --model <agent>[/<model>])',
    '  cospan status [<job-id>]',
    '  cospan board [<workspace>] [--filter <all|running|target>] [--interval <dur>] [--once]',
    '  cospan flow <name|path> [--wait] [--foreground] [--restricted|--unrestricted]',
    '    [--timeout <dur>] [--config <path>] [--json] (--prompt <t> | --prompt-file <p> | --stdin)',
    '    (`--restricted` propagates restricted target permissions across child harness turns)',
    '  cospan flow list [--json] | trace [<id>] [--markdown|--json]',
    '  cospan flow spawn <worker> [--timeout <dur>] [--json]',
    '    (--prompt <t> | --prompt-file <p> | --stdin)',
    '  cospan config [--init [--global | --workspace | --trajectory] [--force]]',
    '    [--config <path>] [--json]',
    '  cospan doctor [--check] [--ping] [--offline] [--json]',
    '  cospan install [--host all|agy|codex] [--force] [--no-codex-cli] [--json]',
    '',
    'Exit codes for `wait` / `--wait` / `status <id>`:',
    '  0 = done | 2 = running | 3 = error/crashed | 4 = canceled | 5 = attention (resumable)',
    '',
  ];
  process.stdout.write(lines.join('\n'));
}
