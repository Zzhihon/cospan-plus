#!/usr/bin/env node
// Event shapes recorded from acpx 0.27.2 driving claude-agent-acp.
import fs from 'node:fs';

const argv = process.argv.slice(2);
if (argv.includes('--help')) {
  process.stdout.write(
    '--cwd --format --model --approve-reads --approve-all --non-interactive-permissions --file\n'
  );
  process.exit(0);
}
if (argv.includes('--version')) {
  process.stdout.write('0.27.2-fake\n');
  process.exit(0);
}
const prompt = fs.readFileSync(0, 'utf8');
const emit = (o) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...o }) + '\n');
const update = (u) => emit({ method: 'session/update', params: { sessionId: 's', update: u } });
const say = (text, messageId) =>
  update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text }, messageId });

emit({ id: 0, method: 'initialize', params: {} });
if (process.env.FAKE_ACPX_START_ERROR) {
  emit({ id: null, error: { code: -32603, message: 'ACP agent exited before initialize' } });
  process.exit(1);
}
emit({ id: 0, result: { protocolVersion: 1 } });
emit({ id: 1, method: 'session/new', params: {} });
emit({ id: 1, result: { sessionId: 's' } });
emit({ id: 2, method: 'session/prompt', params: {} });
say('Looking', 'm1');
update({ sessionUpdate: 'tool_call', toolCallId: 't1', name: 'Edit', kind: 'edit', rawInput: {} });
update({
  sessionUpdate: 'tool_call_update',
  toolCallId: 't1',
  status: 'completed',
  locations: [{ path: 'x.txt' }],
});
emit({ id: 9, error: { code: -32601, message: 'optional method not supported' } });
say(`args=${argv.join(' ')} `, 'm2');
say(`prompt=${prompt.includes('do it')}`, 'm2');
const stopReason = process.env.FAKE_ACPX_STOP || 'end_turn';
emit({ id: 2, result: { stopReason, usage: { totalTokens: 7 } } });
