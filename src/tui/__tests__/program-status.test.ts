import { Program, WizardStore } from '@tui/store';
import {
  programStatusOf,
  reportProgramStatus,
  type StatusView,
} from '@tui/program-status';
import { buildSession } from '@programs';
import type { TaskItem } from '@programs/types';
import { OutroKind } from '@shared/outro';
import { RunPhase } from '@shared/run-state';
import { TaskStatus } from '@shared/task-status';
import type { StatusReport, StatusTerminal } from '@utils/terminal-status';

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
  rest: Partial<Omit<StatusView, 'session'>> = {},
): StatusView => ({
  session: { ...buildSession({}), ...session },
  loginUrl: null,
  awaitingAnswer: null,
  programLabel: 'audit',
  tasks: [],
  statusMessages: [],
  router: { activeProgram: Program.PostHogIntegration },
  ...rest,
});

const root = (records: Map<string, StatusReport>) => records.get('');
const TITLE = 'PostHog Wizard · audit';

describe('programStatusOf', () => {
  it('is idle before the run starts, titled with the program', () => {
    expect(root(programStatusOf(view()))).toEqual({
      state: 'idle',
      app: 'posthog-wizard',
      title: TITLE,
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
      title: TITLE,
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

  it('is blocked on the login, a question, a notice or the connect screen', () => {
    expect(
      root(programStatusOf(view({}, { loginUrl: 'http://localhost/x' }))),
    ).toMatchObject({ state: 'blocked', kind: 'auth', title: TITLE });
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
    expect(
      root(
        programStatusOf(
          view({
            pendingConnect: { id: 'c', sources: [], indexUrl: 'http://x' },
          }),
        ),
      ),
    ).toMatchObject({
      state: 'blocked',
      kind: 'question',
      msg: 'Connect your data sources in PostHog',
    });
  });

  it('is blocked while an input on screen waits for an answer', () => {
    expect(
      root(
        programStatusOf(
          view(
            {},
            {
              awaitingAnswer: {
                kind: 'question',
                msg: 'Which app should we set up?',
              },
            },
          ),
        ),
      ),
    ).toEqual({
      state: 'blocked',
      kind: 'question',
      app: 'posthog-wizard',
      title: TITLE,
      msg: 'Which app should we set up?',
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
    ).toEqual({
      state: 'done',
      app: 'posthog-wizard',
      title: TITLE,
      msg: 'All set',
    });
    expect(
      root(
        programStatusOf(
          view({
            runPhase: RunPhase.Error,
            outroData: { kind: OutroKind.Error, message: 'Login failed' },
          }),
        ),
      ),
    ).toMatchObject({ state: 'error', msg: "PostHog isn't set up yet" });
  });

  it('shows the failure headline, never the raw diagnostic', () => {
    const report = root(
      programStatusOf(
        view({
          runPhase: RunPhase.Error,
          outroData: {
            kind: OutroKind.Error,
            message: 'Build failed: connect to db.internal:5432 refused',
          },
        }),
      ),
    );
    expect(report).toMatchObject({
      state: 'error',
      msg: "PostHog isn't set up yet",
    });
  });

  it('is idle, not failed, once cancelled or interrupted', () => {
    for (const outroData of [
      null,
      { kind: OutroKind.Cancel, message: 'Cancelled' },
    ]) {
      expect(
        root(programStatusOf(view({ runPhase: RunPhase.Error, outroData }))),
      ).toMatchObject({ state: 'idle' });
    }
  });

  it('drops a stale login once the run has failed', () => {
    expect(
      root(
        programStatusOf(
          view(
            {
              runPhase: RunPhase.Error,
              outroData: { kind: OutroKind.Error, message: 'Login failed' },
            },
            { loginUrl: 'http://localhost/x' },
          ),
        ),
      ),
    ).toMatchObject({ state: 'error' });
  });

  it('leaves out the prompt of a sensitive question', () => {
    const report = root(
      programStatusOf(
        view({
          runPhase: RunPhase.Running,
          pendingQuestion: {
            id: 'q',
            source: 'skill',
            questions: [
              {
                id: 'key',
                prompt: 'API key for https://posthog.internal.example',
                kind: 'text',
                sensitive: true,
              },
            ],
          },
        }),
      ),
    );
    expect(report).toMatchObject({ state: 'blocked', kind: 'question' });
    expect(report).not.toHaveProperty('msg', expect.anything());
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
    const calls: Array<StatusReport | string> = [];
    const terminal: StatusTerminal = {
      report: (r) => calls.push(r),
      setTitle: (t) => calls.push(`title:${t}`),
      saveTitle: () => calls.push('save'),
      restoreTitle: () => calls.push('restore'),
    };
    const stop = reportProgramStatus(store, terminal);
    const reports = () =>
      calls.filter((c): c is StatusReport => typeof c !== 'string');
    return { store, calls, reports, stop };
  };

  it('saves the window title, then sets it as the program changes', () => {
    const { store, calls } = start();
    expect(calls.slice(0, 2)).toEqual(['save', 'title:PostHog Wizard']);
    store.launch(buildSession({}), {}, 'audit');
    expect(calls.filter((c) => typeof c === 'string')).toEqual([
      'save',
      'title:PostHog Wizard',
      `title:${TITLE}`,
    ]);
  });

  it('reports only what changed', () => {
    const { store, reports } = start();
    expect(reports()).toEqual([
      { state: 'idle', app: 'posthog-wizard', title: 'PostHog Wizard' },
    ]);
    store.setLoginUrl(null);
    store.pushStatus('unrelated line');
    expect(reports()).toHaveLength(1);
    store.setRunPhase(RunPhase.Running);
    expect(reports().at(-1)).toMatchObject({ state: 'working' });
    expect(reports()).toHaveLength(2);
  });

  it('reports an input waiting for an answer', () => {
    const { store, reports } = start();
    store.setAwaitingAnswer({ kind: 'question', msg: 'Pick an app' });
    expect(reports().at(-1)).toMatchObject({
      state: 'blocked',
      kind: 'question',
      msg: 'Pick an app',
    });
    store.setAwaitingAnswer(null);
    expect(reports().at(-1)).toMatchObject({ state: 'idle' });
  });

  it('clears a task record that is no longer shown', () => {
    const { store, reports } = start();
    store.setTasks([task('run:1', TaskStatus.InProgress)]);
    const id = (reports().at(-1) as { id: string }).id;
    store.setTasks([]);
    expect(reports().at(-1)).toEqual({ state: 'clear', id });
  });

  it('keeps a finished result at exit, even with a picker open', () => {
    const { store, calls, stop } = start();
    store.setTasks([task('run:1', TaskStatus.Completed)]);
    store.setRunPhase(RunPhase.Running);
    store.setRunPhase(RunPhase.Completed);
    store.setAwaitingAnswer({ kind: 'question', msg: 'Install the MCP?' });
    stop();
    expect(calls.slice(-3)).toEqual([
      expect.objectContaining({ state: 'done' }),
      { state: 'clear', id: 'tasks' },
      'restore',
    ]);
  });

  it('clears everything on Ctrl+C, which marks a running run as failed', () => {
    const { store, calls, stop } = start();
    store.setRunPhase(RunPhase.Running);
    store.setRunPhase(RunPhase.Error);
    stop();
    expect(calls.slice(-2)).toEqual([{ state: 'clear' }, 'restore']);
  });

  it('clears everything when the run is interrupted', () => {
    const { store, calls, stop } = start();
    store.setRunPhase(RunPhase.Running);
    stop();
    stop();
    expect(calls.slice(-2)).toEqual([{ state: 'clear' }, 'restore']);
    expect(calls.filter((c) => c === 'restore')).toHaveLength(1);
  });
});
