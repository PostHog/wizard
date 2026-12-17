/**
 * `runAgent(config, input, options)` runs with no UI, no store, no session and
 * no program registry: a fake harness stands in for the SDK, and everything
 * the run reports arrives through `onProgress` or comes back in the result.
 *
 * The agent layer cannot import a UI at all; its tsconfig layer has no path
 * to one.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { zipSync } from 'fflate';
import {
  CallType,
  Harness,
  Sequence,
  DEFAULT_AGENT_MODEL,
  WIZARD_WARLOCK_DECISION_TRIAGE_FLAG_KEY,
} from '@shared/constants';
import { isDecisionTriage, TRIAGE_CAP_MESSAGE } from '@agent/triage-classifier';
import { HostResolution } from '@shared/host-resolution';
import { OutroKind } from '@shared/outro';
import { type AskAnswers, type PendingQuestion } from '@agent/types';
import { ErrorCodes, WizardError } from '@shared/errors';
import { AGENT_ERROR_CODE } from '@agent/error-map';
import { AgentErrorType } from '@agent/signals';
import { CANCELLED_SENTINEL, type AskResponse } from '@agent/wizard-ask-bridge';
import type { AgentFailure } from '@agent/runner/shared/types';
import type { AgentProgress } from '@agent/progress';
import { triageModelFor } from '@agent/runner/switchboard/models';
import type {
  AgentResult,
  AgentHarness,
  BackendRunInputs,
  TaskRunInputs,
} from '@agent/runner/harness/types';

vi.mock('@utils/debug');
vi.mock('@utils/terminal-bell');
vi.mock('@agent/yara-hooks', async (original) => {
  const actual = await original<typeof import('@agent/yara-hooks')>();
  return {
    ...actual,
    flushScanReport: vi.fn(),
    scanInstalledSkill: vi.fn(actual.scanInstalledSkill),
  };
});
vi.mock('@utils/analytics', () => ({
  analytics: {
    build: 'test',
    runId: 'run-1',
    wizardCapture: vi.fn(),
    capture: vi.fn(),
    captureException: vi.fn(),
    setTag: vi.fn(),
    shutdown: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock('@agent/gateway-session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@agent/gateway-session')>()),
  gatewayAuth: vi.fn().mockResolvedValue({
    gatewayUrl: 'https://gateway.test',
    token: 'phe_run',
    teamId: 1,
    refreshAtMs: Date.now() + 3_600_000,
  }),
  useRunGatewayCredential: vi.fn(),
}));

// The fake harness: reports a little of everything, then returns what the
// current test told it to.
const harnessState = vi.hoisted(() => ({
  result: { kind: 'success' } as AgentResult,
  throws: undefined as Error | undefined,
  lastInputs: undefined as unknown,
  tasks: [] as TaskRunInputs[],
  selected: [] as Harness[],
  taskFailure: undefined as AgentFailure | undefined,
  taskThrow: undefined as Error | undefined,
  seedFailure: undefined as AgentFailure | undefined,
  askQuestions: undefined as PendingQuestion['questions'] | undefined,
  /** How many install tasks the seed plans. */
  seedTasks: 1,
  /** Scripts each drained task in place of the default install. */
  task: undefined as
    | ((inputs: TaskRunInputs) => Promise<AgentResult>)
    | undefined,
  /** Scripts the linear run in place of the default one. */
  run: undefined as
    | ((inputs: BackendRunInputs) => Promise<AgentResult>)
    | undefined,
}));
vi.mock('@agent/runner/switchboard/harness', () => {
  const askIfRequested = async (inputs: BackendRunInputs | TaskRunInputs) => {
    if (!harnessState.askQuestions || !inputs.askBridge) return;
    const { answers } = await inputs.askBridge.request({
      questions: harnessState.askQuestions,
    });
    inputs.emit({
      kind: 'status',
      message: `answered:${JSON.stringify(answers)}`,
    });
  };
  const fake: AgentHarness = {
    name: Harness.pi,
    async runTask(inputs: TaskRunInputs) {
      harnessState.tasks.push(inputs);
      const { store, currentTaskId } = inputs.orchestrator;
      if (!currentTaskId) {
        if (harnessState.seedFailure)
          return { kind: 'decided_failure', failure: harnessState.seedFailure };
        for (let i = 0; i < harnessState.seedTasks; i++)
          store.enqueue({ type: 'install' });
      } else if (harnessState.task) {
        return harnessState.task(inputs);
      } else if (harnessState.taskThrow) {
        throw harnessState.taskThrow;
      } else if (harnessState.taskFailure) {
        return { kind: 'decided_failure', failure: harnessState.taskFailure };
      } else {
        await askIfRequested(inputs);
        store.complete(currentTaskId, {
          goals: 'install',
          did: 'installed',
          forNextAgent: 'done',
        });
      }
      return { kind: 'success' };
    },
    async run(inputs: BackendRunInputs) {
      harnessState.lastInputs = inputs;
      if (harnessState.run) return harnessState.run(inputs);
      const { emit, spinner } = inputs;
      emit({ kind: 'log', level: 'step', message: 'Initializing agent' });
      spinner.start('Working');
      emit({ kind: 'status', message: 'Installing the SDK' });
      emit({
        kind: 'tasks',
        tasks: [{ content: 'Install', status: 'completed' }],
      });
      emit({ kind: 'url', which: 'dashboard', url: 'https://d/1' });
      emit({ kind: 'url', which: 'notebook', url: 'https://n/1' });
      emit({ kind: 'stage', stage: 'Configure' });
      emit({ kind: 'finalCost', usd: 0.25 });
      emit({
        kind: 'usage',
        delta: {
          inputTokens: 10,
          outputTokens: 5,
          cacheReadTokens: 0,
          cacheCreationTokens: 0,
          cacheCreation5m: 0,
          cacheCreation1h: 0,
        },
      });
      await askIfRequested(inputs);
      // A real harness feeds the benchmark middleware every SDK message.
      inputs.middleware?.onMessage({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'text', text: 'hi' }] },
      });
      inputs.middleware?.finalize(
        { type: 'result', modelUsage: {}, num_turns: 1 },
        10,
      );
      if (harnessState.throws) throw harnessState.throws;
      spinner.stop('Done');
      return harnessState.result;
    },
  };
  return {
    HARNESS_OPTIONS: { [Harness.pi]: fake },
    getHarness: (name: Harness) => {
      harnessState.selected.push(name);
      return { ...fake, name };
    },
    resolveHarness: () => ({
      harness: Harness.pi,
      model: DEFAULT_AGENT_MODEL,
    }),
  };
});

vi.mock('@shared/skill-menu', async (original) => ({
  ...(await original<typeof import('@shared/skill-menu')>()),
  fetchSkillMenu: vi.fn().mockResolvedValue({ categories: {} }),
}));

import { runAgent, RunOutcome } from '@agent/runner';
import type { RunAgentOptions, RunConfig, RunInput } from '@agent/runner';
import { analytics } from '@utils/analytics';
import { initLogFile } from '@utils/debug';
import { flushScanReport, scanInstalledSkill } from '@agent/yara-hooks';
import { fetchSkillMenu } from '@shared/skill-menu';
import { useRunGatewayCredential } from '@agent/gateway-session';
import { QUEUE_DIR_NAME } from '../runner/sequence/orchestrator/queue';

let tmp: string;

const config = (over: Partial<RunConfig> = {}): RunConfig => ({
  programId: 'test-program',
  run: {
    integrationLabel: 'test-integration',
    spinnerMessage: 'Working...',
    successMessage: 'Done!',
    estimatedDurationMinutes: 1,
    reportFile: 'report.md',
    docsUrl: 'https://docs.test',
    abortCases: [
      {
        match: /no stripe/i,
        message: 'No Stripe here',
        body: 'Stripe is required.',
        errorCode: ErrorCodes.AgentAbort,
      },
    ],
  },
  composed: false,
  routing: {
    binding: { sequence: Sequence.linear, harness: Harness.pi, model: 'm' },
  },
  skillsBaseUrl: 'https://skills.test',
  agentPrompts: () =>
    Promise.resolve({
      seed: '---\ntype: seed\nseed: true\n---\nPlan work',
      install:
        '---\ntype: install\nallowedTools: [wizard_ask]\n---\nInstall it',
    }),
  wizardFlags: {},
  wizardFlagPayloads: {},
  ...over,
});

const input = (over: Partial<RunInput> = {}): RunInput => ({
  installDir: tmp,
  credentials: {
    accessToken: 'tok',
    projectApiKey: 'phc_test',
    host: HostResolution.fromApiHost('https://us.posthog.com'),
    projectId: 1,
  },
  project: null,
  apiUser: null,
  skillId: 'test-integration',
  flags: {
    ci: false,
    debug: false,
    e2eAsk: false,
    localMcp: false,
    captureAio: false,
    benchmark: false,
    yaraReport: false,
  },
  host: {},
  ...over,
});

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'run-agent-standalone-'));
  harnessState.result = { kind: 'success' };
  harnessState.tasks = [];
  harnessState.selected = [];
  harnessState.taskFailure = undefined;
  harnessState.taskThrow = undefined;
  harnessState.seedFailure = undefined;
  harnessState.throws = undefined;
  harnessState.lastInputs = undefined;
  harnessState.askQuestions = undefined;
  harnessState.seedTasks = 1;
  harnessState.task = undefined;
  harnessState.run = undefined;
  vi.mocked(analytics.shutdown).mockClear();
  vi.mocked(analytics.wizardCapture).mockClear();
  vi.mocked(initLogFile).mockClear();
  vi.mocked(flushScanReport).mockClear();
});

afterEach(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe('runAgent standalone', () => {
  it.each([
    [Harness.pi, Sequence.linear],
    [Harness.pi, Sequence.orchestrator],
  ])(
    'waits for the answer before completing %s %s',
    async (harness, sequence) => {
      harnessState.askQuestions = [
        { id: 'q1', prompt: 'Continue?', kind: 'text' },
      ];
      let release: ((answers: AskAnswers) => void) | undefined;
      const ask = vi.fn(
        () =>
          new Promise<AskAnswers>((resolve) => {
            release = resolve;
          }),
      );
      const events: AgentProgress[] = [];
      let settled = false;
      const running = runAgent(
        config({
          routing: {
            binding: { harness, sequence, model: DEFAULT_AGENT_MODEL },
          },
        }),
        input(),
        { interaction: { ask }, onProgress: (event) => events.push(event) },
      ).then((result) => {
        settled = true;
        return result;
      });

      try {
        await vi.waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(settled).toBe(false);
        expect(events.some((event) => event.kind === 'completion')).toBe(false);
        expect(analytics.shutdown).not.toHaveBeenCalled();
        expect(flushScanReport).not.toHaveBeenCalled();
      } finally {
        release?.({ q1: 'yes' });
      }

      const result = await running;
      expect(result.outcome).toBe(RunOutcome.Success);
      expect(result.snapshot.statusMessages).toContain('answered:{"q1":"yes"}');
      expect(analytics.shutdown).not.toHaveBeenCalled();
      expect(flushScanReport).toHaveBeenCalledTimes(1);
    },
  );

  it.each([Sequence.linear, Sequence.orchestrator])(
    'does not wait for disabled questions in %s',
    async (sequence) => {
      harnessState.askQuestions = [
        { id: 'q1', prompt: 'Continue?', kind: 'text' },
      ];
      const ask = vi.fn(() =>
        Promise.reject(new Error('disabled answerer called')),
      );
      const runConfig = config({
        routing: {
          binding: {
            harness: Harness.pi,
            sequence,
            model: DEFAULT_AGENT_MODEL,
          },
        },
      });
      const runInput = input();
      runInput.flags.ci = true;
      vi.stubEnv('WIZARD_ASK_AUTODRIVE', '');
      try {
        const result = await runAgent(runConfig, runInput, {
          interaction: { ask },
        });
        expect(result.outcome).toBe(RunOutcome.Success);
        expect(ask).not.toHaveBeenCalled();
        const inputs =
          sequence === Sequence.linear
            ? (harnessState.lastInputs as BackendRunInputs)
            : harnessState.tasks.at(-1);
        expect(inputs?.askBridge).toBeUndefined();
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it('dispatches pi through both sequence arms', async () => {
    const harness = Harness.pi;
    for (const sequence of [Sequence.linear, Sequence.orchestrator]) {
      const result = await runAgent(
        config({
          routing: {
            binding: { harness, sequence, model: DEFAULT_AGENT_MODEL },
          },
        }),
        input(),
      );
      expect(result.outcome).toBe('success');
      expect(harnessState.selected.at(-1)).toBe(harness);
      if (sequence === Sequence.linear) {
        expect(harnessState.tasks).toHaveLength(0);
      } else {
        expect(harnessState.tasks).toHaveLength(2);
        expect(harnessState.tasks[1].orchestrator.currentTaskId).toBeDefined();
        expect(result.snapshot.tasks).toEqual([
          {
            id: expect.any(String),
            source: expect.any(String),
            content: 'install',
            activeForm: 'install',
            status: 'completed',
          },
        ]);
      }
    }
    // Terminal analytics belong to the process, so to the host.
    expect(analytics.shutdown).not.toHaveBeenCalled();
  });

  it('cleans up when the seed fails before the drain starts', async () => {
    const failure = {
      code: ErrorCodes.AgentApiError,
      message: 'Authentication failed (401)',
    };
    harnessState.seedFailure = failure;
    const result = await runAgent(
      config({
        routing: {
          binding: {
            harness: Harness.pi,
            sequence: Sequence.orchestrator,
            model: DEFAULT_AGENT_MODEL,
          },
        },
      }),
      input(),
    );
    expect(result.outcome).toBe('failed');
    expect(result.failure).toBe(failure);
    expect(harnessState.tasks).toHaveLength(1);
    expect(fs.existsSync(path.join(tmp, QUEUE_DIR_NAME))).toBe(false);
  });

  it('returns an orchestrator task failure and cleans up the queue', async () => {
    const failure = {
      code: ErrorCodes.AgentAbort,
      message: 'Authentication failed (401)',
    };
    harnessState.taskFailure = failure;
    const result = await runAgent(
      config({
        routing: {
          binding: {
            harness: Harness.pi,
            sequence: Sequence.orchestrator,
            model: DEFAULT_AGENT_MODEL,
          },
        },
      }),
      input(),
    );
    expect(result.outcome).toBe('failed');
    expect(result.failure).toBe(failure);
    expect(harnessState.tasks).toHaveLength(2);
    expect(fs.existsSync(path.join(tmp, QUEUE_DIR_NAME))).toBe(false);
  });

  it('treats a coded task harness rejection as run-fatal without retrying', async () => {
    const error = new WizardError(
      'Gateway rejected the request',
      {},
      ErrorCodes.AgentApiError,
    );
    harnessState.taskThrow = error;
    const result = await runAgent(
      config({
        routing: {
          binding: {
            harness: Harness.pi,
            sequence: Sequence.orchestrator,
            model: DEFAULT_AGENT_MODEL,
          },
        },
      }),
      input(),
    );
    expect(result.outcome).toBe('failed');
    expect(result.failure).toMatchObject({
      code: ErrorCodes.AgentApiError,
      message: error.message,
    });
    expect(result.failure?.error).toBe(error);
    expect(harnessState.tasks).toHaveLength(2);
    expect(fs.existsSync(path.join(tmp, QUEUE_DIR_NAME))).toBe(false);
  });

  it('cancels a sibling task’s open question when another task fails the run', async () => {
    const failure = {
      code: ErrorCodes.AgentApiError,
      message: 'Gateway rejected the request',
    };
    const signals: AbortSignal[] = [];
    const answers: AskAnswers[] = [];
    let questionOpened!: () => void;
    const opened = new Promise<void>((resolve) => {
      questionOpened = resolve;
    });
    harnessState.seedTasks = 2;
    let started = 0;
    harnessState.task = async (inputs) => {
      if (started++ === 0) {
        if (!inputs.askBridge) throw new Error('the install task can ask');
        const response = await inputs.askBridge.request({
          questions: [{ id: 'q1', prompt: 'Key?', kind: 'text' }],
        });
        answers.push(response.answers);
        return { kind: 'success' };
      }
      await opened;
      return { kind: 'decided_failure', failure };
    };
    const result = await runAgent(
      config({
        routing: {
          binding: {
            harness: Harness.pi,
            sequence: Sequence.orchestrator,
            model: DEFAULT_AGENT_MODEL,
          },
        },
      }),
      input(),
      {
        interaction: {
          // Nobody answers: only the sibling's failure can end this question.
          ask: (_question, { signal }) => {
            signals.push(signal);
            questionOpened();
            return new Promise<AskAnswers>(() => undefined);
          },
        },
      },
    );
    expect(result.outcome).toBe(RunOutcome.Failed);
    expect(result.failure).toMatchObject(failure);
    // The question's own signal aborted, so the host dismisses its overlay,
    // and the ask settled as cancelled, so its task joined the drain.
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(true);
    expect(answers).toEqual([{ q1: CANCELLED_SENTINEL }]);
  });

  it('reports the steps a fatal task result stopped', async () => {
    const failure = {
      code: ErrorCodes.AgentApiError,
      message: 'Gateway rejected the request',
    };
    harnessState.task = ({ orchestrator }) => {
      if (!orchestrator.currentTaskId)
        throw new Error('a drained task has an id');
      // A step that waits on this one, so the fatal result leaves it pending.
      orchestrator.store.enqueue({
        type: 'report',
        dependsOn: [orchestrator.currentTaskId],
      });
      return Promise.resolve<AgentResult>({ kind: 'decided_failure', failure });
    };
    const result = await runAgent(
      config({
        routing: {
          binding: {
            harness: Harness.pi,
            sequence: Sequence.orchestrator,
            model: DEFAULT_AGENT_MODEL,
          },
        },
      }),
      input(),
    );
    expect(result.outcome).toBe(RunOutcome.Failed);
    expect(result.failure).toBe(failure);
    expect(analytics.wizardCapture).toHaveBeenCalledWith(
      'orchestrator task blocked',
      { type: 'report', optional: false, failed_types: 'install' },
    );
  });

  it('keeps a fatal task result when reporting its blocked steps throws', async () => {
    const failure = {
      code: ErrorCodes.AgentApiError,
      message: 'Gateway rejected the request',
    };
    harnessState.task = ({ orchestrator }) => {
      if (!orchestrator.currentTaskId)
        throw new Error('a drained task has an id');
      orchestrator.store.enqueue({
        type: 'report',
        dependsOn: [orchestrator.currentTaskId],
      });
      return Promise.resolve<AgentResult>({ kind: 'decided_failure', failure });
    };
    vi.mocked(analytics.wizardCapture).mockImplementation((event) => {
      if (event === 'orchestrator task blocked') {
        throw new Error('analytics down');
      }
    });
    try {
      const result = await runAgent(
        config({
          routing: {
            binding: {
              harness: Harness.pi,
              sequence: Sequence.orchestrator,
              model: DEFAULT_AGENT_MODEL,
            },
          },
        }),
        input(),
      );
      expect(result.outcome).toBe(RunOutcome.Failed);
      expect(result.failure).toBe(failure);
    } finally {
      vi.mocked(analytics.wizardCapture).mockReset();
    }
  });

  it('cancels an open question when the linear harness ends the run', async () => {
    const signals: AbortSignal[] = [];
    let response: Promise<AskResponse> | undefined;
    harnessState.run = (inputs) => {
      // A parallel tool call is still waiting on the user when a violation
      // ends the run.
      if (!inputs.askBridge) throw new Error('the linear run can ask');
      response = inputs.askBridge.request({
        questions: [{ id: 'q1', prompt: 'Key?', kind: 'text' }],
      });
      return Promise.resolve<AgentResult>({
        kind: 'failure',
        classification: AgentErrorType.YARA_VIOLATION,
      });
    };
    const result = await runAgent(config(), input(), {
      interaction: {
        // Nobody answers: only the run ending can close this question.
        ask: (_question, { signal }) => {
          signals.push(signal);
          return new Promise<AskAnswers>(() => undefined);
        },
      },
    });
    expect(result.outcome).toBe(RunOutcome.Failed);
    expect(result.failure?.code).toBe(
      AGENT_ERROR_CODE[AgentErrorType.YARA_VIOLATION],
    );
    expect(signals).toHaveLength(1);
    expect(signals[0].aborted).toBe(true);
    await expect(response).resolves.toEqual({
      answers: { q1: CANCELLED_SENTINEL },
      timedOut: false,
    });
  });

  it.each([Sequence.linear, Sequence.orchestrator])(
    'preserves %s completion and scan-flush ordering and leaves the shutdown to the host',
    async (sequence) => {
      const order: string[] = [];
      vi.mocked(analytics.shutdown).mockImplementationOnce(() => {
        order.push('shutdown');
        return Promise.resolve();
      });
      vi.mocked(flushScanReport).mockImplementationOnce(() => {
        order.push('scan-flush');
        return undefined;
      });
      const result = await runAgent(
        config({
          routing: {
            binding: {
              harness: Harness.pi,
              sequence,
              model: DEFAULT_AGENT_MODEL,
            },
          },
        }),
        input(),
        {
          onProgress: (event) => {
            if (event.kind === 'completion') {
              order.push(
                fs.existsSync(path.join(tmp, QUEUE_DIR_NAME))
                  ? 'queue-present'
                  : 'queue-clean',
              );
              order.push('completion');
            }
            if (event.kind === 'lifecycle' && event.phase === 'completed')
              order.push('outro');
          },
        },
      );
      expect(result.outcome).toBe('success');
      expect(order).toEqual([
        'queue-clean',
        'completion',
        'outro',
        'scan-flush',
      ]);
    },
  );

  it('runs to success with an observer and an answerer', async () => {
    const events: AgentProgress[] = [];
    const ask = vi.fn(() => Promise.resolve({ q1: 'yes' }));
    harnessState.askQuestions = [
      { id: 'q1', prompt: 'Continue?', kind: 'single' as const },
    ];

    const result = await runAgent(config(), input(), {
      onProgress: (e) => events.push(e),
      interaction: { ask },
    });

    expect(result.outcome).toBe('success');
    expect(result.skillId).toBe('test-integration');
    expect(result.outro).toEqual({
      kind: OutroKind.Success,
      message: 'Done!',
      reportFile: 'report.md',
      docsUrl: 'https://docs.test',
      continueUrl: undefined,
    });
    expect(result.failure).toBeUndefined();

    // The answerer saw the question the bridge built, with that question's own
    // signal, and its answer came back.
    expect(ask).toHaveBeenCalledTimes(1);
    const [question, context] = ask.mock.calls[0] as unknown as [
      PendingQuestion,
      { signal: AbortSignal },
    ];
    expect(question.questions[0].id).toBe('q1');
    expect(question.source).toBe('test-integration');
    expect(context.signal.aborted).toBe(false);
    expect(events).toContainEqual({
      kind: 'status',
      message: 'answered:{"q1":"yes"}',
    });

    // Emission order: the resolved route, then started, completion then completed last.
    const kinds = events.map(
      (e) => `${e.kind}${'phase' in e ? `:${e.phase}` : ''}`,
    );
    expect(kinds.slice(0, 2)).toEqual(['binding', 'lifecycle:started']);
    expect(events[0]).toMatchObject({
      binding: { harness: Harness.pi, sequence: Sequence.linear },
    });
    expect(kinds.slice(-2)).toEqual(['completion', 'lifecycle:completed']);

    // The agent's own snapshot, independent of the observer.
    expect(result.snapshot.dashboardUrl).toBe('https://d/1');
    expect(result.snapshot.notebookUrl).toBe('https://n/1');
    expect(result.snapshot.stage).toBe('Configure');
    expect(result.snapshot.finalCostUsd).toBe(0.25);
    expect(result.snapshot.tasks).toEqual([
      { content: 'Install', status: 'completed' },
    ]);
    expect(result.snapshot.statusMessages[0]).toBe('Installing the SDK');
    expect(result.snapshot.usage).toEqual({
      inputTokens: 10,
      outputTokens: 5,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
    });
    expect(analytics.shutdown).not.toHaveBeenCalled();
  });

  it('runs to a complete result with no options at all', async () => {
    const result = await runAgent(config(), input());

    expect(result.outcome).toBe('success');
    expect(result.outro?.kind).toBe(OutroKind.Success);
    expect(result.snapshot.dashboardUrl).toBe('https://d/1');
    // No answerer: no bridge is installed, so `wizard_ask` reports unavailable
    // rather than hanging.
    const inputs = harnessState.lastInputs as BackendRunInputs;
    expect(inputs.askBridge).toBeUndefined();
  });

  it("hands the run's pre-issued gateway token to the gateway session, and none when it has none", async () => {
    const gateway = {
      token: 'opaque-ci-token',
      url: 'https://ai-gateway.us.posthog.com',
    };
    await runAgent(
      config(),
      input({ credentials: { ...input().credentials, gateway } }),
    );
    expect(useRunGatewayCredential).toHaveBeenLastCalledWith(gateway, 1);

    await runAgent(config(), input());
    expect(useRunGatewayCredential).toHaveBeenLastCalledWith(undefined, 1);
  });

  it.each([
    [undefined, true],
    [true, true],
    [false, false],
  ] as const)(
    'with record %s the pick reaches the tags, the event and the trace metadata: %s',
    async (record, recorded) => {
      vi.mocked(analytics.setTag).mockClear();
      await runAgent(
        config({
          routing: {
            binding: {
              sequence: Sequence.linear,
              harness: Harness.pi,
              model: 'm',
            },
            record,
          },
          tags: { call_type: CallType.detection },
        }),
        input(),
      );

      const { wizardMetadata } = (harnessState.lastInputs as BackendRunInputs)
        .config;
      expect(wizardMetadata).toMatchObject({
        program_id: 'test-program',
        integration: 'test-integration',
        // The caller's tags go over the ones the agent builds.
        call_type: CallType.detection,
      });
      if (recorded) {
        expect(wizardMetadata).toMatchObject({
          SEQUENCE: Sequence.linear,
          HARNESS: Harness.pi,
        });
        expect(analytics.setTag).toHaveBeenCalledWith(
          'sequence',
          Sequence.linear,
        );
        expect(analytics.setTag).toHaveBeenCalledWith('harness', Harness.pi);
        expect(analytics.wizardCapture).toHaveBeenCalledWith(
          'switchboard resolved',
          expect.objectContaining({
            program: 'test-program',
            harness: Harness.pi,
            sequence: Sequence.linear,
          }),
        );
      } else {
        expect(wizardMetadata).not.toHaveProperty('SEQUENCE');
        expect(wizardMetadata).not.toHaveProperty('HARNESS');
        expect(analytics.setTag).not.toHaveBeenCalledWith(
          'harness',
          expect.anything(),
        );
        expect(analytics.wizardCapture).not.toHaveBeenCalledWith(
          'switchboard resolved',
          expect.anything(),
        );
      }
    },
  );

  it('installs no bridge in CI even with an answerer, as before', async () => {
    await runAgent(
      config(),
      input({
        flags: {
          ci: true,
          debug: false,
          e2eAsk: false,
          localMcp: false,
          captureAio: false,
          benchmark: false,
          yaraReport: false,
        },
      }),
      { interaction: { ask: () => Promise.resolve({}) } },
    );
    const inputs = harnessState.lastInputs as BackendRunInputs;
    expect(inputs.askBridge).toBeUndefined();
  });

  it('returns an agent abort as a decided failure with the matched case', async () => {
    harnessState.result = {
      kind: 'abort',
      classification: AgentErrorType.ABORT,
      message: 'No Stripe found',
    };
    const events: AgentProgress[] = [];

    const result = await runAgent(config(), input(), {
      onProgress: (e) => events.push(e),
    });

    // The agent stopped itself; only the host's signal makes a run aborted.
    expect(result.outcome).toBe(RunOutcome.Failed);
    expect(result.failure?.code).toBe(ErrorCodes.AgentAbort);
    expect(result.failure?.outroData).toMatchObject({
      kind: OutroKind.Error,
      message: 'No Stripe here',
      body: 'Stripe is required.',
      errorDetail: { reason: 'No Stripe found' },
    });
    expect(result.failure?.error).toBeUndefined();
    expect(events.some((e) => e.kind === 'completion')).toBe(false);
    expect(analytics.shutdown).not.toHaveBeenCalled();
  });

  it('returns a coded failure for a harness error', async () => {
    harnessState.result = {
      kind: 'failure',
      classification: AgentErrorType.NO_PROGRESS,
    };

    const result = await runAgent(config(), input());

    expect(result.outcome).toBe('failed');
    expect(result.failure?.code).toBe(
      AGENT_ERROR_CODE[AgentErrorType.NO_PROGRESS],
    );
  });

  it('resolves a crash even when the thrown Error has hostile getters', async () => {
    const hostile = new Error('hidden');
    Object.defineProperty(hostile, 'message', {
      get() {
        throw new Error('message getter');
      },
    });
    harnessState.throws = hostile;
    const result = await runAgent(config(), input());
    expect(result.outcome).toBe(RunOutcome.Crashed);
    expect(result.failure?.error).toBe(hostile);
    expect(result.failure?.code).toBe(ErrorCodes.InternalUnhandled);
  });

  it('passes a harness-decided failure through untouched', async () => {
    const failure = { code: ErrorCodes.AgentAbort, message: 'decided' };
    harnessState.result = { kind: 'decided_failure', failure };

    const result = await runAgent(config(), input());

    expect(result.outcome).toBe('failed');
    expect(result.failure).toBe(failure);
  });

  it('skips the terminal outro for a composed sub-run', async () => {
    const events: AgentProgress[] = [];

    const result = await runAgent(config({ composed: true }), input(), {
      onProgress: (e) => events.push(e),
    });

    expect(result.outcome).toBe('success');
    expect(result.outro).toBeUndefined();
    expect(events.some((e) => e.kind === 'completion')).toBe(false);
    expect(
      events.some((e) => e.kind === 'lifecycle' && e.phase === 'completed'),
    ).toBe(false);
    expect(analytics.shutdown).not.toHaveBeenCalled();
  });

  it('finishes when the observer throws on every event', async () => {
    const result = await runAgent(config(), input(), {
      onProgress: () => {
        throw new Error('projection broke');
      },
    });

    expect(result.outcome).toBe('success');
    expect(result.snapshot.tasks).toHaveLength(1);
  });

  it('finishes when an async observer rejects', async () => {
    const result = await runAgent(config(), input(), {
      onProgress: () => Promise.reject(new Error('observer rejected')),
    });
    expect(result.outcome).toBe(RunOutcome.Success);
    expect(result.snapshot.tasks).toHaveLength(1);
  });

  it.each([Sequence.linear, Sequence.orchestrator])(
    'cancels an open question when the host aborts the %s run',
    async (sequence) => {
      harnessState.askQuestions = [
        { id: 'q1', prompt: 'Continue?', kind: 'text' },
      ];
      const host = new AbortController();
      const signals: AbortSignal[] = [];
      const running = runAgent(
        config({
          routing: {
            binding: {
              harness: Harness.pi,
              sequence,
              model: DEFAULT_AGENT_MODEL,
            },
          },
        }),
        input(),
        {
          signal: host.signal,
          interaction: {
            ask: (_question, { signal }) => {
              signals.push(signal);
              return new Promise<AskAnswers>(() => undefined);
            },
          },
        },
      );
      await vi.waitFor(() => expect(signals).toHaveLength(1));
      expect(signals[0].aborted).toBe(false);
      host.abort();
      const result = await running;
      expect(result.outcome).toBe(RunOutcome.Aborted);
      // The host's abort reached the open question as its own abort.
      expect(signals[0].aborted).toBe(true);
    },
  );

  it('returns an aborted result before setup for a pre-aborted host signal', async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await runAgent(config(), input(), {
      signal: controller.signal,
    });
    expect(result.outcome).toBe(RunOutcome.Aborted);
    expect(result.failure?.code).toBe(ErrorCodes.AgentAbort);
    expect(harnessState.lastInputs).toBeUndefined();
  });

  it('returns structured output without asking questions or running completion hooks', async () => {
    const structured = { schema: { type: 'object' }, timeoutMs: 60_000 };
    const output = { projects: [] };
    const postRun = vi.fn();
    const buildOutroData = vi.fn();
    harnessState.result = { kind: 'success', structuredOutput: output };
    const result = await runAgent(
      config({
        run: { ...config().run, structured },
        hooks: { postRun, buildOutroData },
      }),
      input(),
    );
    expect(result).toMatchObject({
      outcome: RunOutcome.Success,
      structuredOutput: output,
    });
    expect(harnessState.lastInputs).toMatchObject({
      structured,
      askBridge: undefined,
    });
    expect(postRun).not.toHaveBeenCalled();
    expect(buildOutroData).not.toHaveBeenCalled();
    expect(result.outro).toBeUndefined();
  });

  it('runs a scan on the triage model of the harness it resolves to', async () => {
    const scan = config({
      routing: {
        binding: {
          sequence: Sequence.orchestrator,
          harness: Harness.pi,
          model: DEFAULT_AGENT_MODEL,
        },
        scan: true,
      },
    });

    await runAgent(scan, input());
    expect(harnessState.selected.at(-1)).toBe(Harness.pi);
    expect((harnessState.lastInputs as BackendRunInputs).model).toBe(
      triageModelFor(Harness.pi),
    );
  });

  it('calls the bound hooks with the run credentials', async () => {
    const postRun = vi.fn().mockResolvedValue(undefined);
    const buildOutroData = vi.fn(() => ({
      kind: OutroKind.Success,
      message: 'custom',
    }));

    const result = await runAgent(
      config({ hooks: { postRun, buildOutroData } }),
      input(),
    );

    expect(postRun).toHaveBeenCalledWith(
      expect.objectContaining({ projectApiKey: 'phc_test' }),
    );
    expect(buildOutroData).toHaveBeenCalledTimes(1);
    expect(result.outro).toEqual({
      kind: OutroKind.Success,
      message: 'custom',
    });
  });

  it('returns a crash as a result instead of rejecting', async () => {
    const boom = new Error('SDK exploded');
    harnessState.throws = boom;

    const result = await runAgent(config(), input());

    expect(result.outcome).toBe('crashed');
    expect(result.failure?.error).toBe(boom);
    expect(result.failure?.message).toBe('SDK exploded');
    expect(result.failure?.code).toBe(ErrorCodes.InternalUnhandled);
    // What was reported before the crash survives in the snapshot.
    expect(result.snapshot.statusMessages).toContain('Installing the SDK');
  });

  it('sends benchmark output to onProgress when benchmarking', async () => {
    const benchmarkPath = path.join(tmp, 'benchmark.json');
    const configPath = path.join(tmp, '.benchmark-config.json');
    fs.writeFileSync(configPath, JSON.stringify({ output: { benchmarkPath } }));
    vi.stubEnv('POSTHOG_WIZARD_BENCHMARK_CONFIG', configPath);
    vi.stubEnv('POSTHOG_WIZARD_BENCHMARK_FILE', benchmarkPath);
    const runInput = input();
    runInput.flags.benchmark = true;
    const events: AgentProgress[] = [];
    try {
      const result = await runAgent(config(), runInput, {
        onProgress: (e) => events.push(e),
      });

      expect(result.outcome).toBe('success');
      const logs = events.flatMap((e) => (e.kind === 'log' ? [e.message] : []));
      expect(logs).toContainEqual(
        expect.stringContaining(
          `Benchmark data will be written to: ${benchmarkPath}`,
        ),
      );
      expect(logs).toContainEqual(
        expect.stringContaining(`Results written to ${benchmarkPath}`),
      );
      expect(fs.existsSync(benchmarkPath)).toBe(true);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each<
    [string, (host: AbortController) => Partial<RunAgentOptions>, string]
  >([
    ['completes', () => ({}), 'success'],
    [
      'stops itself',
      () => {
        harnessState.result = {
          kind: 'abort',
          classification: AgentErrorType.ABORT,
          message: 'No Stripe found',
        };
        return {};
      },
      'failed',
    ],
    [
      'crashes',
      () => {
        harnessState.throws = new Error('SDK exploded');
        return {};
      },
      'crashed',
    ],
    [
      'is cancelled mid-run',
      (host) => {
        harnessState.askQuestions = [
          { id: 'q1', prompt: 'Continue?', kind: 'text' },
        ];
        return {
          interaction: {
            ask: () => {
              host.abort();
              return new Promise<AskAnswers>(() => undefined);
            },
          },
        };
      },
      'aborted',
    ],
    [
      'is cancelled before it starts',
      (host) => {
        host.abort();
        return {};
      },
      'aborted',
    ],
  ])(
    'sends the scan summary to onProgress when the run %s',
    async (ending, arrange, outcome) => {
      const summary =
        'YARA scan report: /tmp/yara.json\n— YARA Scanner Summary —';
      vi.mocked(flushScanReport).mockReturnValueOnce(summary);
      const host = new AbortController();
      const options = arrange(host);
      const runInput = input();
      runInput.flags.yaraReport = true;
      const events: AgentProgress[] = [];

      const result = await runAgent(config(), runInput, {
        ...options,
        signal: host.signal,
        onProgress: (e) => events.push(e),
      });

      expect(result.outcome).toBe(outcome);
      // A prepared run's report carries its own triage provider's usage.
      const prepared = ending !== 'is cancelled before it starts';
      expect(flushScanReport).toHaveBeenCalledWith({
        yaraReport: true,
        triageProvider: prepared ? expect.any(Function) : undefined,
      });
      expect(events).toContainEqual({
        kind: 'log',
        level: 'info',
        message: summary,
      });
    },
  );

  it.each([Sequence.linear, Sequence.orchestrator])(
    'maps DECISION_CAP to AgentDecisionCap and lets YARA_VIOLATION outrank spent budget in %s',
    async (sequence) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(
            JSON.stringify({
              status: 402,
              code: 'token_decision_cap_exceeded',
              message: 'cap',
            }),
            { status: 402 },
          ),
        ),
      );
      const makeSpendWith =
        (
          classification:
            | AgentErrorType.DECISION_CAP
            | AgentErrorType.YARA_VIOLATION,
        ): typeof harnessState.run =>
        async (inputs) => {
          if (isDecisionTriage(inputs.boot.triageProvider)) {
            await inputs.boot.triageProvider.classify({
              state: { content: 'x' },
              questions: {},
            });
          }
          return { kind: 'failure', classification };
        };
      try {
        harnessState.run = makeSpendWith(AgentErrorType.DECISION_CAP);
        harnessState.task = makeSpendWith(AgentErrorType.DECISION_CAP);
        const capStop = await runAgent(
          config({
            wizardFlags: { [WIZARD_WARLOCK_DECISION_TRIAGE_FLAG_KEY]: 'true' },
            routing: {
              binding: {
                harness: Harness.pi,
                sequence,
                model: DEFAULT_AGENT_MODEL,
              },
            },
          }),
          input(),
        );
        expect(capStop.outcome).toBe('failed');
        expect(capStop.failure?.code).toBe(ErrorCodes.AgentDecisionCap);
        expect(capStop.failure?.message).toBe(TRIAGE_CAP_MESSAGE);
        const flushed = vi.mocked(flushScanReport).mock.calls.at(-1)?.[0];
        expect(isDecisionTriage(flushed?.triageProvider)).toBe(true);

        harnessState.run = makeSpendWith(AgentErrorType.YARA_VIOLATION);
        harnessState.task = makeSpendWith(AgentErrorType.YARA_VIOLATION);
        const violationStop = await runAgent(
          config({
            wizardFlags: { [WIZARD_WARLOCK_DECISION_TRIAGE_FLAG_KEY]: 'true' },
            routing: {
              binding: {
                harness: Harness.pi,
                sequence,
                model: DEFAULT_AGENT_MODEL,
              },
            },
          }),
          input(),
        );
        expect(violationStop.outcome).toBe('failed');
        expect(violationStop.failure?.code).toBe(ErrorCodes.AgentYaraViolation);
        expect(violationStop.failure?.message).toContain(
          'Security check stopped the setup.',
        );
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it('aborts linear pre-agent primary and trait skill installs with AgentDecisionCap when budget spends', async () => {
    const skillZip = zipSync({
      'SKILL.md': new TextEncoder().encode('# Test skill\n'),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn((target: string | URL | Request) => {
        const url = typeof target === 'string' ? target : target.toString();
        if (url.includes('/v1/systemone')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                status: 402,
                code: 'token_decision_cap_exceeded',
              }),
              { status: 402 },
            ),
          );
        }
        return Promise.resolve(new Response(skillZip, { status: 200 }));
      }),
    );
    vi.mocked(fetchSkillMenu).mockResolvedValue({
      categories: {
        skills: [
          {
            id: 'primary-skill',
            name: 'primary-skill',
            family: 'primary-skill',
            downloadUrl: 'https://skills.test/primary-skill.zip',
          },
        ],
        'sdk/posthog-node': [
          {
            id: 'sdk-posthog-node-v5',
            name: 'sdk-posthog-node-v5',
            family: 'sdk-posthog-node',
            downloadUrl: 'https://skills.test/sdk-posthog-node-v5.zip',
            tags: ['posthogSdks:posthog-node@5'],
          },
        ],
      },
    });
    vi.mocked(scanInstalledSkill).mockImplementation(async (_dir, provider) => {
      if (isDecisionTriage(provider)) {
        await provider.classify({ state: { content: 'x' }, questions: {} });
      }
      return TRIAGE_CAP_MESSAGE;
    });
    const neverRuns = vi.fn();
    harnessState.run = neverRuns;
    try {
      const primary = await runAgent(
        config({
          wizardFlags: { [WIZARD_WARLOCK_DECISION_TRIAGE_FLAG_KEY]: 'true' },
          run: {
            ...config().run,
            skillId: 'primary-skill',
          },
        }),
        input(),
      );
      expect(primary.outcome).toBe('failed');
      expect(primary.failure?.code).toBe(ErrorCodes.AgentDecisionCap);
      expect(primary.failure?.message).toBe(TRIAGE_CAP_MESSAGE);

      const trait = await runAgent(
        config({
          wizardFlags: { [WIZARD_WARLOCK_DECISION_TRIAGE_FLAG_KEY]: 'true' },
          matchKeys: () => ({ posthogSdks: ['posthog-node@5'] }),
        }),
        input(),
      );
      expect(trait.outcome).toBe('failed');
      expect(trait.failure?.code).toBe(ErrorCodes.AgentDecisionCap);
      expect(trait.failure?.message).toBe(TRIAGE_CAP_MESSAGE);
      expect(neverRuns).not.toHaveBeenCalled();
    } finally {
      vi.mocked(fetchSkillMenu).mockResolvedValue({ categories: {} });
      vi.mocked(scanInstalledSkill).mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
