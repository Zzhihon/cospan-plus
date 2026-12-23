import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { COSPAN_BIN, FAKE_FILES } from '../helpers/paths.mjs';

test('acpx runs any ACP agent, returns only its last message, and reports failures', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cospan-acpx-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cwd = path.join(home, 'work');
  fs.mkdirSync(cwd);
  const cospan = (args, env = {}) => {
    const r = spawnSync(process.execPath, [COSPAN_BIN, ...args], {
      cwd,
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        COSPAN_HOME: home,
        COSPAN_CONFIG_DIR: home,
        COSPAN_DEPTH: '',
        ACPX_BIN: FAKE_FILES.acpx,
        ...env,
      },
    });
    return { code: r.status, out: r.stdout, err: r.stderr };
  };
  const send = ['send', '--to', 'acpx', '--wait', '--prompt', 'do it'];

  const ok = cospan([...send, '--model', 'opencode/some/model', '--readonly']);
  assert.equal(ok.code, 0, ok.err + ok.out);
  assert.match(ok.out, /--approve-reads .*--model some\/model opencode exec --file - prompt=true/);
  assert.doesNotMatch(ok.out, /Looking/);
  assert.match(cospan([...send, '--model', 'kimi']).out, /--approve-all/);

  assert.match(cospan(send).err, /needs an agent name/);
  assert.match(cospan([...send, '--model', 'kimi', '--effort', 'high']).err, /no common effort/);
  const refused = cospan([...send, '--model', 'kimi'], { FAKE_ACPX_STOP: 'refusal' });
  assert.equal(refused.code, 3);
  assert.match(refused.out, /refused the request/);
  const broken = cospan([...send, '--model', 'kimi'], { FAKE_ACPX_START_ERROR: '1' });
  assert.equal(broken.code, 3);
  assert.match(broken.out, /exited before initialize/);
  assert.match(
    cospan(['ask', '--to', 'acpx', '--model', 'pi', '--prompt', 'do it']).out,
    /pi exec/
  );
});
