import {
  atom,
  Badge,
  Button,
  Callout,
  Card,
  CodeView,
  Collapsible,
  EmptyState,
  Heading,
  List,
  ListItem,
  Markdown,
  plugin,
  read,
  RelativeTime,
  Row,
  set,
  Stack,
  Text,
} from 'orca';
import type { Change, Failure, Finding, Inbox, Job, Review } from './protocol';
import { busy, perform } from './state';

/** The one job whose diff or report is open. */
const opened = atom<{ id: string; what: 'diff' | 'result'; text: string } | null>(null);

const SEVERITY = {
  high: { label: '严重', tone: 'danger' },
  medium: { label: '中等', tone: 'warning' },
  low: { label: '轻微', tone: 'neutral' },
} as const;

const CATEGORY: Record<string, string> = {
  auth_or_quota_error: '登录或额度',
  network_or_proxy_error: '网络或代理',
  launch_error: '没有启动',
};

function act(job: Job, action: 'accept' | 'reject' | 'restart' | 'dismiss'): Promise<void> {
  return perform(job.id, () => plugin.request('job.act', { id: job.id, cwd: job.cwd, action }));
}

function toggleText(job: Job, what: 'diff' | 'result'): Promise<void> | void {
  if (read(opened)?.id === job.id) return set(opened, null);
  return perform(job.id, async () => {
    const outcome = await plugin.request('job.read', { id: job.id, cwd: job.cwd, what });
    if (outcome.ok) set(opened, { id: job.id, what, text: outcome.text });
    return outcome;
  });
}

const folder = (path: string): string => path.split('/').filter(Boolean).at(-1) ?? path;
/** A prompt's first sentence: prompts are often whole briefs. */
const brief = (title: string): string => {
  const first = (title.split(/(?<=[。！？!?])|\. |\n/u)[0] ?? title).trim();
  return first.length > 60 ? `${first.slice(0, 60)}…` : first;
};
const model = (job: Job): string => (job.model ? `${job.target}/${job.model}` : job.target);

function Meta({ job }: { job: Job }) {
  const from = job.caller_host ? `${job.caller_host} → ` : '';
  return (
    <Text muted size="xs">
      {from}
      {model(job)} · {folder(job.cwd)} ·{' '}
      <RelativeTime at={Date.parse(job.finished_at ?? job.started_at)} />
    </Text>
  );
}

function OpenedText({ job }: { job: Job }) {
  const open = read(opened);
  if (open?.id !== job.id) return null;
  return open.what === 'diff' ? (
    <CodeView code={open.text} language="diff" label="差异" maxHeight="lg" />
  ) : (
    <Markdown content={open.text.slice(0, 16_000)} />
  );
}

function ChangeCard({ job }: { job: Change }) {
  const waiting = read(busy) !== null;
  return (
    <Card title={brief(job.title)}>
      <Stack gap="sm">
        <Meta job={job} />
        <Text size="xs">
          改了 {job.files.length + job.outputs.length} 个文件，还没有应用到你的目录
        </Text>
        <Row gap="xs" wrap>
          <Button size="sm" disabled={waiting} onPress={() => act(job, 'accept')}>
            采纳
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={waiting}
            onPress={() => toggleText(job, 'diff')}
          >
            {read(opened)?.id === job.id ? '收起差异' : '看差异'}
          </Button>
          <Button size="sm" variant="ghost" disabled={waiting} onPress={() => act(job, 'reject')}>
            驳回
          </Button>
        </Row>
        <OpenedText job={job} />
      </Stack>
    </Card>
  );
}

function FindingRow({ review, finding }: { review: Review; finding: Finding }) {
  const severity = SEVERITY[finding.severity];
  const place = finding.file ? `${finding.file}${finding.line ? `:${finding.line}` : ''}` : '';
  const decide = (decision: 'accept' | 'reject') => (): Promise<void> =>
    perform(review.id, () =>
      plugin.request('finding.decide', {
        review: review.id,
        cwd: review.cwd,
        finding: finding.id,
        decision,
      })
    );
  return (
    <Collapsible title={`${finding.id} ${finding.title}`} description={place}>
      <Stack gap="xs">
        <Row gap="xs" wrap>
          <Badge tone={severity.tone}>{severity.label}</Badge>
          <Badge tone={finding.also_flagged_by.length ? 'success' : 'neutral'}>
            {finding.also_flagged_by.length
              ? `${finding.also_flagged_by.join('、')} 也指出此处`
              : '只有一方指出'}
          </Badge>
          <Text muted size="xs">
            {finding.by}
          </Text>
        </Row>
        <Text size="sm">{finding.detail}</Text>
        {finding.fix ? (
          <Text muted size="sm">
            建议：{finding.fix}
          </Text>
        ) : null}
        <Row gap="xs">
          <Button size="sm" disabled={read(busy) !== null} onPress={decide('accept')}>
            说得对
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={read(busy) !== null}
            onPress={decide('reject')}
          >
            不成立
          </Button>
        </Row>
      </Stack>
    </Collapsible>
  );
}

function ReviewCard({ review }: { review: Review }) {
  const open = review.findings.filter((f) => !f.decision);
  return (
    <Card title={`复核 ${folder(review.workspace)}`} description={`${open.length} 条结论待判断`}>
      <Stack gap="sm">
        {open.map((finding) => (
          <FindingRow key={finding.id} review={review} finding={finding} />
        ))}
      </Stack>
    </Card>
  );
}

function FailureCard({ job }: { job: Failure }) {
  const waiting = read(busy) !== null;
  return (
    <Card title={brief(job.title)}>
      <Stack gap="sm">
        <Meta job={job} />
        <Row gap="xs" wrap>
          <Badge tone="danger">{job.resumable ? '超时' : '失败'}</Badge>
          {job.category ? <Badge>{CATEGORY[job.category] ?? job.category}</Badge> : null}
        </Row>
        <Text size="xs">{job.message}</Text>
        <Row gap="xs">
          <Button
            size="sm"
            variant="outline"
            disabled={waiting}
            onPress={() => act(job, 'restart')}
          >
            重新运行
          </Button>
          <Button size="sm" variant="ghost" disabled={waiting} onPress={() => act(job, 'dismiss')}>
            忽略
          </Button>
        </Row>
      </Stack>
    </Card>
  );
}

export function Dispatches({ data }: { data: Inbox }) {
  const waiting = data.changes.length + data.reviews.length + data.failures.length;
  const down = data.targets.filter((t) => t.state !== 'ok');
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading level={2}>等你处理 {waiting}</Heading>
        <Button
          size="sm"
          icon="search"
          disabled={read(busy) !== null}
          onPress={() => perform('review', () => plugin.request('review.start'))}
        >
          复核当前改动
        </Button>
      </Row>
      {down.length ? (
        <Callout tone="warning" title={`最近一次不可用：${down.map((t) => t.target).join('、')}`}>
          {down.map((t) => (
            <Text key={t.target} size="xs">
              {t.target}：{t.message}
            </Text>
          ))}
        </Callout>
      ) : null}
      {waiting === 0 ? <EmptyState title="没有等你处理的派发" icon="check" /> : null}
      {data.changes.map((job) => (
        <ChangeCard key={job.id} job={job} />
      ))}
      {data.reviews.map((review) => (
        <ReviewCard key={review.id} review={review} />
      ))}
      {data.failures.map((job) => (
        <FailureCard key={job.id} job={job} />
      ))}
      <Heading level={2}>进行中 {data.running.length}</Heading>
      {data.running.length ? (
        <List label="进行中">
          {data.running.map((job) => (
            <ListItem key={job.id} title={brief(job.title)} icon="play">
              <Meta job={job} />
            </ListItem>
          ))}
        </List>
      ) : null}
      <Collapsible title={`已完成 ${data.recent.length}`}>
        <Stack gap="sm">
          {data.recent.map((job) => (
            <Stack key={job.id} gap="xs">
              <Text size="sm" truncate>
                {brief(job.title)}
              </Text>
              <Row justify="between">
                <Meta job={job} />
                <Button size="sm" variant="ghost" onPress={() => toggleText(job, 'result')}>
                  {read(opened)?.id === job.id ? '收起' : '看报告'}
                </Button>
              </Row>
              <OpenedText job={job} />
            </Stack>
          ))}
        </Stack>
      </Collapsible>
    </Stack>
  );
}
