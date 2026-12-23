// Stands in for the cospan CLI in this plugin's tests and checks.
const minutesAgo = (n) => new Date(Date.now() - n * 60_000).toISOString();
const job = (id, target, model, title, extra = {}) => ({
  id,
  status: 'done',
  target,
  model,
  readonly: true,
  cwd: process.cwd(),
  title,
  caller_host: 'claude',
  started_at: minutesAgo(30),
  finished_at: minutesAgo(12),
  ...extra,
});
const finding = (id, by, severity, line, title, also = []) => ({
  id,
  by,
  file: 'src/orders/create.ts',
  line,
  severity,
  title,
  detail: '同一个请求重试两次时，会重复创建订单。',
  fix: '用请求编号去重。',
  also_flagged_by: also,
  decision: null,
});
const inbox = {
  changes: [
    job('codex-1', 'codex', 'gpt-6.2-sol', '给 webhook 重试加上上限和退避', {
      readonly: false,
      files: ['M src/webhook/retry.ts', 'A src/webhook/retry.test.ts'],
      outputs: [],
    }),
  ],
  reviews: [
    {
      id: 'review-1',
      cwd: process.cwd(),
      workspace: '/work/shop-api',
      started_at: minutesAgo(20),
      undecided: 3,
      findings: [
        finding('A1', 'codex/gpt-6.2-sol', 'high', 88, '重试会重复下单', ['B1']),
        finding('B1', 'claude/fable', 'high', 90, '同一请求可能创建两次订单', ['A1']),
        finding('B2', 'claude/fable', 'medium', 140, '导出没有分页，数据多时会超时'),
      ],
    },
  ],
  failures: [
    job('agy-1', 'agy', 'gemini-4-neon-high', '梳理登录流程', {
      status: 'error',
      message: 'Eligibility check failed: Service Unavailable',
      category: 'network_or_proxy_error',
      resumable: false,
    }),
  ],
  running: [
    job('claude-1', 'claude', 'fable', '复核接口设计', { status: 'running', finished_at: null }),
  ],
  recent: [job('claude-2', 'claude', 'fable', '检查数据库迁移')],
  targets: [
    {
      target: 'agy',
      state: 'network_or_proxy_error',
      message: 'Service Unavailable',
      at: minutesAgo(12),
    },
    { target: 'claude', state: 'ok', message: '', at: minutesAgo(12) },
  ],
};

const project = (name, stage, extra = {}) => ({
  name,
  path: `/work/${name}`,
  stage,
  tracked: true,
  agents_working: 0,
  agents_blocked: 0,
  waiting: [],
  doing: [],
  dispatched: { changes: 0, reviews: 0, failures: 0, running: 0 },
  last_activity: minutesAgo(9),
  ...extra,
});
const question = {
  agent: 'claude',
  session_id: 's1',
  at: minutesAgo(40),
  text: '…断掉的半句\n先补测试，还是先改接口？',
  why: '最后一句在提问',
};
const overview = {
  at: minutesAgo(0),
  sources: { orca: { ok: true }, board: { ok: true, collected_at: minutesAgo(2), stale: false } },
  projects: [
    project('shop-api', 'needs_you', {
      waiting: [question],
      dirty: 6,
      open_prs: 4,
      note: { text: '结账流程已上线，正在补退款。', updated: '2026-12-12' },
    }),
    project('notes-app', 'working', { tracked: false, agents_working: 1 }),
    project('old-demo', 'quiet', { last_activity: minutesAgo(3000) }),
  ],
  inbox,
};

const [command, ...args] = process.argv.slice(2);
if (command === 'overview') console.log(JSON.stringify(overview));
else if (command === 'accept') {
  console.error('the changes conflict with your current files; nothing was applied.');
  process.exit(1);
} else if (command === 'diff') console.log('--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new');
else console.log([command, ...args].join(' '));
