import { WizardStore } from '@tui/store';
import { programStatusOf, reportProgramStatus } from '@tui/program-status';
import { buildSession } from '@programs';
import type { TaskItem } from '@programs/types';
import { OutroKind } from '@shared/outro';
import { RunPhase } from '@shared/run-state';
import { TaskStatus } from '@shared/task-status';
import type { StatusReport } from '@utils/terminal-status';

vi.mock('@utils/analytics.js', () => ({
  analytics: {
    capture: vi.fn(),
    wizardCapture: vi.fn(),
    setTag: vi.fn(),
    shutdown: vi.fn().mockResolvedValue(undefined),
  },
  sessionProperties: vi.fn(() => ({})),
}));

const task = (id: string, status: TaskStatus, label = id): TaskItem => ({
  id,
  label,
  activeForm: `Doing ${label}`,
  status,
  done: status === TaskStatus.Completed,
});

const view = (
  session: Partial<ReturnType<typeof buildSession>> = {},
  rest: Partial<{
    loginUrl: string | null;
    tasks: TaskItem[];
    statusMessages: string[];
  }> = {},
) => ({
  session: { ...buildSession({}), ...session },
  loginUrl: null,
  tasks: [],
  statusMessages: [],
  ...rest,
});

const root = (records: Map<string, StatusReport>) => records.get('');

describe('programStatusOf', () => {
  it('is idle before the run starts', () => {
    expect(root(programStatusOf(view()))).toEqual({
      state: 'idle',
      app: 'posthog-wizard',
    });
  });

  it('is working with the share of finished tasks and the active one', () => {
    const records = programStatusOf(
      view(
        { runPhase: RunPhase.Running },
        {
          tasks: [
            task('a', TaskStatus.Completed),
            task('b', TaskStatus.InProgress),
            task('c', TaskStatus.Pending),
            task('d', TaskStatus.Skipped),
          ],
        },
      ),
    );
    expect(root(records)).toEqual({
      state: 'working',
      app: 'posthog-wizard',
      progress: 50,
      msg: 'Doing b',
    });
  });

  it('is working with the latest status line when no task is active', () => {
    const records = programStatusOf(
      view(
        { runPhase: RunPhase.Running },
        {
          tasks: [task('a', TaskStatus.Pending)],
          statusMessages: ['Agent initialized', 'Auditing the integration'],
        },
      ),
    );
    expect(root(records)).toMatchObject({
      state: 'working',
      progress: 0,
      msg: 'Auditing the integration',
    });
  });

  it('is blocked on the login, a question or a notice', () => {
    expect(
      root(programStatusOf(view({}, { loginUrl: 'http://localhost/x' }))),
    ).toMatchObject({ state: 'blocked', kind: 'auth' });
    expect(
      root(
        programStatusOf(
          view({
            runPhase: RunPhase.Running,
            pendingQuestion: {
              id: 'q',
              source: 'skill',
              questions: [{ id: 'a', prompt: 'Which store?', kind: 'text' }],
            },
          }),
        ),
      ),
    ).toMatchObject({
      state: 'blocked',
      kind: 'question',
      msg: 'Which store?',
    });
    expect(
      root(
        programStatusOf(
          view({
            taskNotice: {
              title: 'Connect your warehouse',
              body: [],
              confirmLabel: 'Yes',
              cancelLabel: 'No',
              prompt: 'Continue?',
            },
          }),
        ),
      ),
    ).toMatchObject({
      state: 'blocked',
      kind: 'permission',
      msg: 'Connect your warehouse',
    });
  });

  it('ends done or error with the outro headline', () => {
    expect(
      root(
        programStatusOf(
          view({
            runPhase: RunPhase.Completed,
            outroData: { kind: OutroKind.Success, message: 'All set' },
          }),
        ),
      ),
    ).toEqual({ state: 'done', app: 'posthog-wizard', msg: 'All set' });
    expect(
      root(
        programStatusOf(
          view({
            runPhase: RunPhase.Error,
            outroData: { kind: OutroKind.Error, message: 'Login failed' },
          }),
        ),
      ),
    ).toEqual({ state: 'error', app: 'posthog-wizard', msg: 'Login failed' });
  });

  it('adds a child record per started task', () => {
    const tasks = [
      task('run:1', TaskStatus.InProgress, 'Install the SDK'),
      task('run:2', TaskStatus.Completed, 'Capture events'),
      task('run:3', TaskStatus.Failed, 'Build a dashboard'),
      task('run:4', TaskStatus.Pending, 'Not yet'),
      task('run:5', TaskStatus.Skipped, 'Not needed'),
    ];
    const children = [
      ...programStatusOf(
        view({ runPhase: RunPhase.Running }, { tasks }),
      ).values(),
    ].slice(1);
    expect(children.map((r) => [r.state, 'title' in r && r.title])).toEqual([
      ['working', 'Install the SDK'],
      ['done', 'Capture events'],
      ['error', 'Build a dashboard'],
    ]);
    for (const child of children) {
      expect(child.id).toMatch(/^tasks\/[0-9a-f]{12}$/);
    }
  });

  it('keys a task without an id by its label', () => {
    const noId = { ...task('x', TaskStatus.InProgress, 'Read'), id: undefined };
    const [, child] = programStatusOf(
      view({ runPhase: RunPhase.Running }, { tasks: [noId] }),
    ).values();
    expect(child).toMatchObject({ state: 'working', title: 'Read' });
    expect(child.id).toMatch(/^tasks\/[0-9a-f]{12}$/);
  });
});

describe('reportProgramStatus', () => {
  const start = () => {
    const store = new WizardStore();
    const reports: StatusReport[] = [];
    const stop = reportProgramStatus(store, (r) => reports.push(r));
    return { store, reports, stop };
  };

  it('reports only what changed', () => {
    const { store, reports } = start();
    expect(reports).toEqual([{ state: 'idle', app: 'posthog-wizard' }]);
    store.setLoginUrl(null);
    store.pushStatus('unrelated line');
    expect(reports).toHaveLength(1);
    store.setRunPhase(RunPhase.Running);
    expect(reports.at(-1)).toMatchObject({ state: 'working' });
    expect(reports).toHaveLength(2);
  });

  it('clears a task record that is no longer shown', () => {
    const { store, reports } = start();
    store.setTasks([task('run:1', TaskStatus.InProgress)]);
    const id = (reports.at(-1) as { id: string }).id;
    store.setTasks([]);
    expect(reports.at(-1)).toEqual({ state: 'clear', id });
  });

  it('keeps a finished result at exit and drops the task records', () => {
    const { store, reports, stop } = start();
    store.setTasks([task('run:1', TaskStatus.Completed)]);
    store.setRunPhase(RunPhase.Running);
    store.setRunPhase(RunPhase.Completed);
    stop();
    expect(reports.at(-1)).toEqual({ state: 'clear', id: 'tasks' });
    expect(reports.at(-2)).toMatchObject({ state: 'done' });
  });

  it('clears everything when the run is interrupted', () => {
    const { store, reports, stop } = start();
    store.setRunPhase(RunPhase.Running);
    stop();
    stop();
    expect(reports.at(-1)).toEqual({ state: 'clear' });
    expect(reports.filter((r) => r.state === 'clear')).toHaveLength(1);
  });
});
