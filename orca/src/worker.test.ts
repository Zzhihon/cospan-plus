import { fileURLToPath } from 'node:url';
import { assert, mockHost, mountWorker, test } from 'orca/testing';
import * as main from './worker';

const cospanPath = fileURLToPath(new URL('./fake-cospan.mjs', import.meta.url));
const cwd = fileURLToPath(new URL('.', import.meta.url));

function host(hostId: string | null = 'local') {
  return mockHost({
    settings: { cospanPath, reviewers: 'codex,claude/fable' },
    results: {
      'statusBar.update': { ok: true },
      'workspace.readContext': {
        workspaceId: 'w1',
        branch: 'main',
        displayName: 'x',
        terminals: [],
      },
      'workspace.list': {
        workspaces: [
          { id: 'w1', kind: 'folder', name: 'x', path: cwd, branch: null, hostId, projectId: null },
        ],
        truncated: false,
      },
    },
  });
}

test('reads the overview, updates the status bar, and passes failures on', async () => {
  const orca = host();
  const worker = await mountWorker(main, { host: orca });
  const { overview, error } = await worker.request('overview.get');
  assert.equal(error, null);
  assert.equal(overview?.inbox.changes.length, 1);
  const status = orca.callsOf('statusBar.update').at(-1) as { text: string; tone: string };
  assert.equal(status.text, '4 等你 · 2 在跑');
  assert.equal(status.tone, 'warning');

  const accepted = await worker.request('job.act', { id: 'codex-1', cwd, action: 'accept' });
  assert.equal(accepted.ok, false);
  assert.match(accepted.text, /nothing was applied/);
  const gone = await worker.request('job.read', { id: 'x', cwd: '/no/such/dir', what: 'diff' });
  assert.match(gone.text, /目录已不存在/);
  await worker.deactivate();
});

test('starts a review of the focused local workspace with the configured reviewers', async () => {
  const local = await mountWorker(main, { host: host() });
  assert.deepEqual(await local.request('review.start'), {
    ok: true,
    text: 'review --by codex,claude/fable',
  });
  await local.deactivate();
  const remote = await mountWorker(main, { host: host('ssh:box') });
  assert.equal((await remote.request('review.start')).ok, false);
  await remote.deactivate();
});
