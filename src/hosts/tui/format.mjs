import { ANSI, sanitizeInline, style, truncatePlain, wrapText } from './ansi.mjs';

export const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

export const STATUS_META = {
  running: { icon: '●', label: 'running', color: ANSI.brightYellow },
  done: { icon: '✓', label: 'done', color: ANSI.brightGreen },
  error: { icon: '✗', label: 'error', color: ANSI.brightRed },
  crashed: { icon: '✗', label: 'crashed', color: ANSI.brightRed },
  canceled: { icon: '⊘', label: 'canceled', color: ANSI.gray },
  attention: { icon: '▲', label: 'attention', color: ANSI.yellow },
};

export const TARGET_COLOR = {
  claude: ANSI.yellow,
  codex: ANSI.brightCyan,
  agy: ANSI.magenta,
  dsh: ANSI.green,
  grok: ANSI.brightGreen,
  flow: ANSI.cyan,
};

export function statusInfo(status, tick = 0) {
  const base = STATUS_META[status] || { icon: '?', label: status || 'unknown', color: ANSI.gray };
  if (status === 'running') {
    return { ...base, icon: SPINNER_FRAMES[tick % SPINNER_FRAMES.length] };
  }
  return base;
}

export function formatDuration(ms) {
  const totalSec = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) return secs ? `${mins}m${secs}s` : `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins ? `${hrs}h${remMins}m` : `${hrs}h`;
}

export function formatRelativeTime(iso) {
  const ts = Date.parse(iso || '');
  if (!Number.isFinite(ts)) return '-';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return new Date(ts).toISOString().slice(5, 16).replace('T', ' ');
}

function sectionHeader(title) {
  return style(`▸ ${title}`, ANSI.bold, ANSI.cyan);
}

function appendWrappedBlock(lines, text, width, color = null) {
  const wrapped = wrapText(text, Math.max(10, width - 2), 80);
  for (const line of wrapped) {
    const body = `  ${line}`;
    lines.push(color ? style(body, color) : body);
  }
}

function appendOptionalMetadata(lines, job, diag, width) {
  if (job.channel) {
    const fb = job.fallback_used
      ? style(
          ` (fallback from ${job.fallback_from || 'primary'}` +
            `${job.fallback_reason ? `: ${truncatePlain(job.fallback_reason, width - 38)}` : ''})`,
          ANSI.yellow
        )
      : '';
    lines.push(`  Channel: ${style(job.channel, ANSI.brightCyan)}${fb}`);
  }
  if (job.conversation_id) {
    lines.push(`  Session: ${style(truncatePlain(job.conversation_id, width - 12), ANSI.dim)}`);
  }
  if (job.worktree_name) {
    lines.push(
      `  Worktree: ${style(`wt:${job.worktree_name}`, ANSI.magenta)} ` +
        style(truncatePlain(job.workspace_root || '', width - 24), ANSI.dim)
    );
  }
  if (job.continued_from) {
    lines.push(`  Continued from: ${style(job.continued_from, ANSI.dim)}`);
  }
  if (diag?.recovery?.continue && (job.status === 'attention' || job.status === 'error')) {
    const cmd = truncatePlain(diag.recovery.continue, width - 13);
    lines.push(`  Recovery: ${style(cmd, ANSI.yellow)}`);
  }
}

function appendMetadataSection(lines, job, diag, width) {
  const st = statusInfo(job.status);
  const modelTag = job.model ? `${job.model}${job.effort ? `/${job.effort}` : ''}` : 'default';
  const accessTag = job.readonly ? 'readonly' : 'writable';
  const permTag = job.permissions === 'restricted' ? '/restricted' : '';
  const line1 =
    `  Status: ${style(`${st.icon} ${st.label}`, st.color, ANSI.bold)}` +
    `  Target: ${style(job.target, TARGET_COLOR[job.target] || ANSI.white, ANSI.bold)}` +
    `  Model: ${modelTag}`;
  lines.push(line1);

  const started = formatRelativeTime(job.started_at);
  const elapsed = formatDuration(job.elapsed_ms);
  const phase = job.phase ? `  Phase: ${style(job.phase, ANSI.brightCyan)}` : '';
  lines.push(`  Mode: ${accessTag}${permTag}  Elapsed: ${elapsed}  Started: ${started}${phase}`);
  appendOptionalMetadata(lines, job, diag, width);
}

function appendActivitySection(lines, activities, width) {
  lines.push(sectionHeader('Recent Activity'));
  if (!activities?.length) {
    lines.push(style('  (no tool activity recorded yet)', ANSI.dim));
    return;
  }
  for (const act of activities) {
    const icon = act.status === 'error' ? '✗' : act.status === 'done' ? '✓' : '●';
    const color =
      act.status === 'error' ? ANSI.brightRed : act.status === 'done' ? ANSI.green : ANSI.yellow;
    const tool = sanitizeInline(act.tool || 'tool');
    const preview = sanitizeInline(act.input_preview || act.output_preview || '');
    const budget = Math.max(10, width - tool.length - 8);
    const tail = preview ? `  ${style(truncatePlain(preview, budget), ANSI.dim)}` : '';
    lines.push(`  ${style(icon, color)} ${style(tool, ANSI.bold)}${tail}`);
  }
}

function appendTouchedFiles(lines, files, width) {
  if (!files?.length) return;
  lines.push('');
  lines.push(sectionHeader(`Touched Files (${files.length})`));
  for (const file of files.slice(0, 12)) {
    lines.push(`  • ${truncatePlain(sanitizeInline(file), width - 5)}`);
  }
  if (files.length > 12) {
    lines.push(style(`  … and ${files.length - 12} more`, ANSI.dim));
  }
}

function appendOverviewPreview(lines, job, liveText, resultText, width) {
  const isRunning = job.status === 'running';
  const excerptText = isRunning ? liveText : resultText || liveText;
  if (!excerptText) return;
  lines.push('');
  lines.push(sectionHeader(isRunning ? 'Live Output' : 'Result Preview'));
  const previewLines = wrapText(excerptText, Math.max(10, width - 2), 20);
  for (const pl of previewLines) lines.push(`  ${pl}`);
  if (previewLines.length >= 20) {
    lines.push(style('  … switch to [2] Result tab for full output', ANSI.dim));
  }
}

export function buildOverviewLines(detail, width) {
  const { job, prompt, progress, diagnostics, result_text: resultText } = detail;
  const lines = [];
  lines.push(sectionHeader('Summary'));
  appendMetadataSection(lines, job, diagnostics, width);

  if (job.reason) {
    lines.push('');
    lines.push(sectionHeader('Notice'));
    lines.push(style(`  Reason: ${job.reason}`, ANSI.yellow));
  }

  lines.push('');
  lines.push(sectionHeader('Prompt'));
  appendWrappedBlock(lines, prompt || job.prompt_preview || '(empty prompt)', width);

  const activities = progress?.recent_activities || job.recent_activities || [];
  if (activities.length || job.status === 'running') {
    lines.push('');
    appendActivitySection(lines, activities, width);
  }

  appendTouchedFiles(lines, progress?.touched_files || job.touched_files || [], width);
  appendOverviewPreview(
    lines,
    job,
    progress?.latest_text || job.latest_text || '',
    resultText,
    width
  );
  return lines;
}

export function buildResultLines(detail, width) {
  const { job, result_text: resultText, result_truncated: truncated, diagnostics } = detail;
  const lines = [];
  if (job.status === 'running' && !resultText) {
    lines.push(style('Job is still running — result will appear here when finished.', ANSI.yellow));
    if (detail.progress?.latest_text) {
      lines.push('');
      lines.push(sectionHeader('Live Stream Text'));
      appendWrappedBlock(lines, detail.progress.latest_text, width);
    }
    return lines;
  }
  if (!resultText) {
    lines.push(style(`No stored result file for job ${job.id} (status: ${job.status}).`, ANSI.dim));
    if (diagnostics?.log_file) {
      lines.push(style(`Inspect [3] Log tab or: ${diagnostics.log_file}`, ANSI.dim));
    }
    return lines;
  }
  for (const line of wrapText(resultText, Math.max(10, width), 1200)) {
    lines.push(line);
  }
  if (truncated) {
    lines.push('');
    lines.push(
      style(
        `[truncated to 16 KiB — full result: ${diagnostics?.result_file || 'result.md'}]`,
        ANSI.yellow
      )
    );
  }
  return lines;
}

export function buildLogLines(detail, width) {
  const { diagnostics, log_tail: logTail } = detail;
  const lines = [];
  lines.push(sectionHeader('Artifacts & Diagnostics'));
  if (diagnostics) {
    lines.push(`  Job ID:    ${diagnostics.job_id}`);
    const pids = `worker=${diagnostics.pid ?? '-'}  target=${diagnostics.target_pid ?? '-'}`;
    lines.push(`  PID:       ${pids}`);
    lines.push(`  CWD:       ${truncatePlain(diagnostics.cwd || '-', width - 13)}`);
    if (diagnostics.log_file) {
      lines.push(`  Log file:  ${truncatePlain(diagnostics.log_file, width - 13)}`);
    }
    if (diagnostics.events_file) {
      lines.push(`  Events:    ${truncatePlain(diagnostics.events_file, width - 13)}`);
    }
  }
  lines.push('');
  lines.push(sectionHeader('Worker Log (tail)'));
  if (!logTail || !logTail.trim()) {
    lines.push(style('  (log file is empty)', ANSI.dim));
  } else {
    for (const line of wrapText(logTail, Math.max(10, width - 2), 400)) {
      lines.push(`  ${line}`);
    }
  }
  return lines;
}
