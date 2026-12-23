import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkTargetCliContract } from '../../src/runtime/drivers/contract-check.mjs';
import { claudeDriver, resolveClaudeModelAndEffort } from '../../src/runtime/drivers/claude.mjs';
import { dshDriver, resolveDshModelAndEffort } from '../../src/runtime/drivers/dsh.mjs';
import { extractDshAgentDefaultModelFromText } from '../../src/runtime/drivers/dsh-protocol.mjs';
import { listActiveTargetIds } from '../../src/runtime/drivers/index.mjs';
import { FAKE_FILES } from '../helpers/paths.mjs';
import { rmTree } from '../helpers/windows.mjs';

const { agy: FAKE_AGY, codex: FAKE_CODEX, claude: FAKE_CLAUDE, dsh: FAKE_DSH } = FAKE_FILES;

test('active target registry exposes the 5 harnesses and the acpx bridge', () => {
  assert.deepEqual(listActiveTargetIds(), ['agy', 'codex', 'claude', 'dsh', 'grok', 'acpx']);
});

test('claude model/effort resolution and 4-quadrant permission/readonly flags', () => {
  const emptyCfg = { defaults: {}, mappings: {} };
  assert.deepEqual(resolveClaudeModelAndEffort({ kind: 'send', config: emptyCfg }), {
    model: 'sonnet',
    effort: 'high',
  });
  assert.deepEqual(resolveClaudeModelAndEffort({ kind: 'ask', config: emptyCfg }), {
    model: 'sonnet',
    effort: 'low',
  });
  assert.deepEqual(
    resolveClaudeModelAndEffort({ kind: 'send', model: 'opus', effort: 'max', config: emptyCfg }),
    {
      model: 'opus',
      effort: 'max',
    }
  );
  assert.deepEqual(
    resolveClaudeModelAndEffort({ kind: 'send', model: 'opus5.5', config: emptyCfg }),
    {
      model: 'opus',
      effort: 'high',
    }
  );
  assert.deepEqual(
    resolveClaudeModelAndEffort({
      kind: 'send',
      model: 'inherit',
      effort: 'inherit',
      config: emptyCfg,
    }),
    {
      model: null,
      effort: null,
    }
  );

  // 1. unrestricted + writable
  const rwUnres = claudeDriver.buildInvocation({
    kind: 'send',
    prompt: 'fix auth',
    model: 'sonnet',
    effort: 'high',
    workspace: '/repo',
    readonly: false,
  });
  assert.ok(rwUnres.args.includes('--output-format'));
  assert.equal(rwUnres.args[rwUnres.args.indexOf('--output-format') + 1], 'stream-json');
  assert.ok(rwUnres.args.includes('--verbose'));
  assert.ok(rwUnres.args.includes('--dangerously-skip-permissions'));
  assert.ok(!rwUnres.args.includes('--disallowed-tools'));
  assert.equal(rwUnres.stdinText, 'fix auth');

  // 2. unrestricted + readonly
  const roUnres = claudeDriver.buildInvocation({
    kind: 'send',
    prompt: 'review auth',
    model: 'sonnet',
    effort: 'high',
    workspace: '/repo',
    readonly: true,
    conversationId: 'sess-123',
  });
  assert.ok(roUnres.args.includes('--dangerously-skip-permissions'));
  assert.equal(
    roUnres.args[roUnres.args.indexOf('--disallowed-tools') + 1],
    'Edit,Write,NotebookEdit'
  );
  assert.equal(roUnres.args[roUnres.args.indexOf('--resume') + 1], 'sess-123');

  // 3. restricted + writable
  const rwRes = claudeDriver.buildInvocation({
    kind: 'send',
    prompt: 'apply edit safely',
    model: 'sonnet',
    effort: 'medium',
    workspace: '/repo',
    readonly: false,
    permissions: 'restricted',
  });
  assert.ok(!rwRes.args.includes('--dangerously-skip-permissions'));
  assert.equal(rwRes.args[rwRes.args.indexOf('--permission-mode') + 1], 'acceptEdits');
  assert.equal(rwRes.args[rwRes.args.indexOf('--permission-prompts') + 1], 'none');

  // 4. restricted + readonly / ask
  const askRes = claudeDriver.buildInvocation({
    kind: 'ask',
    prompt: 'ping',
    model: 'sonnet',
    effort: 'low',
    workspace: '/repo',
    permissions: 'restricted',
  });
  assert.ok(askRes.args.includes('--restricted'));
  assert.ok(askRes.args.includes('--no-session-persistence'));
  assert.equal(askRes.args[askRes.args.indexOf('--permission-mode') + 1], 'plan');
  assert.equal(askRes.args[askRes.args.indexOf('--output-format') + 1], 'json');
});

test('claude stream session projects tool_use, touched_files, tool_result, and result', () => {
  let seenSession = null;
  const session = claudeDriver.createStreamSession({
    onConversation: (id) => {
      seenSession = id;
    },
  });

  session.acceptEvent({ type: 'system', subtype: 'init', session_id: 'claude-s1' });
  assert.equal(seenSession, 'claude-s1');

  session.acceptEvent({
    type: 'assistant',
    session_id: 'claude-s1',
    message: {
      content: [{ type: 'tool_use', id: 'tu1', name: 'Edit', input: { file_path: 'src/app.mjs' } }],
    },
  });
  assert.equal(session.snapshot().phase, 'editing');
  assert.deepEqual(session.snapshot().touched_files, ['src/app.mjs']);

  session.acceptEvent({
    type: 'user',
    session_id: 'claude-s1',
    message: {
      content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'updated', is_error: false }],
    },
  });
  session.acceptEvent({
    type: 'result',
    subtype: 'success',
    is_error: false,
    session_id: 'claude-s1',
    result: 'Status: DONE\nUpdated src/app.mjs.',
    usage: { input_tokens: 42, output_tokens: 15 },
    total_cost_usd: 0.01,
  });

  const fin = session.finalize(0);
  assert.equal(fin.streamFailure, null);
  assert.equal(fin.payload.conversation_id, 'claude-s1');
  assert.equal(fin.payload.response, 'Status: DONE\nUpdated src/app.mjs.');
  assert.equal(fin.native.subtype, 'success');
});

function dshFixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cospan-dsh-'));
  const dshHome = path.join(home, 'dsh');
  const env = { COSPAN_HOME: home, COSPAN_CONFIG_DIR: home, DSH_HOME: dshHome, DSH_BIN: FAKE_DSH };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  t.after(() => rmTree(home));

  function writeProfile(profile, content) {
    const dir = profile ? path.join(dshHome, 'profiles', profile) : dshHome;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'cordis.patch.yml'), content);
  }
  function patch(options = {}) {
    const { args } = dshDriver.buildInvocation({ workspace: home, prompt: 'ping', ...options });
    const index = args.indexOf('--patch');
    if (index < 0) return null;
    const filename = args[index + 1];
    assert.ok(filename.startsWith(path.join(home, 'trajectories') + path.sep));
    if (process.platform !== 'win32') assert.equal(fs.statSync(filename).mode & 0o777, 0o600);
    return JSON.parse(fs.readFileSync(filename, 'utf8'));
  }
  return { home, writeProfile, patch };
}

test('dsh model/effort resolution, out-of-tree --patch overlay, and stream projection', (t) => {
  const { home: tmpHome } = dshFixture(t);
  const emptyCfg = { defaults: {}, mappings: {} };
  assert.deepEqual(resolveDshModelAndEffort({ kind: 'send', config: emptyCfg }), {
    model: null,
    effort: null,
  });
  assert.deepEqual(
    resolveDshModelAndEffort({ kind: 'send', model: 'pro', effort: 'xhigh', config: emptyCfg }),
    {
      model: 'deepseek-v4-pro',
      effort: 'max',
    }
  );
  assert.deepEqual(
    resolveDshModelAndEffort({ kind: 'send', model: 'v4.1-flash', config: emptyCfg }),
    {
      model: 'deepseek-flash',
      effort: null,
    }
  );
  assert.deepEqual(resolveDshModelAndEffort({ kind: 'send', model: 'chat', config: emptyCfg }), {
    model: 'chat',
    effort: null,
  });

  // An empty DSH home needs no overlay.
  const invInherit = dshDriver.buildInvocation({
    kind: 'send',
    prompt: 'check tests',
    model: null,
    effort: null,
    workspace: '/repo',
    readonly: false,
  });
  assert.ok(!invInherit.args.includes('--patch'));
  assert.deepEqual(invInherit.args.slice(0, 3), ['--profile', 'headless', '--json']);
  assert.equal(
    invInherit.args[invInherit.args.indexOf('--permission-mode') + 1],
    'danger-full-access'
  );
  assert.equal(invInherit.args.at(-1), '-');

  // Explicit model/effort generates out-of-tree patch BEFORE --json
  const invPatched = dshDriver.buildInvocation({
    kind: 'send',
    prompt: 'deep fix',
    model: 'deepseek-v4-pro',
    effort: 'max',
    workspace: '/repo',
    readonly: true,
    permissions: 'restricted',
    conversationId: 'dsh-s9',
  });
  const patchIdx = invPatched.args.indexOf('--patch');
  const jsonIdx = invPatched.args.indexOf('--json');
  assert.ok(patchIdx > 0 && patchIdx < jsonIdx, '--patch launcher flag must precede --json');
  const patchFile = invPatched.args[patchIdx + 1];
  assert.ok(patchFile.startsWith(tmpHome), 'patch file must live out-of-tree under COSPAN_HOME');
  const patchJson = JSON.parse(fs.readFileSync(patchFile, 'utf8'));
  assert.deepEqual(patchJson, [
    {
      id: 'agent-default-model',
      config: { provider: 'deepseek-official', model: 'deepseek-v4-pro', reasoningEffort: 'max' },
    },
  ]);
  assert.equal(invPatched.args[invPatched.args.indexOf('--permission-mode') + 1], 'read-only');
  assert.equal(invPatched.args[invPatched.args.indexOf('--session-id') + 1], 'dsh-s9');

  // Stream projection
  let seenSession = null;
  const sess = dshDriver.createStreamSession({ onConversation: (id) => (seenSession = id) });
  sess.acceptEvent({ type: 'session', sessionId: 'dsh-s9' });
  sess.acceptEvent({ type: 'tool_call', id: 'c1', name: 'write_file', input: { path: 'a.txt' } });
  sess.acceptEvent({ type: 'tool_result', id: 'c1', name: 'write_file', output: 'ok' });
  sess.acceptEvent({ type: 'text', delta: 'Part 1 ' });
  sess.acceptEvent({ type: 'text', delta: 'Part 2' });
  sess.acceptEvent({ type: 'final', sessionId: 'dsh-s9', text: 'Part 1 Part 2' });
  assert.equal(seenSession, 'dsh-s9');
  assert.deepEqual(sess.snapshot().touched_files, ['a.txt']);
  assert.equal(sess.finalize(0).payload.response, 'Part 1 Part 2');
});

test('dsh inherit + --effort preserves DSH_HOME model without deepseek-flash fallback', (t) => {
  const { patch, writeProfile } = dshFixture(t);
  assert.throws(
    () => patch({ effort: 'high' }),
    /cannot apply --effort "high" for dsh when model is "inherit"/
  );
  writeProfile(
    'headless',
    '- id: agent-default-model\n  name: "@deepseek-ai/dsh-agent-default-model"\n' +
      '  config:\n    provider: custom-prov\n    model: deepseek-v4-pro\n'
  );
  assert.deepEqual(patch({ effort: 'high' }), [
    {
      id: 'agent-default-model',
      config: { provider: 'custom-prov', model: 'deepseek-v4-pro', reasoningEffort: 'high' },
    },
  ]);
  const root = {
    id: 'agent-default-model',
    config: { provider: 'home-prov', model: 'home-model' },
  };
  writeProfile('', JSON.stringify([root]));
  assert.deepEqual(patch({ effort: 'max' }), [
    { id: root.id, config: { ...root.config, reasoningEffort: 'max' } },
  ]);

  assert.deepEqual(
    extractDshAgentDefaultModelFromText(
      '- id: other\n  config:\n    foo: bar\n' +
        '- id: agent-default-model\n  config:\n    provider: "p1"\n    model: \'m1\' # comment\n'
    ),
    { provider: 'p1', model: 'm1' }
  );
});

test('dsh inherits desktop provider and model settings, omitting UI and credentials', (t) => {
  const { patch, writeProfile } = dshFixture(t);
  writeProfile('headless', '# no overrides\n');
  writeProfile(
    'desktop',
    [
      '- id: ui-chat',
      '  config: {"theme":"dark"}',
      '- id: locale',
      '  config: {"locale":"en"}',
      '- id: agent-default-model',
      '  config:',
      '    provider: desktop',
      '    model: desktop-model',
      '    reasoningEffort: high',
      '- id: llm-deepseek',
      '  config:',
      '    baseURL: "https://example.test/v1" # saved by Desktop',
      '    apiKeyEnv: Desktop_GATEWAY_2',
      '    dynamic: !!js >',
      '      private-expression',
      '    models:',
      '      - id: my-model',
      '        maxTokens: 4096',
      '        secret: private-value',
    ].join('\r\n')
  );
  const provider = {
    id: 'llm-deepseek',
    config: {
      baseURL: 'https://example.test/v1',
      apiKeyEnv: 'Desktop_GATEWAY_2',
      models: [{ id: 'my-model', maxTokens: 4096 }],
    },
  };
  const config = { provider: 'desktop', model: 'desktop-model', reasoningEffort: 'high' };
  const model = (overrides) => ({ id: 'agent-default-model', config: { ...config, ...overrides } });
  assert.deepEqual(patch({ kind: 'ask' }), [model({}), provider]);
  assert.deepEqual(patch({ effort: 'low' }), [model({ reasoningEffort: 'low' }), provider]);
  assert.deepEqual(patch({ model: 'other/chosen' }), [
    model({ provider: 'other', model: 'chosen' }),
    provider,
  ]);
  const configured = dshDriver.resolveConfig({
    config: { defaults: { dsh: { model: 'other/configured', effort: 'low' } } },
  });
  assert.deepEqual(patch(configured), [
    model({ provider: 'other', model: 'configured', reasoningEffort: 'low' }),
    provider,
  ]);
});

test('dsh copies only routing fields and skips credential-bearing URLs at each level', (t) => {
  const { patch, writeProfile } = dshFixture(t);
  for (const baseURL of [
    'https://user:private@example.test/v1',
    'https://private@example.test/v1',
    'https://example.test/v1?signed=private',
    'https://example.test/v1#private',
    'https://example.test/v1\nAuthorization: Bearer private',
    'file:///private',
    '!!js private',
  ]) {
    const unsafe = {
      baseURL,
      headers: { 'X-Custom': 'private' },
      customCredential: 'private',
      nested: { baseURL: 'https://private.test' },
    };
    const good = { baseURL: 'http://localhost:9000/v1', api: 'openai-completions' };
    writeProfile(
      'desktop',
      JSON.stringify([
        { id: 'llm-deepseek', config: unsafe },
        {
          id: 'llm-pi-ai',
          config: {
            providers: {
              unsafe,
              local: {
                ...good,
                extra: unsafe,
                models: [{ id: 'm', headers: unsafe, extra: 'private' }],
              },
            },
          },
        },
        {
          id: 'agent-default-model',
          config: {
            ...unsafe,
            provider: 'local',
            model: 'm',
            reasoningEffort: '!!js private',
          },
        },
      ])
    );
    assert.deepEqual(patch(), [
      { id: 'llm-pi-ai', config: { providers: { local: { ...good, models: [{ id: 'm' }] } } } },
      { id: 'agent-default-model', config: { provider: 'local', model: 'm' } },
    ]);
  }
});

test('dsh reserves explicit headless and home ids before applying cospan overrides', (t) => {
  const { patch, writeProfile } = dshFixture(t);
  writeProfile(
    'desktop',
    JSON.stringify([
      { id: 'agent-default-model', config: { provider: 'desktop', model: 'desktop-model' } },
      { id: 'llm-deepseek', config: { baseURL: 'https://desktop.test' } },
      { id: 'llm-openai', config: { baseURL: 'https://unused.test' } },
      {
        id: 'llm-pi-ai',
        config: {
          providers: {
            custom: {
              baseURL: 'https://pi.test',
              apiKeyEnv: 'Custom_Gateway_Key',
              extra: { refreshToken: 'private' },
              x: '!!js private',
              expression: { __jsExpr: 'private' },
            },
          },
        },
      },
    ])
  );
  writeProfile('headless', '- config: {}\n  id: "llm-deepseek"\n');
  writeProfile(
    '',
    JSON.stringify([
      { id: 'llm-openai', disabled: true },
      { id: 'agent-default-model', config: { provider: 'root', model: 'root-model' } },
    ])
  );
  const pi = {
    id: 'llm-pi-ai',
    config: {
      providers: { custom: { baseURL: 'https://pi.test', apiKeyEnv: 'Custom_Gateway_Key' } },
    },
  };
  assert.deepEqual(patch(), [pi]);
  assert.deepEqual(patch({ effort: 'low' }), [
    pi,
    {
      id: 'agent-default-model',
      config: {
        provider: 'root',
        model: 'root-model',
        reasoningEffort: 'low',
      },
    },
  ]);
});

test('dsh rejects unrepresentable credential bindings only on inherited routes', (t) => {
  const { home, patch, writeProfile } = dshFixture(t);
  const endpoint = { baseURL: 'https://gateway.test/v1' };
  for (const apiKeyEnv of [
    null,
    '',
    '9KEY',
    'bad-ref',
    '${KEY}',
    '!!js private',
    { __jsExpr: 'private' },
  ]) {
    writeProfile(
      'desktop',
      JSON.stringify([
        { id: 'llm-pi-ai', config: { providers: { gateway: { ...endpoint, apiKeyEnv } } } },
      ])
    );
    assert.throws(
      () => patch({ model: 'gateway/m' }),
      /apiKeyEnv must be a literal environment-variable name/
    );
  }

  writeProfile(
    'desktop',
    [
      '- id: llm-deepseek',
      '  config:',
      '    baseURL: https://gateway.test/v1',
      '    apiKeyEnv: !!js |',
      '      private-expression',
    ].join('\n')
  );
  assert.throws(() => patch(), /apiKeyEnv must be a literal environment-variable name/);
  writeProfile('headless', '- id: llm-deepseek\n  config: {}');
  assert.equal(patch(), null);
  writeProfile('headless', '# empty');

  for (const binding of [{ apiKey: 'private' }, { headers: { 'X-Gateway-Key': 'private' } }]) {
    writeProfile(
      'desktop',
      JSON.stringify([{ id: 'llm-deepseek', config: { ...endpoint, ...binding } }])
    );
    assert.throws(() => patch(), /inline credentials or custom headers/);
  }
  writeProfile(
    'desktop',
    JSON.stringify([
      {
        id: 'llm-deepseek',
        config: { baseURL: 'https://private@gateway.test', apiKeyEnv: 'GATEWAY_KEY' },
      },
    ])
  );
  assert.throws(() => patch(), /baseURL cannot be preserved with apiKeyEnv/);
  assert.equal(fs.existsSync(path.join(home, 'trajectories')), false);
});

test('dsh uses the same Web profile for its fallback model and provider', (t) => {
  const { patch, writeProfile } = dshFixture(t);
  const web = [
    { id: 'llm-openai', config: { baseURL: 'https://web.test' } },
    { id: 'agent-default-model', config: { provider: 'web', model: 'web-model' } },
  ];
  writeProfile('web', JSON.stringify(web));
  assert.deepEqual(patch(), web);
  writeProfile('desktop', '# empty desktop patch');
  assert.equal(patch(), null);
  assert.deepEqual(patch({ effort: 'low' }), [
    web[0],
    { id: 'agent-default-model', config: { ...web[1].config, reasoningEffort: 'low' } },
  ]);
});

test('zero-token CLI contract checker validates all 4 fakes and detects flag drift', () => {
  for (const [id, bin] of [
    ['agy', FAKE_AGY],
    ['codex', FAKE_CODEX],
    ['claude', FAKE_CLAUDE],
    ['dsh', FAKE_DSH],
  ]) {
    const res = checkTargetCliContract(id, bin);
    assert.equal(res.ok, true, `${id} contract check failed: ${JSON.stringify(res)}`);
    assert.ok(res.verified_flags >= 5);
  }

  // Simulate upstream CLI dropping `--verbose` and `--permission-prompts`
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cospan-drift-'));
  try {
    const driftedClaude = path.join(tmpDir, 'drifted-claude.mjs');
    fs.writeFileSync(
      driftedClaude,
      `#!/usr/bin/env node\nprocess.stdout.write('--print --output-format --model\\n');\n`
    );
    const driftRes = checkTargetCliContract('claude', driftedClaude);
    assert.equal(driftRes.ok, false);
    assert.equal(driftRes.error, null);
    assert.ok(driftRes.missing_flags.some((f) => f.includes('--verbose')));
    assert.ok(driftRes.missing_flags.some((f) => f.includes('--permission-prompts')));

    // Non-zero probe exit with stderr must surface the real failure rather than flag drift.
    const failingCodex = path.join(tmpDir, 'failing-codex.mjs');
    fs.writeFileSync(
      failingCodex,
      [
        '#!/usr/bin/env node',
        'process.stderr.write("env: \'node\': No such file or directory\\n");',
        'process.exit(127);',
      ].join('\n') + '\n'
    );
    const failRes = checkTargetCliContract('codex', failingCodex);
    assert.equal(failRes.ok, false);
    assert.deepEqual(failRes.missing_flags, []);
    assert.match(failRes.error, /probe `codex exec --help` failed: exit 127/);
    assert.match(failRes.error, /env: 'node': No such file or directory/);

    // Help written to stderr with exit code 0 still succeeds.
    const stderrHelpAgy = path.join(tmpDir, 'stderr-agy.mjs');
    const agyFlags = [
      '--print',
      '--model',
      '--output-format',
      '--print-timeout',
      '--add-dir',
      '--conversation',
      '--mode',
      '--dangerously-skip-permissions',
      '--sandbox',
    ].join(' ');
    fs.writeFileSync(
      stderrHelpAgy,
      `#!/usr/bin/env node\nprocess.stderr.write(${JSON.stringify(agyFlags + '\n')});\n`
    );
    const stderrRes = checkTargetCliContract('agy', stderrHelpAgy);
    assert.equal(stderrRes.ok, true, JSON.stringify(stderrRes));
  } finally {
    rmTree(tmpDir);
  }
});
