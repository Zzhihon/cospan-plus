import {
  Badge,
  Callout,
  Collapsible,
  Heading,
  Markdown,
  RelativeTime,
  Row,
  Stack,
  Text,
} from 'orca';
import type { Overview, Project, SessionFact } from './protocol';

const GROUPS = [
  { stage: 'needs_you', title: '等你' },
  { stage: 'working', title: '在跑' },
  { stage: 'stalled', title: '停住了' },
  { stage: 'recent', title: '今天动过' },
] as const;

/** Session text is cut from the end of a reply, so drop the broken first line. */
const tidy = (text: string): string =>
  text.startsWith('…') && text.includes('\n') ? text.slice(text.indexOf('\n') + 1) : text;

function describe(p: Project): string {
  const { changes, reviews, failures, running } = p.dispatched;
  const parts: [number | null | undefined, string][] = [
    [p.waiting.length + p.agents_blocked, '个会话等你'],
    [changes, '份改动待采纳'],
    [reviews, '份复核待判断'],
    [p.agents_working + running, '个在跑'],
    [failures, '个派发失败'],
    [p.dirty, '处未提交'],
    [p.open_prs, '个 PR 未合并'],
  ];
  const open = parts.filter(([n]) => n).map(([n, label]) => `${n} ${label}`);
  return open.join(' · ') || '没有未完成的事';
}

function SessionNote({ label, session }: { label: string; session: SessionFact }) {
  return (
    <Stack gap="xs">
      <Row gap="xs" wrap>
        <Badge tone={label === '等你回答' ? 'accent' : 'neutral'}>{label}</Badge>
        {session.agent ? (
          <Text muted size="xs">
            {session.agent}
          </Text>
        ) : null}
        {session.at ? <RelativeTime at={Date.parse(session.at)} muted /> : null}
      </Row>
      <Markdown content={tidy(session.text)} />
    </Stack>
  );
}

function ProjectRow({ project }: { project: Project }) {
  const { note, last_conclusion: conclusion } = project;
  return (
    <Collapsible title={project.name} description={describe(project)}>
      <Stack gap="sm">
        {project.last_activity ? (
          <Text muted size="xs">
            最近活动 <RelativeTime at={Date.parse(project.last_activity)} />
          </Text>
        ) : null}
        {project.waiting.map((s) => (
          <SessionNote key={s.session_id} label="等你回答" session={s} />
        ))}
        {project.doing.map((s) => (
          <SessionNote key={s.session_id} label="正在做" session={s} />
        ))}
        {conclusion && !project.waiting.length ? (
          <SessionNote
            label="最后结论"
            session={{ agent: '', session_id: 'last', at: conclusion.at, text: conclusion.text }}
          />
        ) : null}
        {note?.text ? (
          <Text muted size="xs">
            项目笔记（{note.updated}）：{note.text}
          </Text>
        ) : null}
        {project.tracked ? null : (
          <Text muted size="xs">
            不在 kg 看板的白名单里，只显示状态，不读对话内容。
          </Text>
        )}
      </Stack>
    </Collapsible>
  );
}

function Rows({ projects }: { projects: Project[] }) {
  return (
    <Stack gap="xs">
      {projects.map((p) => (
        <ProjectRow key={p.path ?? p.name} project={p} />
      ))}
    </Stack>
  );
}

export function Projects({ data }: { data: Overview }) {
  const { orca, board } = data.sources;
  const of = (stage: Project['stage']): Project[] => data.projects.filter((p) => p.stage === stage);
  const quiet = of('quiet');
  return (
    <Stack gap="md">
      {orca.ok && board.ok && !board.stale ? null : (
        <Callout tone="warning" title="数据不完整">
          {orca.ok ? null : <Text size="xs">读不到 Orca 的状态：{orca.error}</Text>}
          {board.ok ? null : <Text size="xs">读不到 kg 看板：{board.error}</Text>}
          {board.stale ? <Text size="xs">kg 看板有一阵没更新了</Text> : null}
        </Callout>
      )}
      {GROUPS.filter(({ stage }) => of(stage).length).map(({ stage, title }) => (
        <Stack key={stage} gap="xs">
          <Heading level={2}>
            {title} {of(stage).length}
          </Heading>
          <Rows projects={of(stage)} />
        </Stack>
      ))}
      {quiet.length ? (
        <Collapsible title={`更早 ${quiet.length}`}>
          <Rows projects={quiet} />
        </Collapsible>
      ) : null}
    </Stack>
  );
}
