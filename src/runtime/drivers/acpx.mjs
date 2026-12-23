import { createActivityTracker, excerpt } from '../observation.mjs';
import { replayForegroundNdjson } from './shared.mjs';
import { createStreamOutcome } from './stream-outcome.mjs';

const AGENT_NAME = /^[a-z0-9][a-z0-9-]*$/u;
const TOOL_STATUS = { completed: 'done', failed: 'error' };

function splitAgentModel(model) {
  const [agent, ...rest] = String(model || '').split('/');
  if (!AGENT_NAME.test(agent)) {
    throw new Error(
      'acpx needs an agent name as the model: `--to acpx --model <agent>[/<model>]`, ' +
        'for example `--model opencode` (see `acpx --help` for the list)'
    );
  }
  return { agent, agentModel: rest.join('/') || null };
}

function toolLocations(update) {
  if (!['edit', 'delete', 'move'].includes(update.kind)) return [];
  return (update.locations || []).map((l) => l?.path).filter((p) => typeof p === 'string');
}

function projectUpdate(update, ctx) {
  const { tracker, outcome } = ctx;
  const type = update?.sessionUpdate;
  if (type === 'agent_message_chunk' && update.content?.type === 'text') {
    // Each message id is one reply; the last one is the deliverable.
    const isNew = update.messageId && update.messageId !== ctx.messageId;
    ctx.messageId = update.messageId || ctx.messageId;
    ctx.text = isNew ? update.content.text : ctx.text + update.content.text;
    outcome.setCandidateReply(ctx.text);
    tracker.updateText({ key: ctx.messageId || 'acpx:text', text: ctx.text, delta: false });
  } else if (type === 'tool_call' || type === 'tool_call_update') {
    const known = ctx.tools.get(update.toolCallId) || {};
    const tool = { ...known, ...update };
    ctx.tools.set(update.toolCallId, tool);
    // A new tool call ends the current message even when the agent sends no message ids.
    if (type === 'tool_call' && !ctx.messageId) ctx.text = '';
    tracker.upsertActivity({
      key: update.toolCallId,
      tool: tool.name || tool.kind || 'tool',
      status: TOOL_STATUS[tool.status] || 'running',
      input: tool.rawInput ?? tool.title,
      ...(update.rawOutput !== undefined ? { output: update.rawOutput } : {}),
      touchedFiles: toolLocations(tool),
    });
  }
}

const STOP_FAILURES = {
  refusal: 'The agent refused the request.',
  cancelled: 'The agent run was cancelled.',
  max_tokens: 'The agent stopped at its token limit.',
  max_turn_requests: 'The agent stopped at its turn limit.',
};

export const acpxDriver = {
  id: 'acpx',
  displayName: 'acpx (Agent Client Protocol)',
  installHint: 'acpx was not found. Install with `npm install -g acpx` (needs Node.js 22.13+).',

  // Runs are one-shot, so there is no session to resume by hand.
  humanResumeCommand() {
    return null;
  },

  resolveConfig({ model, effort, config } = {}) {
    const chosen = model || config?.defaults?.acpx?.model;
    splitAgentModel(chosen);
    if (effort && effort !== 'inherit') {
      throw new Error('acpx has no common effort setting; configure it in the agent itself');
    }
    return { model: chosen, effort: null };
  },

  buildInvocation({ kind = 'send', prompt, model, workspace, readonly = false, conversationId }) {
    if (conversationId) throw new Error('acpx jobs are one-shot; start a new job instead');
    const { agent, agentModel } = splitAgentModel(model);
    const reading = kind === 'ask' || readonly;
    const args = [
      '--cwd',
      workspace,
      '--format',
      'json',
      reading ? '--approve-reads' : '--approve-all',
      '--non-interactive-permissions',
      'deny',
      ...(agentModel ? ['--model', agentModel] : []),
      agent,
      'exec',
      '--file',
      '-',
    ];
    return { args, stdinText: prompt, cwd: workspace };
  },

  parseForegroundOutput(result) {
    return replayForegroundNdjson({ driver: acpxDriver, ...result });
  },

  createStreamSession() {
    const tracker = createActivityTracker();
    const outcome = createStreamOutcome({ target: 'acpx', displayName: 'acpx', tracker });
    const ctx = { tracker, outcome, tools: new Map(), messageId: null, text: '' };
    let promptId = null;
    let stopReason = null;
    return {
      warn: tracker.warn,
      snapshot: tracker.snapshot,
      writeStderr: outcome.noteStderr,
      acceptEvent(event) {
        tracker.touch();
        if (event?.method === 'session/prompt') promptId = event.id;
        if (event?.method === 'session/update') projectUpdate(event.params?.update, ctx);
        // Agents may answer optional requests with errors; only setup and the prompt are fatal.
        if (event?.error && (promptId === null || event.id === promptId || event.id === null)) {
          outcome.markTerminalFailure(excerpt(String(event.error.message || ''), 1024).text);
          return true;
        }
        if (promptId === null || event?.id !== promptId || !event.result) return false;
        stopReason = event.result.stopReason || null;
        if (STOP_FAILURES[stopReason]) outcome.markTerminalFailure(STOP_FAILURES[stopReason]);
        else outcome.confirmCompletion({ usage: event.result.usage });
        return true;
      },
      finalize(exitOrCtx) {
        return outcome.finalize(exitOrCtx, stopReason ? { stop_reason: stopReason } : {});
      },
    };
  },
};
