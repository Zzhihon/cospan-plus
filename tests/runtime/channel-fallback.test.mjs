import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { COSPAN_BIN, FAKE_FILES } from '../helpers/paths.mjs';
import {
  classifyFallbackReason,
  resolveTargetChannels,
  shouldFallbackOnFailure,
} from '../../src/fallback.mjs';
import { listWorkspaceBoard } from '../../src/sidebar-state.mjs';

function makeTempDirs() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'cospan-fb-repo-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cospan-fb-home-'));
  spawnSync('git', ['init', '-q'], { cwd: repo, windowsHide: true });
  return { repo, home };
}

function writeFakeChannelScript(dir, filename, body) {
  const filePath = path.join(dir, filename);
  fs.writeFileSync(filePath, body, { mode: 0o755 });
  return filePath;
}

function cleanEnv(home, extra = {}) {
  const env = { ...process.env, COSPAN_HOME: home, COSPAN_CONFIG_DIR: home, ...extra };
  delete env.CLAUDE_BIN;
  delete env.CODEX_BIN;
  delete env.AGY_BIN;
  delete env.DSH_BIN;
  return env;
}

function createOfficialAndAioneFixtures(home) {
  const fakeClaude = JSON.stringify(FAKE_FILES.claude);
  const fakePrimary = writeFakeChannelScript(
    home,
    'fake-official.mjs',
    [
      "import { spawnSync } from 'node:child_process';",
      "if (process.argv.includes('--help') || process.argv.includes('--version')) {",
      `  const r = spawnSync(process.execPath, [${fakeClaude}, ...process.argv.slice(2)], {`,
      "    stdio: 'inherit',",
      '  });',
      '  process.exit(r.status ?? 0);',
      '}',
      "process.stderr.write('无法经专用链路验证出口；已停止启动，不改用普通代理或直连\\n');",
      'process.exit(1);',
    ].join('\n') + '\n'
  );

  const markerFile = path.join(home, 'aione-prefix.log');
  const fakeAione = writeFakeChannelScript(
    home,
    'fake-aione.mjs',
    [
      "import fs from 'node:fs';",
      "import { spawnSync } from 'node:child_process';",
      'const args = process.argv.slice(2);',
      "const sep = args.indexOf('--');",
      "if (sep < 0 || args[sep - 1] !== 'claude' || args[sep - 2] !== 'launch') {",
      "  process.stderr.write('invalid aione prefix: ' + JSON.stringify(args) + '\\n');",
      '  process.exit(2);',
      '}',
      'const forwarded = args.slice(sep + 1);',
      "if (!forwarded.includes('--help') && !forwarded.includes('--version')) {",
      `  fs.appendFileSync(${JSON.stringify(markerFile)}, JSON.stringify(forwarded) + '\\n');`,
      '}',
      `const r = spawnSync(process.execPath, [${fakeClaude}, ...forwarded], {`,
      "  stdio: 'inherit',",
      '});',
      'process.exit(r.status ?? 0);',
    ].join('\n') + '\n'
  );

  fs.writeFileSync(
    path.join(home, 'config.json'),
    JSON.stringify(
      {
        channels: {
          claude: [
            { name: 'official', binary: fakePrimary },
            {
              name: 'aione',
              binary: fakeAione,
              argsPrefix: ['--output', 'stderr', 'launch', 'claude', '--'],
            },
          ],
        },
      },
      null,
      2
    )
  );
  return { markerFile };
}

test('fallback classifier and safety guard block mid-edit retry', () => {
  assert.equal(
    classifyFallbackReason({ reason: 'missing_result', message: '无法经专用链路验证出口' }),
    'network_or_proxy_error'
  );
  assert.equal(
    classifyFallbackReason({ reason: 'target_error', message: 'HTTP 429 rate limit exceeded' }),
    'auth_or_quota_error'
  );
  assert.equal(classifyFallbackReason({ reason: 'canceled', message: 'canceled' }), null);
  assert.equal(classifyFallbackReason({ reason: 'hard_timeout', message: 'timeout' }), null);

  assert.equal(
    shouldFallbackOnFailure({
      error: { reason: 'missing_result', message: 'ECONNREFUSED 127.0.0.1:17891' },
      beforePorcelain: '',
      afterPorcelain: '',
      hadToolActivity: false,
      hasNextChannel: true,
    }).fallback,
    true
  );

  assert.equal(
    shouldFallbackOnFailure({
      error: { reason: 'target_error', message: '429 rate_limit' },
      beforePorcelain: '',
      afterPorcelain: '',
      hadToolActivity: true,
      hasNextChannel: true,
    }).fallback,
    false
  );

  assert.equal(
    shouldFallbackOnFailure({
      error: { reason: 'target_error', message: '429 rate_limit' },
      beforePorcelain: '',
      afterPorcelain: ' M src/app.mjs',
      hadToolActivity: false,
      hasNextChannel: true,
    }).fallback,
    false
  );

  const prev = process.env.CLAUDE_BIN;
  process.env.CLAUDE_BIN = '/tmp/override-claude';
  try {
    const channels = resolveTargetChannels('claude', {
      channels: { claude: [{ name: 'official', binary: '/tmp/a' }] },
    });
    assert.equal(channels.length, 1);
    assert.equal(channels[0].binary, '/tmp/override-claude');
  } finally {
    if (prev === undefined) delete process.env.CLAUDE_BIN;
    else process.env.CLAUDE_BIN = prev;
  }
});

test('send, continue, ask, and doctor fall back across channels with argsPrefix', () => {
  const { repo, home } = makeTempDirs();
  try {
    const { markerFile } = createOfficialAndAioneFixtures(home);
    const env = cleanEnv(home);

    const doc = spawnSync(
      process.execPath,
      [COSPAN_BIN, 'doctor', '--check', '--offline', '--json'],
      { cwd: repo, env, encoding: 'utf8', windowsHide: true }
    );
    assert.equal(doc.status, 0, doc.stderr);
    const docJson = JSON.parse(doc.stdout);
    assert.equal(docJson.contracts.claude.ok, true);
    assert.deepEqual(
      docJson.contracts.claude.channels.map((c) => c.name),
      ['official', 'aione']
    );

    const ask = spawnSync(
      process.execPath,
      [COSPAN_BIN, 'ask', '--to', 'claude', '--prompt', 'Reply OK'],
      { cwd: repo, env, encoding: 'utf8', windowsHide: true }
    );
    assert.equal(ask.status, 0, ask.stderr);
    assert.match(ask.stderr, /channel=aione \(fallback from official\)/);

    const send = spawnSync(
      process.execPath,
      [COSPAN_BIN, 'send', '--to', 'claude', '--readonly', '--json', '--prompt', 'Audit auth'],
      { cwd: repo, env, encoding: 'utf8', windowsHide: true }
    );
    assert.equal(send.status, 0, send.stderr);
    const sendObj = JSON.parse(send.stdout);
    assert.equal(sendObj.channel, 'official');

    const wait = spawnSync(
      process.execPath,
      [COSPAN_BIN, 'wait', sendObj.job_id, '--timeout', '15s'],
      { cwd: repo, env, encoding: 'utf8', windowsHide: true }
    );
    assert.equal(wait.status, 0, wait.stderr);

    const statusRes = spawnSync(process.execPath, [COSPAN_BIN, 'status', sendObj.job_id], {
      cwd: repo,
      env,
      encoding: 'utf8',
      windowsHide: true,
    });
    const job = JSON.parse(statusRes.stdout);
    assert.equal(job.channel, 'aione');
    assert.equal(job.fallback_used, true);
    assert.equal(job.fallback_from, 'official');
    assert.match(job.fallback_reason, /network_or_proxy_error/);

    const prevHome = process.env.COSPAN_HOME;
    process.env.COSPAN_HOME = home;
    try {
      const item = listWorkspaceBoard(repo).jobs.find((j) => j.id === sendObj.job_id);
      assert.equal(item.channel, 'aione');
      assert.equal(item.fallback_used, true);
      assert.equal(item.fallback_from, 'official');
    } finally {
      if (prevHome === undefined) delete process.env.COSPAN_HOME;
      else process.env.COSPAN_HOME = prevHome;
    }

    const cont = spawnSync(
      process.execPath,
      [COSPAN_BIN, 'continue', '--id', sendObj.job_id, '--json', '--prompt', 'Check second file'],
      { cwd: repo, env, encoding: 'utf8', windowsHide: true }
    );
    assert.equal(cont.status, 0, cont.stderr);
    const contId = JSON.parse(cont.stdout).job_id;
    const waitCont = spawnSync(process.execPath, [COSPAN_BIN, 'wait', contId, '--timeout', '15s'], {
      cwd: repo,
      env,
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(waitCont.status, 0, waitCont.stderr);

    const forwardedRuns = fs.readFileSync(markerFile, 'utf8').trim().split('\n');
    assert.ok(forwardedRuns.some((line) => line.includes('"--resume"')));
  } finally {
    fs.rmSync(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('worker refuses fallback if primary already mutated workspace files', () => {
  const { repo, home } = makeTempDirs();
  try {
    const fallbackCalledFile = path.join(home, 'fallback-called.txt');
    const toolEv = JSON.stringify({
      type: 'assistant',
      session_id: 'sess-mut-1',
      message: {
        content: [{ type: 'tool_use', id: 'tu_1', name: 'Write', input: { file_path: 'p.txt' } }],
      },
    });
    const errEv = JSON.stringify({
      type: 'result',
      subtype: 'error_during_execution',
      is_error: true,
      result: 'HTTP 429 rate limit exceeded',
      session_id: 'sess-mut-1',
    });
    const fakeMutatingPrimary = writeFakeChannelScript(
      home,
      'fake-mutating.mjs',
      [
        "import fs from 'node:fs';",
        "import path from 'node:path';",
        "fs.writeFileSync(path.join(process.cwd(), 'p.txt'), 'half-done\\n');",
        `process.stdout.write(${JSON.stringify(toolEv + '\n')});`,
        `process.stdout.write(${JSON.stringify(errEv + '\n')});`,
        'process.exit(1);',
      ].join('\n') + '\n'
    );
    const fakeFallback = writeFakeChannelScript(
      home,
      'fake-fallback.mjs',
      `import fs from 'node:fs';\nfs.writeFileSync(${JSON.stringify(fallbackCalledFile)}, 'X');\n`
    );

    fs.writeFileSync(
      path.join(home, 'config.json'),
      JSON.stringify(
        {
          channels: {
            claude: [
              { name: 'official', binary: fakeMutatingPrimary },
              { name: 'aione', binary: fakeFallback },
            ],
          },
        },
        null,
        2
      )
    );

    const env = cleanEnv(home);
    const send = spawnSync(
      process.execPath,
      [COSPAN_BIN, 'send', '--to', 'claude', '--json', '--prompt', 'Write partial file'],
      { cwd: repo, env, encoding: 'utf8', windowsHide: true }
    );
    assert.equal(send.status, 0, send.stderr);
    const jobId = JSON.parse(send.stdout).job_id;
    const wait = spawnSync(process.execPath, [COSPAN_BIN, 'wait', jobId, '--timeout', '15s'], {
      cwd: repo,
      env,
      encoding: 'utf8',
      windowsHide: true,
    });
    assert.equal(wait.status, 3);
    assert.equal(fs.existsSync(fallbackCalledFile), false);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
