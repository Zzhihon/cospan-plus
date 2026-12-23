import {
  atom,
  Callout,
  Heading,
  IconButton,
  plugin,
  read,
  Row,
  set,
  Stack,
  Tab,
  Tabs,
  Text,
  type PanelContext,
} from 'orca';
import { Dispatches } from './dispatches';
import { Projects } from './projects';
import { overview, problem } from './state';

const view = atom<string>('view', 'projects', { persist: 'plugin' });

async function load(): Promise<void> {
  const answer = await plugin.request('overview.get');
  if (answer.overview) set(overview, answer.overview);
  set(problem, answer.error);
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('overview.changed', (payload) => set(overview, payload.overview))
  );
  void load().catch((error) => set(problem, String(error)));
}

export default function Panel() {
  const data = read(overview);
  const inbox = data?.inbox;
  const waiting = inbox ? inbox.changes.length + inbox.reviews.length + inbox.failures.length : 0;
  return (
    <Stack gap="md">
      <Row justify="between">
        <Heading>总览</Heading>
        <IconButton icon="refresh" label="刷新" onPress={load} />
      </Row>
      {read(problem) ? (
        <Callout tone="danger" title="没有完成">
          <Text size="sm">{read(problem)}</Text>
        </Callout>
      ) : null}
      {data ? (
        <Tabs label="总览" value={read(view)} onChange={(value) => set(view, value)}>
          <Tab value="projects" label="项目">
            <Projects data={data} />
          </Tab>
          <Tab value="dispatches" label={waiting ? `派发 ${waiting}` : '派发'}>
            <Dispatches data={data.inbox} />
          </Tab>
        </Tabs>
      ) : null}
    </Stack>
  );
}
