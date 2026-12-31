import { TaskStreamPush } from '../task-stream-push';
import { StreamEvent, StreamTaskStatus } from '../types';
import type {
  DiscoveryReport,
  DiscoveryReportPayload,
  TaskStreamDestination,
  TaskStreamUpdate,
} from '../types';
import type { SessionStore } from '../../session-store';
import type { TaskItem } from '@services/session/session-store';
import { TaskStatus } from '@shared/task-status';
import { RunPhase } from '@shared/run-state';
import { type PendingConnect, type PendingQuestion } from '@agent/types';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EVENT_PLAN_FILE } from '@shared/constants';

type Listener = () => void;

interface MockStoreState {
  runPhase: RunPhase;
  skillId: string | null;
  tasks: TaskItem[];
  eventPlan: unknown[];
  handoffText?: string | null;
  installDir?: string;
  pendingQuestion?: PendingQuestion | null;
  pendingConnect?: PendingConnect | null;
  discoveryReport?: DiscoveryReport | null;
}

function createMockStore(overrides: Partial<MockStoreState> = {}) {
  const listeners: Listener[] = [];
  const state: MockStoreState = {
    runPhase: RunPhase.Idle,
    skillId: 'test-skill',
    tasks: [],
    eventPlan: [],
    handoffText: null,
    ...overrides,
  };

  const frameworkContext: Record<string, unknown> = {};

  const store = {
    get session() {
      return {
        runPhase: state.runPhase,
        skillId: state.skillId,
        outroData: null,
        installDir: state.installDir,
        pendingQuestion: state.pendingQuestion ?? null,
        pendingConnect: state.pendingConnect ?? null,
        discoveryReport: state.discoveryReport ?? null,
        frameworkContext,
      };
    },
    setFrameworkContext(key: string, value: unknown) {
      frameworkContext[key] = value;
      for (const cb of listeners) cb();
    },
    get tasks() {
      return state.tasks;
    },
    get eventPlan() {
      return state.eventPlan;
    },
    get handoffText() {
      return state.handoffText ?? null;
    },
    setEventPlan(eventPlan: unknown[]) {
      state.eventPlan = eventPlan;
      for (const cb of listeners) cb();
    },
    setHandoffText(text: string) {
      state.handoffText = text;
      for (const cb of listeners) cb();
    },
    subscribe(cb: Listener) {
      listeners.push(cb);
      return () => {
        const i = listeners.indexOf(cb);
        if (i >= 0) listeners.splice(i, 1);
      };
    },
    _emit() {
      for (const cb of listeners) cb();
    },
    _set(patch: Partial<MockStoreState>) {
      Object.assign(state, patch);
    },
    _setAndEmit(patch: Partial<MockStoreState>) {
      Object.assign(state, patch);
      for (const cb of listeners) cb();
    },
    _listenerCount() {
      return listeners.length;
    },
  };

  return store as typeof store & SessionStore;
}

function createMockDestination(name = 'test'): TaskStreamDestination & {
  calls: Array<[StreamEvent, TaskStreamUpdate]>;
} {
  const calls: Array<[StreamEvent, TaskStreamUpdate]> = [];
  return {
    name,
    calls,
    send: vi.fn((event: StreamEvent, payload: TaskStreamUpdate) => {
      calls.push([event, payload]);
      return Promise.resolve();
    }),
  };
}

function createPush(
  store: ReturnType<typeof createMockStore>,
  opts: {
    dest?: ReturnType<typeof createMockDestination>;
    enabled?: boolean;
    eventPlanPath?: string;
    auditChecks?: () => unknown;
  } = {},
) {
  const dest = opts.dest ?? createMockDestination();
  const push = new TaskStreamPush({
    store,
    programId: 'test-program',
    destinations: [dest],
    eventPlanPath: opts.eventPlanPath,
    auditChecks: opts.auditChecks,
    enabled: opts.enabled,
  });
  return { push, dest };
}

describe('TaskStreamPush', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // ── Existing event-sequencing behaviour ────────────────────────

  it('populates the event plan when destination delivery is disabled', async () => {
    const installDir = mkdtempSync(join(tmpdir(), 'wizard-headless-plan-'));
    const eventPlanPath = join(installDir, EVENT_PLAN_FILE);
    const store = createMockStore({ installDir });
    const { push, dest } = createPush(store, {
      enabled: false,
      eventPlanPath,
    });

    push.attach();
    writeFileSync(
      eventPlanPath,
      JSON.stringify([{ event_name: 'created_workspace' }]),
    );
    await push.shutdown(2000);

    expect(store.eventPlan).toEqual([
      { name: 'created_workspace', description: '' },
    ]);
    expect(dest.calls).toHaveLength(0);

    rmSync(installDir, { recursive: true, force: true });
  });

  it('does not inspect event-plan artifacts unless explicitly configured', () => {
    const installDir = mkdtempSync(join(tmpdir(), 'wizard-unrelated-plan-'));
    writeFileSync(
      join(installDir, EVENT_PLAN_FILE),
      JSON.stringify([{ event_name: 'stale_event' }]),
    );
    const store = createMockStore({ installDir });
    const { push } = createPush(store);

    push.attach();

    expect(store.eventPlan).toEqual([]);

    push.detach();
    rmSync(installDir, { recursive: true, force: true });
  });

  describe('event ordering (imperative push)', () => {
    it('first push sends CREATE', async () => {
      const store = createMockStore();
      const { push, dest } = createPush(store);

      await push.push();

      expect(dest.calls).toHaveLength(1);
      expect(dest.calls[0][0]).toBe(StreamEvent.Create);
    });

    it('subsequent pushes send UPDATE', async () => {
      const store = createMockStore();
      const { push, dest } = createPush(store);

      await push.push();
      await push.push();
      await push.push();

      expect(dest.calls.map(([ev]) => ev)).toEqual([
        StreamEvent.Create,
        StreamEvent.Update,
        StreamEvent.Update,
      ]);
    });

    it('sends COMPLETE when runPhase is completed', async () => {
      const store = createMockStore();
      const { push, dest } = createPush(store);

      await push.push();
      store._set({ runPhase: RunPhase.Completed });
      await push.push();

      expect(dest.calls.map(([ev]) => ev)).toEqual([
        StreamEvent.Create,
        StreamEvent.Complete,
      ]);
    });

    it('sends ERROR when runPhase is error', async () => {
      const store = createMockStore();
      const { push, dest } = createPush(store);

      await push.push();
      store._set({ runPhase: RunPhase.Error });
      await push.push();

      expect(dest.calls[1][0]).toBe(StreamEvent.Error);
    });

    it('first push with terminal phase sends CREATE then COMPLETE on next', async () => {
      const store = createMockStore({ runPhase: RunPhase.Completed });
      const { push, dest } = createPush(store);

      await push.push();
      await push.push();

      expect(dest.calls.map(([ev]) => ev)).toEqual([
        StreamEvent.Create,
        StreamEvent.Complete,
      ]);
    });
  });

  describe('payload contents', () => {
    it('session_id is correctly formed', async () => {
      const store = createMockStore();
      const { push, dest } = createPush(store);

      await push.push();

      const payload = dest.calls[0][1];
      expect(payload.workflow_id).toBe('test-program');
      expect(payload.skill_id).toBe('test-skill');
      expect(payload.session_id).toMatch(
        /^test-program-test-skill-\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/,
      );
    });

    it('wraps eventPlan in { events: [...] } so the backend accepts it as a dict', async () => {
      const plan = [{ name: 'signup', description: 'User signs up' }];
      const store = createMockStore({ eventPlan: plan });
      const { push, dest } = createPush(store);

      await push.push();

      expect(dest.calls[0][1].event_plan).toEqual({ events: plan });
    });

    it('appends one task row per audit area, after the program rows', async () => {
      const checks = [
        {
          id: 'sdk-installed',
          area: 'Installation',
          label: 'SDK installed',
          status: 'pass',
          file: 'src/app.tsx:3',
          details: 'quotes the user code',
        },
        {
          id: 'init-correct',
          area: 'Installation',
          label: 'init correct',
          status: 'pending',
        },
        {
          id: 'write-report',
          area: 'Write report',
          label: 'report',
          status: 'pending',
        },
      ];
      const store = createMockStore({
        tasks: [
          { label: 'Welcome', status: TaskStatus.Completed, done: true },
          { label: 'Running', status: TaskStatus.InProgress, done: false },
        ],
      });
      const { push, dest } = createPush(store, { auditChecks: () => checks });

      await push.push();

      const payload = dest.calls.at(-1)?.[1];
      expect(payload?.tasks).toEqual([
        { id: '0', title: 'Welcome', status: StreamTaskStatus.Completed },
        { id: '1', title: 'Running', status: StreamTaskStatus.InProgress },
        { id: '2', title: 'Installation', status: StreamTaskStatus.InProgress },
        { id: '3', title: 'Write report', status: StreamTaskStatus.Pending },
      ]);
      // The check labels, files, and details stay on the machine.
      expect(JSON.stringify(payload)).not.toContain('SDK installed');
      expect(JSON.stringify(payload)).not.toContain('src/app.tsx');
      expect(JSON.stringify(payload)).not.toContain('quotes the user code');
    });

    it('sends no area rows for a program without a ledger', async () => {
      const store = createMockStore();
      const { push, dest } = createPush(store);

      await push.push();

      expect(dest.calls[0][1].tasks).toEqual([]);
    });

    it('omits eventPlan when empty', async () => {
      const store = createMockStore({ eventPlan: [] });
      const { push, dest } = createPush(store);

      await push.push();

      expect(dest.calls[0][1].event_plan).toBeUndefined();
    });

    it('carries handoff_text once captured, omits it before', async () => {
      // The backend keeps the field sticky per session, but only if pushes
      // after capture actually carry it — dropping it here would leave the
      // app with no doc for the rest of the run.
      const store = createMockStore();
      const { push, dest } = createPush(store);

      await push.push();
      expect(dest.calls[0][1].handoff_text).toBeUndefined();

      store._set({ handoffText: '# Setup report' });
      await push.push();
      expect(dest.calls[1][1].handoff_text).toBe('# Setup report');

      store._set({ handoffText: '# Setup report\nKEY=phx_abc123\n' });
      await push.push();
      expect(dest.calls[2][1].handoff_text).toBe(
        '# Setup report\nKEY=[redacted]\n',
      );
      expect(store.handoffText).toContain('phx_abc123');
    });

    it('sanitizes workflow_id and skill_id to channel-safe chars', async () => {
      // Backend rejects anything outside ^[A-Za-z0-9_.-]{1,255}$ on
      // workflow_id / skill_id because they appear unescaped in Redis
      // channel names. Sanitize disallowed chars to "-" before sending.
      const store = createMockStore({ skillId: 'has:colons and spaces' });
      const dest = createMockDestination();
      const push = new TaskStreamPush({
        store,
        programId: 'wf:with*globs',
        destinations: [dest],
      });

      await push.push();

      const payload = dest.calls[0][1];
      expect(payload.workflow_id).toBe('wf-with-globs');
      expect(payload.skill_id).toBe('has-colons-and-spaces');
      expect(payload.workflow_id).toMatch(/^[A-Za-z0-9_.-]+$/);
      expect(payload.skill_id).toMatch(/^[A-Za-z0-9_.-]+$/);
    });

    it('publishes pending_input while a wizard_ask is open', async () => {
      const store = createMockStore({
        runPhase: RunPhase.Running,
        pendingQuestion: pendingQuestion(),
      });
      const { push, dest } = createPush(store);

      await push.push();

      expect(dest.calls[0][1].pending_input).toEqual({
        id: 'q-1',
        asked_at: '2026-07-28T10:00:00.000Z',
        question_count: 1,
        sensitive: false,
        prompts: ['Which region is your project in?'],
      });
    });

    it('publishes pending_input while the connect-sources screen is open', async () => {
      const store = createMockStore({
        runPhase: RunPhase.Running,
        pendingConnect: {
          id: 'connect-1',
          indexUrl: 'https://us.posthog.com/project/1/data-warehouse/sources',
          sources: [
            {
              kind: 'Stripe',
              authMethod: 'oauth',
              connectUrl:
                'https://us.posthog.com/project/1/data-warehouse/connect/Stripe',
            },
          ],
        },
      });
      const { push, dest } = createPush(store);

      await push.push();

      const pendingInput = dest.calls[0][1].pending_input;
      expect(pendingInput).toMatchObject({
        id: 'connect-1',
        question_count: 1,
        sensitive: false,
      });
      expect(JSON.stringify(pendingInput)).not.toMatch(/https?:/);
    });

    it('omits pending_input when no wizard_ask is open', async () => {
      const store = createMockStore({ runPhase: RunPhase.Running });
      const { push, dest } = createPush(store);

      await push.push();

      expect(dest.calls[0][1].pending_input).toBeUndefined();
    });

    it('withholds prompts when any question is sensitive', async () => {
      const store = createMockStore({
        runPhase: RunPhase.Running,
        pendingQuestion: pendingQuestion({
          questions: [
            {
              id: 'key',
              prompt: 'Paste your API key',
              kind: 'text',
              sensitive: true,
            },
            { id: 'region', prompt: 'Which region?', kind: 'text' },
          ],
        }),
      });
      const { push, dest } = createPush(store);

      await push.push();

      const pendingInput = dest.calls[0][1].pending_input;
      expect(pendingInput?.sensitive).toBe(true);
      expect(pendingInput?.question_count).toBe(2);
      expect(pendingInput?.prompts).toBeUndefined();
    });

    it('populates error when phase is Error', async () => {
      const store = createMockStore({ runPhase: RunPhase.Error });
      const { push, dest } = createPush(store);

      await push.push();

      expect(dest.calls[0][1].error).toEqual({
        type: 'wizard_error',
        message: expect.any(String),
      });
    });
  });

  describe('destinations are independent', () => {
    it('one destination failing does not break others', async () => {
      const store = createMockStore();
      const good = createMockDestination('good');
      const bad: TaskStreamDestination = {
        name: 'bad',
        send: vi.fn(() => Promise.reject(new Error('network down'))),
      };
      const push = new TaskStreamPush({
        store,
        programId: 'w',
        destinations: [bad, good],
      });

      await push.push();

      expect(bad.send).toHaveBeenCalledTimes(1);
      expect(good.calls).toHaveLength(1);
    });

    it('push resolves even when all destinations fail', async () => {
      const store = createMockStore();
      const bad: TaskStreamDestination = {
        name: 'bad',
        send: vi.fn(() => Promise.reject(new Error('fail'))),
      };
      const push = new TaskStreamPush({
        store,
        programId: 'w',
        destinations: [bad],
      });

      await expect(push.push()).resolves.toBeUndefined();
    });
  });

  // ── Spec §9 — 12 required test cases ───────────────────────────

  describe('spec: deterministic session_id', () => {
    it('session_id is locked at construction with second-precision ISO', async () => {
      const fixedNow = new Date('2026-05-20T17:00:00.123Z');
      vi.useFakeTimers();
      vi.setSystemTime(fixedNow);

      const store = createMockStore();
      const { push, dest } = createPush(store);

      // Even if real time advances before the first push, session_id
      // is fixed.
      vi.setSystemTime(new Date('2026-05-20T17:05:00.999Z'));
      await push.push();
      vi.setSystemTime(new Date('2026-05-20T17:10:00.000Z'));
      await push.push();

      expect(dest.calls[0][1].session_id).toBe(
        'test-program-test-skill-2026-05-20T17:00:00Z',
      );
      expect(dest.calls[1][1].session_id).toBe(dest.calls[0][1].session_id);
      expect(dest.calls[0][1].started_at).toBe('2026-05-20T17:00:00Z');

      vi.useRealTimers();
    });
  });

  describe('spec: enabled=false', () => {
    it('does not subscribe or deliver to destinations', () => {
      const store = createMockStore({ runPhase: RunPhase.Running });
      const { push, dest } = createPush(store, { enabled: false });

      push.attach();
      store._setAndEmit({ runPhase: RunPhase.Running });
      store._setAndEmit({ tasks: [taskItem('build')] });
      store._setAndEmit({ runPhase: RunPhase.Completed });

      expect(store._listenerCount()).toBe(0);
      expect(dest.calls).toHaveLength(0);
    });

    it('shutdown resolves immediately when disabled', async () => {
      const store = createMockStore({ runPhase: RunPhase.Completed });
      const { push, dest } = createPush(store, { enabled: false });

      await push.shutdown(2000);
      expect(dest.calls).toHaveLength(0);
    });
  });

  describe('spec: idle phase is skipped', () => {
    it('store emit with RunPhase.Idle produces no push', async () => {
      const store = createMockStore({ runPhase: RunPhase.Idle });
      const { push, dest } = createPush(store);
      push.attach();

      store._setAndEmit({ runPhase: RunPhase.Idle });
      store._setAndEmit({ tasks: [taskItem('build')] });

      // Flush any pending microtasks.
      await flushMicrotasks();
      expect(dest.calls).toHaveLength(0);
    });
  });

  describe('spec: debounces task updates', () => {
    it('five rapid emits in the running phase produce one HTTP call with the latest task list', async () => {
      vi.useFakeTimers();
      const store = createMockStore({ runPhase: RunPhase.Running });
      const { push, dest } = createPush(store);
      push.attach();

      // First emit fires immediately (phase transition Idle → Running).
      store._setAndEmit({ runPhase: RunPhase.Running });
      await flushMicrotasks();
      expect(dest.calls).toHaveLength(1);
      expect(dest.calls[0][0]).toBe(StreamEvent.Create);

      // Five rapid task emits within 100ms — none fire synchronously.
      for (let i = 1; i <= 5; i++) {
        store._setAndEmit({ tasks: tasksUpTo(i) });
        await vi.advanceTimersByTimeAsync(20);
      }
      expect(dest.calls).toHaveLength(1);

      // Advance past the 250ms debounce window — one push with the latest list.
      await vi.advanceTimersByTimeAsync(250);
      await flushMicrotasks();

      expect(dest.calls).toHaveLength(2);
      expect(dest.calls[1][1].tasks).toHaveLength(5);
    });
  });

  describe('spec: phase change bypasses debounce', () => {
    it('Running → Completed produces an immediate push', async () => {
      vi.useFakeTimers();
      const store = createMockStore({ runPhase: RunPhase.Running });
      const { push, dest } = createPush(store);
      push.attach();

      store._setAndEmit({ runPhase: RunPhase.Running });
      await flushMicrotasks();
      expect(dest.calls).toHaveLength(1);

      // Queue a debounced task update.
      store._setAndEmit({ tasks: [taskItem('build')] });
      await flushMicrotasks();
      expect(dest.calls).toHaveLength(1);

      // Phase change bypasses debounce — immediate push.
      store._setAndEmit({ runPhase: RunPhase.Completed });
      await flushMicrotasks();
      expect(dest.calls).toHaveLength(2);
      expect(dest.calls[1][0]).toBe(StreamEvent.Complete);
    });
  });

  describe('spec: wizard_ask open/close bypasses debounce', () => {
    it('question appearing and resolving each produce an immediate push', async () => {
      vi.useFakeTimers();
      const store = createMockStore({ runPhase: RunPhase.Running });
      const { push, dest } = createPush(store);
      push.attach();

      store._setAndEmit({ runPhase: RunPhase.Running });
      await flushMicrotasks();
      expect(dest.calls).toHaveLength(1);

      // wizard_ask opens — no debounce wait.
      store._setAndEmit({ pendingQuestion: pendingQuestion() });
      await flushMicrotasks();
      expect(dest.calls).toHaveLength(2);
      expect(dest.calls[1][1].pending_input?.id).toBe('q-1');

      // User answers — the clearing push is just as immediate.
      store._setAndEmit({ pendingQuestion: null });
      await flushMicrotasks();
      expect(dest.calls).toHaveLength(3);
      expect(dest.calls[2][1].pending_input).toBeUndefined();
    });
  });

  describe('spec: coalesces concurrent emits during in-flight push', () => {
    it('emits during a slow flush produce one follow-up push with the latest state', async () => {
      const store = createMockStore({ runPhase: RunPhase.Running });

      let resolveFirst!: () => void;
      const dest: TaskStreamDestination & {
        calls: Array<[StreamEvent, TaskStreamUpdate]>;
      } = {
        name: 'slow',
        calls: [],
        send: vi.fn((event: StreamEvent, payload: TaskStreamUpdate) => {
          dest.calls.push([event, payload]);
          if (dest.calls.length === 1) {
            return new Promise<void>((resolve) => {
              resolveFirst = resolve;
            });
          }
          return Promise.resolve();
        }),
      };

      const push = new TaskStreamPush({
        store,
        programId: 'w',
        destinations: [dest],
      });
      push.attach();

      // Push A — phase transition fires immediately, hangs unresolved.
      store._setAndEmit({ runPhase: RunPhase.Running });
      await flushMicrotasks();
      expect(dest.calls).toHaveLength(1);

      // Three emits arrive while push A is in flight — all coalesce.
      store._setAndEmit({ tasks: tasksUpTo(1) });
      store._setAndEmit({ tasks: tasksUpTo(2) });
      store._setAndEmit({ tasks: tasksUpTo(3) });
      await flushMicrotasks();
      expect(dest.calls).toHaveLength(1);

      resolveFirst();
      await flushMicrotasks();
      await flushMicrotasks();

      expect(dest.calls).toHaveLength(2);
      expect(dest.calls[1][1].tasks).toHaveLength(3);
    });
  });

  describe('spec: shutdown flushes terminal phase', () => {
    it('keeps later questions out of a delayed terminal push after shutdown', async () => {
      const store = createMockStore({ runPhase: RunPhase.Running });
      let release!: () => void;
      const sent: TaskStreamUpdate[] = [];
      const push = new TaskStreamPush({
        store,
        programId: 'test',
        destinations: [
          {
            name: 'slow',
            send: async (_, payload) => {
              sent.push(payload);
              if (sent.length === 1)
                await new Promise<void>((resolve) => {
                  release = resolve;
                });
            },
          },
        ],
      });
      const first = push.push();
      store._set({ runPhase: RunPhase.Completed });
      await push.shutdown(0);
      store._set({ pendingQuestion: pendingQuestion() });
      release();
      await first;
      expect(sent.at(-1)?.run_phase).toBe(RunPhase.Completed);
      expect(sent.at(-1)?.pending_input).toBeUndefined();
    });

    it('includes the captured event plan in the final Completed push', async () => {
      const installDir = mkdtempSync(join(tmpdir(), 'wizard-final-plan-'));
      const eventPlanPath = join(installDir, EVENT_PLAN_FILE);
      const plan = [
        { name: 'created_dashboard', description: 'User creates a dashboard' },
      ];
      const store = createMockStore({
        installDir,
        runPhase: RunPhase.Running,
      });
      const { push, dest } = createPush(store, { eventPlanPath });

      try {
        push.attach();
        store._emit();
        await flushMicrotasks();

        writeFileSync(
          eventPlanPath,
          JSON.stringify([
            {
              event_name: plan[0].name,
              event_description: plan[0].description,
            },
          ]),
        );
        store._setAndEmit({ runPhase: RunPhase.Completed });
        await push.shutdown(2000);

        expect(dest.calls.at(-1)?.[0]).toBe(StreamEvent.Complete);
        expect(dest.calls.at(-1)?.[1].event_plan).toEqual({ events: plan });
      } finally {
        push.detach();
        rmSync(installDir, { recursive: true, force: true });
      }
    });

    it('shutdown awaits one final push when phase is terminal', async () => {
      const store = createMockStore({ runPhase: RunPhase.Completed });
      const { push, dest } = createPush(store);
      push.attach();

      await push.shutdown(2000);
      expect(dest.calls).toHaveLength(1);
      expect(dest.calls[0][0]).toBe(StreamEvent.Create);
      expect(dest.calls[0][1].run_phase).toBe(RunPhase.Completed);
    });

    it('shutdown skips final push when phase is not terminal', async () => {
      const store = createMockStore({ runPhase: RunPhase.Running });
      const { push, dest } = createPush(store);
      push.attach();

      await push.shutdown(2000);
      expect(dest.calls).toHaveLength(0);
    });
  });

  describe('spec: shutdown honours timeout', () => {
    it('attaches a shared scan to the session once, and shutdown waits for it', async () => {
      const store = createMockStore({ runPhase: RunPhase.Running });
      let release!: () => void;
      const sendDiscovery = vi.fn(
        (_payload: DiscoveryReportPayload) =>
          new Promise<void>((resolve) => (release = resolve)),
      );
      const dest = { ...createMockDestination(), sendDiscovery };
      const { push } = createPush(store, { dest });
      push.attach();

      store._setAndEmit({
        discoveryReport: {
          program: 'posthog-integration',
          wizard_version: '0.0.0',
          workspace_fingerprint: 'f'.repeat(64),
          scanned_at: '2026-05-20T17:00:00Z',
          complete: true,
          tools: [],
        },
      });
      store._emit();

      expect(sendDiscovery).toHaveBeenCalledTimes(1);
      expect(sendDiscovery.mock.calls[0][0]).toMatchObject({
        session_id: expect.stringMatching(/^test-program-test-skill-/),
      });

      let done = false;
      const shutdown = push.shutdown(5_000).then(() => (done = true));
      await Promise.resolve();
      expect(done).toBe(false);
      release();
      await shutdown;
      expect(done).toBe(true);
    });

    it('shutdown returns even when destination hangs forever', async () => {
      vi.useFakeTimers();
      const store = createMockStore({ runPhase: RunPhase.Completed });
      const hanging: TaskStreamDestination = {
        name: 'hangs',
        send: vi.fn(() => new Promise<void>(() => undefined)),
      };
      const push = new TaskStreamPush({
        store,
        programId: 'w',
        destinations: [hanging],
      });

      const shutdown = push.shutdown(500);
      vi.advanceTimersByTime(500);
      await expect(shutdown).resolves.toBeUndefined();
      vi.useRealTimers();
    });
  });
});

// ── Helpers ────────────────────────────────────────────────────────

/**
 * Yield enough microtask ticks for chained awaits to settle.
 * Avoids setImmediate / setTimeout so it works under fake timers.
 */
async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 20; i++) {
    await Promise.resolve();
  }
}

function taskItem(label: string): TaskItem {
  return {
    label,
    activeForm: label,
    status: 'pending' as TaskItem['status'],
    done: false,
  };
}

function pendingQuestion(
  overrides: Partial<PendingQuestion> = {},
): PendingQuestion {
  return {
    id: 'q-1',
    source: 'test-skill',
    askedAt: '2026-07-28T10:00:00.000Z',
    questions: [
      {
        id: 'region',
        prompt: 'Which region is your project in?',
        kind: 'text',
      },
    ],
    ...overrides,
  };
}

function tasksUpTo(n: number): TaskItem[] {
  return Array.from({ length: n }, (_, i) => taskItem(`task-${i + 1}`));
}
