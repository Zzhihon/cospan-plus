import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { assert, mockHost, mount, test } from 'orca/testing';
import * as panel from './panel';

const fake = fileURLToPath(new URL('./fake-cospan.mjs', import.meta.url));
const overview = JSON.parse(
  execFileSync(process.execPath, [fake, 'overview'], { encoding: 'utf8' })
);
const { inbox } = overview;

test('shows what waits, reports a refused accept, and sends decisions', async () => {
  const decisions: unknown[] = [];
  const host = mockHost({
    requests: {
      'overview.get': () => ({ overview, error: null }),
      'job.act': () => ({ ok: false, text: '有冲突，没有应用' }),
      'job.read': () => ({ ok: true, text: '-old\n+new' }),
      'finding.decide': (input) => {
        decisions.push(input);
        return { ok: true, text: '' };
      },
    },
  });
  const view = await mount(panel, { host, persisted: { plugin: { view: 'dispatches' } } });
  assert.ok(view.find({ text: '等你处理 3' }));
  await view.press({ text: '采纳' });
  assert.ok(view.find({ text: '有冲突，没有应用' }));
  await view.press({ text: '看差异' });
  assert.ok(view.find({ text: '收起差异' }));
  await view.toggle(view.findAll({ type: 'Collapsible' })[0]!);
  assert.ok(view.find({ text: 'B1 也指出此处' }));
  await view.press(view.findAll({ text: '说得对' })[0]!);
  assert.deepEqual(decisions, [
    { review: 'review-1', cwd: inbox.reviews[0].cwd, finding: 'A1', decision: 'accept' },
  ]);

  const cleared = { ...inbox, changes: [], reviews: [], failures: [], targets: [] };
  await view.post('overview.changed', { overview: { ...overview, inbox: cleared } });
  assert.ok(view.find({ text: '没有等你处理的派发' }));
  assert.deepEqual(view.errors, []);
  assert.deepEqual(view.warnings, []);
  assert.deepEqual(view.refusals, []);
  await view.unmount();
});

test('shows each project by what it needs, and why an untracked one says little', async () => {
  const host = mockHost({ requests: { 'overview.get': () => ({ overview, error: null }) } });
  const view = await mount(panel, { host });
  assert.ok(view.find({ text: '等你 1' }));
  assert.ok(view.find({ text: '在跑 1' }));
  await view.toggle(view.findAll({ type: 'Collapsible' })[0]!);
  assert.equal(view.find({ type: 'Markdown' })?.props.content, '先补测试，还是先改接口？');
  await view.toggle(view.findAll({ type: 'Collapsible' })[1]!);
  assert.ok(view.find({ text: '不在 kg 看板的白名单里，只显示状态，不读对话内容。' }));

  const board = { ok: false, error: 'ECONNREFUSED' };
  await view.post('overview.changed', {
    overview: { ...overview, sources: { ...overview.sources, board } },
  });
  assert.equal(view.find({ type: 'Callout' })?.props.title, '数据不完整');
  assert.deepEqual(view.errors, []);
  assert.deepEqual(view.warnings, []);
  await view.unmount();
});
