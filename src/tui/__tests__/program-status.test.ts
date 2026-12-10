import { Program, WizardStore } from '@tui/store';
import { initialTuiState } from '@tui/tui-state';
import {
  programStatusOf,
  reportProgramStatus,
  type StatusView,
} from '@tui/program-status';
import { buildSession } from '@programs';
import type { TaskItem } from '@programs/types';
import { OutroKind } from '@shared/outro';
import { McpOutcome, RunPhase } from '@shared/run-state';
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
  ...initialTuiState({}, 'audit'),
  session: { ...buildSession({}), ...session },
  loginUrl: null,
  awaitingAnswer: null,
  programLabel: 'audit',
  tasks: [],
  statusMessages: [],
  router: { activeProgram: Program.PostHogIntegration },
  exitRequest: null,
  ...rest,
});

const root = (records: Map<string, StatusReport>) => records.get('');
const TITLE = 'PostHog Wizard · audit';

describe('programStatusOf', () => {
  it('is working with the share of finished tasks and the active one, else the latest status line', () => {
    const tasks = [
      task('a', TaskStatus.Completed),
      task('b', TaskStatus.InProgress),
      task('c', TaskStatus.Pending),
      task('d', TaskStatus.Skipped),
    ];
    expect(
      root(programStatusOf(view({ runPhase: RunPhase.Running }, { tasks }))),
    ).toMatchObject({
      state: 'working',
      title: TITLE,
      progress: 50,
      msg: 'Doing b',
    });
    expect(
      root(
        programStatusOf(
          view(
            { runPhase: RunPhase.Running },
            {
              tasks: [task('a', TaskStatus.Pending)],
              statusMessages: ['Agent initialized', 'Auditing the integration'],
            },
          ),
        ),
      ),
    ).toMatchObject({
      state: 'working',
      progress: 0,
      msg: 'Auditing the integration',
    });
  });

  it('is blocked on the login, a question, a notice, the connect screen or an input', () => {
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
    expect(
      root(
        programStatusOf(
          view({}, { awaitingAnswer: { kind: 'question', msg: 'Which app?' } }),
        ),
      ),
    ).toMatchObject({ state: 'blocked', kind: 'question', msg: 'Which app?' });
  });

  it('ends done with the outro message, or error with the failure headline and never the raw diagnostic', () => {
    expect(
      root(
        programStatusOf(
          view({
            runPhase: RunPhase.Completed,
            outroData: { kind: OutroKind.Success, message: 'All set' },
          }),
        ),
      ),
    ).toMatchObject({ state: 'done', title: TITLE, msg: 'All set' });
    expect(
      root(
        programStatusOf(
          view({
            runPhase: RunPhase.Error,
            outroData: {
              kind: OutroKind.Error,
              message: 'Build failed: connect to db.internal:5432 refused',
            },
          }),
        ),
      ),
    ).toMatchObject({ state: 'error', msg: "PostHog isn't set up yet" });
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
      { ...task('x', TaskStatus.Failed, 'Build a dashboard'), id: undefined },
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
  });

  it('never relays a status history line as a tool message, and shows its error outro as error', () => {
    const tool = (outroData: { kind: OutroKind; message: string } | null) =>
      root(
        programStatusOf(
          view(
            { outroData },
            {
              router: { activeProgram: 'posthog-doctor' },
              statusMessages: ['Authorization failed: the server says visit x'],
            },
          ),
        ),
      );
    expect(tool(null)).toMatchObject({ state: 'working' });
    expect(tool(null)).not.toHaveProperty('msg', expect.anything());
    expect(
      tool({ kind: OutroKind.Error, message: 'Authorization failed' }),
    ).toMatchObject({ state: 'error' });
  });

  it('shows a tool working until it exits, then done, or error on a failure', () => {
    const tool = (
      exitRequest: number | null,
      outroData: { kind: OutroKind; message: string } | null = null,
    ) =>
      root(
        programStatusOf(
          view(
            { outroData },
            { router: { activeProgram: 'posthog-doctor' }, exitRequest },
          ),
        ),
      )?.state;
    expect(tool(null)).toBe('working');
    expect(tool(0, { kind: OutroKind.Success, message: 'No issues' })).toBe(
      'done',
    );
    expect(tool(1)).toBe('error');
    expect(tool(0, { kind: OutroKind.Error, message: 'No project' })).toBe(
      'error',
    );
    expect(tool(0, { kind: OutroKind.Cancel, message: 'Cancelled' })).toBe(
      'idle',
    );
    // Cancelled at the intro: exit 0 with nothing done.
    expect(tool(0)).toBe('idle');
  });
});

describe('reportProgramStatus', () => {
  const start = (program?: string) => {
    const store = new WizardStore(program);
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

  it.each([
    {
      end: 'done',
      finish: (store: WizardStore) => {
        store.setOutroData({ kind: OutroKind.Success, message: 'All set' });
        store.setRunPhase(RunPhase.Completed);
      },
    },
    {
      end: 'error',
      finish: (store: WizardStore) =>
        store.showOutroError({ kind: OutroKind.Error, message: 'Boom' }),
    },
  ])('reports a whole run that ends $end, in order', ({ end, finish }) => {
    const { store, calls, reports, stop } = start();
    store.setRunPhase(RunPhase.Running);
    store.pushStatus('Reading the project');
    store.setAwaitingAnswer({ kind: 'question', msg: 'Pick an app' });
    store.setAwaitingAnswer(null);
    finish(store);
    store.setAwaitingAnswer({ kind: 'question', msg: 'Install the MCP?' });
    stop();
    expect(reports().map((r) => r.state)).toEqual([
      'idle',
      'working',
      'working',
      'blocked',
      'working',
      end,
      end,
      'clear',
    ]);
    expect(reports().at(-1)).toEqual({ state: 'clear', id: 'tasks' });
    expect(calls[0]).toBe('save');
    expect(calls.at(-1)).toBe('restore');
  });

  it('keeps a failed MCP removal as error at exit', () => {
    const { store, reports, stop } = start('mcp-remove');
    store.setMcpComplete(McpOutcome.Failed);
    store.requestExit(0);
    stop();
    expect(reports().at(-2)).toMatchObject({ state: 'error' });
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

  it.each([
    ['Ctrl+C, which marks a running run as failed', RunPhase.Error],
    ['an interrupted run', RunPhase.Running],
  ])('clears everything on %s', (_, phase) => {
    const { store, calls, stop } = start();
    store.setRunPhase(RunPhase.Running);
    store.setRunPhase(phase);
    stop();
    stop();
    expect(calls.slice(-2)).toEqual([{ state: 'clear' }, 'restore']);
    expect(calls.filter((c) => c === 'restore')).toHaveLength(1);
  });
});
