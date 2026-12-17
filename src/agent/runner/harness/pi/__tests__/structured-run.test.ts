import { piBackend } from '..';
import { runPiTask } from '../task';
import { getActivePiSessions, STREAM_STALL_EVENT } from '../stream-stall';
import { AgentSignals, REMARK_INSTRUCTION } from '@agent/signals';
import { analytics } from '@utils/analytics';
import { getLogFilePath, logToFile } from '@utils/debug';
import {
  markGrantRevoked,
  resetAuthSessionState,
} from '@shared/auth-session-state';
import { ErrorCodes } from '@shared/errors';
import { createSecurityExtension } from '../security';
import type { DecisionTriage } from '@agent/triage-classifier';
import { setupPostHogMcp } from '../mcp';
import { createWizardPiTools } from '../tools';
import {
  Harness,
  Sequence,
  GPT5_6_LUNA_MODEL,
  WIZARD_USER_AGENT,
} from '@shared/constants';
import { AgentErrorType } from '@agent/signals';
import { HostResolution } from '@shared/host-resolution';
import type { BackendRunInputs } from '../../types';
import type {
  ExtensionAPI,
  ExtensionFactory,
} from '@earendil-works/pi-coding-agent';

const state = vi.hoisted(() => ({
  listener: undefined as ((event: unknown) => void) | undefined,
  factories: [] as ExtensionFactory[],
  systemPrompt: '',
  text: '',
  // The reply to the remark ask, when it differs from `text`.
  remark: undefined as string | undefined,
  prompts: [] as string[],
  // Runs as each prompt arrives, with the prompts sent so far.
  onPrompt: undefined as ((prompts: string[]) => void) | undefined,
  request: undefined as unknown,
  tools: [] as { name: string }[],
  tasks: new Map<string, { status: string }>(),
  // A hung turn ends only when the harness aborts the session.
  hang: false,
  release: undefined as (() => void) | undefined,
  // Runs once the hung turn ended, as a scan still in flight would while abort waits for idle.
  onAbortSettling: undefined as (() => void) | undefined,
  // The hung turn throws when aborted, rather than resolving.
  hangThrows: false,
  // The turn answers without calling a tool.
  noTools: false,
  // Commentary blocks sent before the answer in the same turn.
  preamble: [] as string[],
  toolName: 'find',
  toolArgs: {} as Record<string, unknown>,
  toolError: undefined as string | undefined,
  toolResult: undefined as string | undefined,
  // A second turn in the same prompt: complete_task runs, then the agent replies.
  report: undefined as { settle: () => void; reply: string } | undefined,
  // Assistant message_end error string (for stream-stall runner wiring tests).
  messageError: undefined as string | undefined,
  // Reject prompt() with a transport error before message_end.
  promptError: undefined as string | undefined,
  // Terminal failure returned by withGatewayRemint().terminalFailure().
  terminalFailure: undefined as
    | { classification: AgentErrorType; message: string; status?: number }
    | undefined,
  // The pi settings the harness created, and what the loader and the session got.
  settings: undefined as { options: unknown } | undefined,
  loaderSettings: undefined as unknown,
  sessionSettings: undefined as unknown,
}));
vi.mock('@utils/analytics', () => ({
  analytics: { wizardCapture: vi.fn(), capture: vi.fn() },
}));
vi.mock('@utils/debug');
vi.mock('@agent/yara-hooks', () => ({ prewarmYaraScanner: vi.fn() }));
vi.mock('@agent/gateway-session', () => ({
  gatewayAuth: vi
    .fn()
    .mockResolvedValue({ gatewayUrl: 'https://gateway.test', token: 'test' }),
}));
vi.mock('../gateway', () => ({
  GATEWAY_PROVIDER: 'test',
  createGatewayRuntime: () =>
    Promise.resolve({
      registerProvider: () => undefined,
      getModel: () => ({ id: 'openai/gpt-5.6-luna', api: 'openai-responses' }),
    }),
  buildGatewayProvider: () => ({
    provider: {},
    caps: { thinkingLevel: 'low' },
    api: 'openai-responses',
  }),
  withGatewayRemint: ({
    session,
  }: {
    session: { prompt: (text: string) => Promise<void> };
  }) => ({
    prompt: session.prompt,
    noteAssistantTurn: vi.fn(),
    terminalFailure: () => state.terminalFailure,
  }),
}));
vi.mock('../security', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../security')>()),
  createSecurityExtension: vi.fn(() => ({
    factory: () => undefined,
    state: { criticalViolation: false },
  })),
}));
vi.mock('../mcp', () => ({
  fetchInstructions: () => Promise.resolve(undefined),
  setupPostHogMcp: vi.fn(() =>
    Promise.resolve({
      extensionFactory: () => undefined,
      cleanup: () => undefined,
    }),
  ),
}));
vi.mock('../tools', () => ({
  createWizardPiTools: vi.fn(() => [
    { name: 'set_env_values' },
    { name: 'load_skill_menu' },
  ]),
}));
vi.mock('../tasks', () => ({
  createWizardPiTaskTools: () => ({ tools: [], store: state.tasks }),
}));
vi.mock('../orchestrator-tools', () => ({
  createPiOrchestratorTools: () => [],
}));
vi.mock('../subagent', () => ({
  createDispatchAgentTool: () => ({ name: 'dispatch_agent' }),
}));
vi.mock('@earendil-works/pi-coding-agent', () => ({
  DefaultResourceLoader: class {
    constructor(options: {
      extensionFactories: ExtensionFactory[];
      settingsManager: unknown;
      systemPrompt: string;
    }) {
      state.factories = options.extensionFactories;
      state.loaderSettings = options.settingsManager;
      state.systemPrompt = options.systemPrompt;
    }
    reload() {
      return Promise.resolve();
    }
  },
  ModelRuntime: {
    create: () =>
      Promise.resolve({
        registerProvider: () => undefined,
        getModel: () => ({
          id: 'openai/gpt-5.6-luna',
          api: 'openai-responses',
        }),
      }),
  },
  SessionManager: { inMemory: () => ({}) },
  SettingsManager: {
    inMemory: (_settings: unknown, options: unknown) => {
      state.settings = { options };
      return state.settings;
    },
  },
  getAgentDir: () => '/tmp/test-agent',
  ...Object.fromEntries(
    ['Ls', 'Find', 'Grep', 'Bash', 'Read', 'Edit', 'Write'].map((name) => [
      `create${name}ToolDefinition`,
      () => ({ name: name.toLowerCase() }),
    ]),
  ),
  createAgentSession: (options: {
    customTools: { name: string }[];
    settingsManager: unknown;
  }) => {
    state.tools = options.customTools;
    state.sessionSettings = options.settingsManager;
    return Promise.resolve({
      session: {
        bindExtensions: async () => {
          for (const factory of state.factories) {
            await factory({
              on: (
                event: string,
                handler: (event: { payload: unknown }) => unknown,
              ) => {
                if (event === 'before_provider_request')
                  state.request = handler({
                    payload: { model: GPT5_6_LUNA_MODEL, tools: [] },
                  });
              },
            } as ExtensionAPI);
          }
        },
        subscribe: (listener: typeof state.listener) => {
          state.listener = listener;
          return () => undefined;
        },
        prompt: (prompt: string) => {
          state.prompts.push(prompt);
          state.onPrompt?.(state.prompts);
          if (state.promptError) {
            return Promise.reject(new Error(state.promptError));
          }
          if (state.messageError) {
            state.listener?.({ type: 'turn_start' });
            state.listener?.({
              type: 'message_end',
              message: {
                role: 'assistant',
                stopReason: 'error',
                errorMessage: state.messageError,
                content: [],
              },
            });
            state.listener?.({ type: 'agent_end', willRetry: false });
            return Promise.resolve();
          }
          if (!state.noTools)
            state.listener?.({
              type: 'tool_execution_start',
              toolName: state.toolName,
              args: state.toolArgs,
            });
          if (state.toolError ?? state.toolResult)
            state.listener?.({
              type: 'tool_execution_end',
              toolName: state.toolName,
              isError: state.toolError !== undefined,
              result: {
                content: [
                  { type: 'text', text: state.toolError ?? state.toolResult },
                ],
              },
            });
          state.listener?.({
            type: 'message_end',
            message: {
              role: 'assistant',
              content: [
                ...state.preamble,
                (prompt === REMARK_INSTRUCTION && state.remark) || state.text,
              ].map((text) => ({
                type: 'text',
                text,
              })),
            },
          });
          if (state.report) {
            state.listener?.({
              type: 'tool_execution_start',
              toolName: 'complete_task',
              args: {},
            });
            state.report.settle();
            state.listener?.({
              type: 'tool_execution_end',
              toolName: 'complete_task',
              isError: false,
              result: { content: [{ type: 'text', text: 'ok' }] },
            });
            state.listener?.({
              type: 'message_end',
              message: {
                role: 'assistant',
                content: [{ type: 'text', text: state.report.reply }],
              },
            });
          }
          return state.hang
            ? new Promise<void>((resolve, reject) => {
                state.release = state.hangThrows
                  ? () => reject(new Error('aborted'))
                  : resolve;
              })
            : Promise.resolve();
        },
        getSessionStats: () => ({
          tokens: { input: 1, output: 1, cacheWrite: 0, cacheRead: 0 },
        }),
        abort: async () => {
          state.release?.();
          await Promise.resolve();
          state.onAbortSettling?.();
        },
      },
    });
  },
}));

const schema = {
  type: 'object',
  properties: { projects: { type: 'array' } },
};

function runInputs(
  onMessage: (message: unknown) => void,
  structured: BackendRunInputs['structured'] | null = {
    schema,
    timeoutMs: 60_000,
  },
): BackendRunInputs {
  const credentials = {
    accessToken: 'test',
    projectApiKey: 'test',
    projectId: 1,
    host: HostResolution.fromApiHost('https://us.posthog.com'),
  };
  const binding = {
    harness: Harness.pi,
    sequence: Sequence.linear,
    model: GPT5_6_LUNA_MODEL,
  };
  return {
    config: {
      programId: 'posthog-integration',
      composed: true,
      binding,
      switchboard: { program: 'posthog-integration', binding, flags: {} },
      skillsBaseUrl: '',
      wizardFlags: {},
      wizardFlagPayloads: {},
      wizardMetadata: {},
      run: {
        integrationLabel: 'agentic-detect',
        spinnerMessage: '',
        successMessage: '',
        reportFile: '',
        docsUrl: '',
        estimatedDurationMinutes: 1,
      },
    },
    input: {
      installDir: '/tmp/test-detect',
      credentials,
      project: null,
      apiUser: null,
      flags: {
        ci: true,
        debug: false,
        captureAio: false,
        benchmark: false,
        yaraReport: false,
        localMcp: false,
        e2eAsk: false,
      },
      host: {},
    },
    boot: {
      credentials,
      programId: 'posthog-integration',
      skillsBaseUrl: '',
      matchKeys: () => ({}),
      wizardFlags: {},
      wizardFlagPayloads: {},
      wizardMetadata: {},
      project: null,
      triageProvider: undefined,
    },
    emit: vi.fn(),
    prompt: 'Scan the repo',
    model: GPT5_6_LUNA_MODEL,
    spinner: { start: vi.fn(), stop: vi.fn(), message: vi.fn() },
    middleware: { onMessage, finalize: vi.fn() },
    structured: structured ?? undefined,
  };
}

beforeEach(() => {
  state.systemPrompt = '';
  state.prompts = [];
  state.onPrompt = undefined;
  state.tasks.clear();
  state.hang = false;
  state.release = undefined;
  state.onAbortSettling = undefined;
  state.hangThrows = false;
  state.noTools = false;
  state.preamble = [];
  state.toolName = 'find';
  state.toolArgs = {};
  state.toolError = undefined;
  state.toolResult = undefined;
  state.remark = undefined;
  state.report = undefined;
  state.messageError = undefined;
  state.promptError = undefined;
  state.terminalFailure = undefined;
  resetAuthSessionState();
  vi.mocked(getLogFilePath).mockReturnValue('/tmp/posthog-wizard.log');
  vi.mocked(analytics.wizardCapture).mockClear();
});

it.each([
  [
    'typed report',
    '{"repoType":"single","projects":[]}',
    { repoType: 'single', projects: [] },
  ],
  ['malformed report', 'I found a project.', undefined],
])(
  'returns the %s with no remark or task nudges',
  async (_label, text, expected) => {
    state.text = text;
    state.tasks.set('1', { status: 'in_progress' });
    const onMessage = vi.fn();

    await expect(piBackend.run(runInputs(onMessage))).resolves.toEqual({
      kind: 'success',
      structuredOutput: expected,
    });
    expect(state.request).toMatchObject({
      text: { format: { type: 'json_schema', strict: true, schema } },
    });
    expect(state.prompts).toEqual(['Scan the repo']);
    expect(onMessage).toHaveBeenCalledWith({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', name: 'find', input: {} }] },
    });
    // Transcript recovery reads the assistant text the harness feeds here.
    expect(onMessage).toHaveBeenCalledWith({
      type: 'assistant',
      message: { content: [{ type: 'text', text }] },
    });
  },
);

it('returns the last block when a turn sends commentary before its answer', async () => {
  const answer = '{"repoType":"single","projects":[]}';
  state.preamble = ['{"repoType":"monorepo","projects":[]}'];
  state.text = answer;
  const onMessage = vi.fn();

  await expect(piBackend.run(runInputs(onMessage))).resolves.toEqual({
    kind: 'success',
    structuredOutput: { repoType: 'single', projects: [] },
  });
  expect(onMessage).toHaveBeenCalledWith({
    type: 'assistant',
    message: {
      content: [
        { type: 'text', text: '{"repoType":"monorepo","projects":[]}' },
        { type: 'text', text: answer },
      ],
    },
  });
});

it('reports a scan that answers without reading the repo as invalid output', async () => {
  state.noTools = true;
  state.text = '{"repoType":"single","projects":[]}';

  await expect(piBackend.run(runInputs(vi.fn()))).resolves.toMatchObject({
    kind: 'failure',
    classification: AgentErrorType.INVALID_STRUCTURED_OUTPUT,
  });
});

it('ends a scan with a latched security violation as YARA, even past its budget', async () => {
  state.hang = true;
  vi.mocked(createSecurityExtension).mockReturnValueOnce({
    factory: () => undefined,
    state: { criticalViolation: true, blockedCount: 1 },
  } as unknown as ReturnType<typeof createSecurityExtension>);

  await expect(
    piBackend.run(runInputs(vi.fn(), { schema, timeoutMs: 1 })),
  ).resolves.toMatchObject({
    kind: 'failure',
    classification: AgentErrorType.YARA_VIOLATION,
  });
});

it.each([
  ['dispatch_agent', 'abort'],
  ['read', 'success'],
])(
  'on a policy abort marker in a %s result, ends with %s',
  async (tool, kind) => {
    state.toolName = tool;
    state.toolResult = '[posthog:abort] Request is out of scope';
    state.text = 'Done.';
    // The turn ends only when the harness aborts the session.
    state.hang = kind === 'abort';

    const result = await piBackend.run(runInputs(vi.fn(), null));
    expect(result.kind).toBe(kind);
  },
);

it('ends a scan that outlives its budget as a timeout', async () => {
  state.hang = true;

  await expect(
    piBackend.run(runInputs(vi.fn(), { schema, timeoutMs: 1 })),
  ).resolves.toMatchObject({
    kind: 'failure',
    classification: AgentErrorType.AGENTIC_DETECTION_TIMEOUT,
  });
});

describe('a task cancelled mid-turn', () => {
  async function cancelledResult(violationBefore = false) {
    const security = { criticalViolation: violationBefore, blockedCount: 0 };
    vi.mocked(createSecurityExtension).mockReturnValueOnce({
      factory: () => undefined,
      state: security,
    } as unknown as ReturnType<typeof createSecurityExtension>);
    state.hang = true;
    const controller = new AbortController();
    const result = runPiTask({
      ...runInputs(vi.fn(), null),
      signal: controller.signal,
      orchestrator: {
        currentTaskId: 'review',
        validTypes: ['review'],
        store: { get: () => ({ status: 'running' }) } as never,
      },
      allowedTools: ['Read'],
      analyticsProperties: {},
    } as never);
    await vi.waitFor(() => expect(state.release).toBeDefined());
    state.onAbortSettling = () => {
      if (latchWhileSettling) security.criticalViolation = true;
    };
    controller.abort();
    return result;
  }
  let latchWhileSettling = false;
  beforeEach(() => {
    latchWhileSettling = false;
  });
  const YARA = {
    kind: 'failure',
    classification: AgentErrorType.YARA_VIOLATION,
  };

  it('stays a cancellation when no scan found anything', async () => {
    await expect(cancelledResult()).resolves.toMatchObject({ kind: 'abort' });
  });

  it('reports a violation latched before the cancellation', async () => {
    await expect(cancelledResult(true)).resolves.toEqual(YARA);
  });

  it('reports a violation a scan latches while cancellation settles', async () => {
    latchWhileSettling = true;
    await expect(cancelledResult()).resolves.toEqual(YARA);
  });

  it('reports the violation when the cancelled turn throws', async () => {
    latchWhileSettling = true;
    state.hangThrows = true;
    await expect(cancelledResult()).resolves.toEqual(YARA);
    latchWhileSettling = false;
    await expect(cancelledResult()).resolves.toMatchObject({ kind: 'abort' });
  });
});

describe.each(['linear', 'task'] as const)('%s setup signals', (mode) => {
  const run = (inputs: BackendRunInputs) =>
    mode === 'linear'
      ? piBackend.run(inputs)
      : runPiTask({
          ...inputs,
          orchestrator: {
            currentTaskId: 'integration',
            validTypes: ['integration'],
            store: { get: () => ({ status: 'running' }) } as never,
          },
          spinnerMessage: 'Setting up SDK',
          successMessage: 'Installed the SDK',
          requestRemark: true,
          allowedTools: ['Read', 'load_skill_menu'],
          analyticsProperties: {},
        });

  // A pi settings file can install packages with its own npmCommand.
  it('gives the loader and the session the same in-memory settings', async () => {
    state.settings = undefined;
    state.text = 'Installed the SDK.';

    await run(runInputs(vi.fn(), null));

    // Read back through the state type: the reset above narrows the field to undefined.
    const created = state.settings as { options: unknown } | undefined;
    expect(created?.options).toEqual({ projectTrusted: false });
    expect(state.loaderSettings).toBe(created);
    expect(state.sessionSettings).toBe(created);
  });

  it.each([
    [AgentSignals.ERROR_MCP_MISSING, AgentErrorType.MCP_MISSING],
    [AgentSignals.ERROR_RESOURCE_MISSING, AgentErrorType.RESOURCE_MISSING],
  ])(
    'fails unavailable setup instructions marked %s',
    async (marker, classification) => {
      state.toolName = 'load_skill_menu';
      state.toolError = 'Setup instructions could not be downloaded.';
      state.text = `${marker} Could not load setup instructions and halt.`;
      const inputs = runInputs(vi.fn(), null);
      inputs.config.run.successMessage = 'Installed the SDK';
      inputs.prompt = `Load the framework setup skill. If instructions are unavailable, emit ${marker} and halt.`;

      await expect(run(inputs)).resolves.toEqual({
        kind: 'failure',
        classification,
      });
      expect(state.prompts).toHaveLength(1);
      expect(analytics.wizardCapture).toHaveBeenCalledWith(
        'agent aborted',
        expect.objectContaining({ failure_mode: classification }),
      );
      expect(inputs.spinner.stop).not.toHaveBeenCalledWith('Installed the SDK');
      expect(analytics.wizardCapture).not.toHaveBeenCalledWith(
        'agent completed',
        expect.anything(),
      );
    },
  );

  it('logs the env keys set_env_values writes and none of their values', async () => {
    state.toolName = 'set_env_values';
    state.toolArgs = {
      filePath: '.env',
      values: { DATABASE_URL: 'app:dsnpass-0001@tcp(db:3306)/app' },
    };
    vi.mocked(logToFile).mockClear();

    await run(runInputs(vi.fn(), null));

    const logged = vi.mocked(logToFile).mock.calls.map(([line]) => line);
    expect(logged.join('\n')).not.toContain('dsnpass-0001');
    expect(logged).toContainEqual(
      expect.stringMatching(/set_env_values .*\.env.*DATABASE_URL/),
    );
  });

  it('does not nudge unfinished work after a fatal setup signal', async () => {
    state.tasks.set('1', { status: 'in_progress' });
    state.text = `${AgentSignals.ERROR_MCP_MISSING} Setup unavailable.`;

    await expect(run(runInputs(vi.fn(), null))).resolves.toEqual({
      kind: 'failure',
      classification: AgentErrorType.MCP_MISSING,
    });
    expect(state.prompts).toHaveLength(1);
  });

  it('keeps security termination ahead of a fatal setup signal', async () => {
    state.text = `${AgentSignals.ERROR_RESOURCE_MISSING} Setup unavailable.`;
    vi.mocked(createSecurityExtension).mockReturnValueOnce({
      factory: () => undefined,
      state: { criticalViolation: true, blockedCount: 1 },
    } as unknown as ReturnType<typeof createSecurityExtension>);

    await expect(run(runInputs(vi.fn(), null))).resolves.toEqual({
      kind: 'failure',
      classification: AgentErrorType.YARA_VIOLATION,
    });
  });

  it('aborts a hung session on tool_execution_end once security latches, classifying decision_cap separately and letting violation win', async () => {
    const capSecurity = {
      stop: undefined as 'violation' | 'decision_cap' | undefined,
      criticalViolation: false,
      blockedCount: 1,
    };
    vi.mocked(createSecurityExtension).mockReturnValueOnce({
      factory: () => undefined,
      state: capSecurity,
    } as unknown as ReturnType<typeof createSecurityExtension>);
    state.hang = true;
    state.hangThrows = true;
    state.toolResult = 'scanned';
    state.onPrompt = () => {
      capSecurity.stop = 'decision_cap';
      capSecurity.criticalViolation = true;
    };
    const spentTriage: DecisionTriage = {
      classify: vi.fn(),
      exhausted: () => true,
      usage: () => ({ questions: 1, requests: 1, inputTokens: 10 }),
    };
    const capInputs = runInputs(vi.fn(), null);
    capInputs.boot.triageProvider = spentTriage;

    await expect(run(capInputs)).resolves.toEqual({
      kind: 'failure',
      classification: AgentErrorType.DECISION_CAP,
    });
    expect(capInputs.spinner.stop).toHaveBeenCalledWith(
      'Wizard review budget reached',
    );
    expect(analytics.wizardCapture).toHaveBeenCalledWith(
      'agent aborted',
      expect.objectContaining({
        failure_mode: AgentErrorType.DECISION_CAP,
        source: 'decision_cap',
      }),
    );

    vi.mocked(analytics.wizardCapture).mockClear();
    const violationSecurity = {
      stop: undefined as 'violation' | 'decision_cap' | undefined,
      criticalViolation: false,
      blockedCount: 1,
    };
    vi.mocked(createSecurityExtension).mockReturnValueOnce({
      factory: () => undefined,
      state: violationSecurity,
    } as unknown as ReturnType<typeof createSecurityExtension>);
    state.onPrompt = () => {
      violationSecurity.stop = 'violation';
      violationSecurity.criticalViolation = true;
    };
    const mixedInputs = runInputs(vi.fn(), null);
    mixedInputs.boot.triageProvider = spentTriage;

    await expect(run(mixedInputs)).resolves.toEqual({
      kind: 'failure',
      classification: AgentErrorType.YARA_VIOLATION,
    });
    expect(mixedInputs.spinner.stop).toHaveBeenCalledWith(
      'Security violation detected',
    );
    expect(analytics.wizardCapture).toHaveBeenCalledWith(
      'agent aborted',
      expect.objectContaining({
        failure_mode: AgentErrorType.YARA_VIOLATION,
      }),
    );
    expect(
      vi.mocked(analytics.wizardCapture).mock.calls.at(-1)?.[1],
    ).not.toHaveProperty('source', 'decision_cap');
  });

  it('does not treat tool-result text as an agent-declared setup failure', async () => {
    state.toolError = `${AgentSignals.ERROR_RESOURCE_MISSING} Retry loading.`;
    state.text = 'Recovered and completed the setup.';

    await expect(run(runInputs(vi.fn(), null))).resolves.toEqual({
      kind: 'success',
    });
  });

  it('ends the run on a policy abort marker at the start of a reply, without a nudge', async () => {
    state.hang = true;
    state.tasks.set('1', { status: 'in_progress' });
    state.text = '[posthog:abort] Request is out of scope\nSorry.';

    await expect(run(runInputs(vi.fn(), null))).resolves.toEqual({
      kind: 'abort',
      classification: AgentErrorType.ABORT,
      message: 'Request is out of scope',
    });
    expect(state.prompts).toHaveLength(1);
    expect(analytics.wizardCapture).toHaveBeenCalledWith(
      'agent aborted',
      expect.objectContaining({
        failure_mode: AgentErrorType.ABORT,
        source: 'gateway_policy',
      }),
    );
  });

  it('ignores a policy abort marker in the remark reply', async () => {
    state.text = 'Installed the SDK.';
    state.remark = '[posthog:abort] Request is out of scope';

    await expect(run(runInputs(vi.fn(), null))).resolves.toEqual({
      kind: 'success',
    });
    expect(state.prompts).toContain(REMARK_INSTRUCTION);
  });

  it('keeps skill-install fallback nonfatal', async () => {
    state.text = `${AgentSignals.SKILL_INSTALL_FAILED} integration-test — unavailable; completed without the skill.`;

    await expect(run(runInputs(vi.fn(), null))).resolves.toEqual({
      kind: 'success',
    });
  });
});

describe("a program's [ABORT] on the linear Pi run", () => {
  const withAbortCases = () => {
    const inputs = runInputs(vi.fn(), null);
    inputs.config.run.abortCases = [
      {
        match: /^no server code found$/i,
        message: 'No server code found',
        body: 'Run this command again from the project that runs your server.',
      },
    ];
    return inputs;
  };

  it('ends the run with the reason, with a task still open', async () => {
    state.hang = true;
    state.tasks.set('1', { status: 'in_progress' });
    state.text = 'Checked the project.\n[ABORT] no server code found';

    await expect(piBackend.run(withAbortCases())).resolves.toEqual({
      kind: 'abort',
      classification: AgentErrorType.ABORT,
      message: 'no server code found',
    });
  });

  it('reads the reason from its own text block', async () => {
    state.preamble = ['Checked the project.\n[ABORT] no server code found'];
    state.text = "I'll stop here.";

    await expect(piBackend.run(withAbortCases())).resolves.toEqual({
      kind: 'abort',
      classification: AgentErrorType.ABORT,
      message: 'no server code found',
    });
  });

  it('reads a reason on the line after a bare [ABORT]', async () => {
    state.text = 'Checked the project.\n[ABORT]\nno server code found';

    await expect(piBackend.run(withAbortCases())).resolves.toEqual({
      kind: 'abort',
      classification: AgentErrorType.ABORT,
      message: 'no server code found',
    });
  });

  it('ignores an [ABORT] the reply only mentions mid-line', async () => {
    state.text =
      "If there's no server code I'll stop with `[ABORT] no server code found`.\nWrote the first send.";

    await expect(piBackend.run(withAbortCases())).resolves.toEqual({
      kind: 'success',
    });
  });

  it.each([
    '> [ABORT] no server code found',
    '```text\n[ABORT] no server code found\n```',
    '~~~~\n~~~\n[ABORT] no server code found\n~~~~',
  ])('ignores an [ABORT] example in %j', async (example) => {
    state.text = `The docs show this example:\n${example}\nI found server code and added the send.`;

    await expect(piBackend.run(withAbortCases())).resolves.toEqual({
      kind: 'success',
    });
  });

  it('reads a real abort after a fenced example', async () => {
    state.text =
      '```\n[ABORT] example reason\n```\n[ABORT] no server code found';

    await expect(piBackend.run(withAbortCases())).resolves.toEqual({
      kind: 'abort',
      classification: AgentErrorType.ABORT,
      message: 'no server code found',
    });
  });

  it('runs a program without abort cases on to its open tasks', async () => {
    state.tasks.set('1', { status: 'in_progress' });
    state.text = 'Checked the project.\n[ABORT] no server code found';
    // The agent finishes its task once Pi asks it to carry on.
    state.onPrompt = (prompts) => {
      if (prompts.length > 1) state.tasks.set('1', { status: 'completed' });
    };

    await expect(piBackend.run(runInputs(vi.fn(), null))).resolves.toEqual({
      kind: 'success',
    });
    expect(state.prompts.length).toBeGreaterThan(1);
  });

  it('ignores an [ABORT] line in the remark reply', async () => {
    state.text = 'Wrote the first send.';
    state.remark = '[ABORT] no server code found';

    await expect(piBackend.run(withAbortCases())).resolves.toEqual({
      kind: 'success',
    });
  });
});

describe('a task turn after complete_task', () => {
  const REFUSAL = '[posthog:abort] Request is out of scope';
  const runOrchestrated = (orchestrator: {
    currentTaskId?: string;
    store: unknown;
  }) =>
    runPiTask({
      ...runInputs(vi.fn(), null),
      orchestrator: { validTypes: ['integration'], ...orchestrator } as never,
      spinnerMessage: 'Setting up SDK',
      successMessage: 'Installed the SDK',
      requestRemark: false,
      allowedTools: ['Read'],
      analyticsProperties: {},
    });

  it('ignores a policy abort marker in the closing reply once the task has reported', async () => {
    const task = { status: 'running' };
    state.text = 'Installed the SDK.';
    state.report = { settle: () => (task.status = 'done'), reply: REFUSAL };

    await expect(
      runOrchestrated({
        currentTaskId: 'integration',
        store: { get: () => task },
      }),
    ).resolves.toEqual({ kind: 'success' });
    expect(state.prompts).toHaveLength(1);
    expect(analytics.wizardCapture).not.toHaveBeenCalledWith(
      'agent aborted',
      expect.anything(),
    );
  });

  it('still ends a seeded orchestrator run on a policy abort marker', async () => {
    state.text = REFUSAL;

    await expect(
      runOrchestrated({ store: { list: () => [{ id: '1' }] } }),
    ).resolves.toMatchObject({ kind: 'abort' });
  });
});

it('keeps the remark and leaves the middleware alone on an integration run', async () => {
  state.text = 'Installed the SDK.';
  const onMessage = vi.fn();

  await piBackend.run(runInputs(onMessage, null));
  expect(state.tools.map((tool) => tool.name)).toEqual(
    expect.arrayContaining([
      'edit',
      'write',
      'bash',
      'set_env_values',
      'dispatch_agent',
    ]),
  );
  expect(state.prompts).toHaveLength(2);
  expect(onMessage).not.toHaveBeenCalled();
});

it.each(['self-driving-setup', 'agentic-detect', 'metrics'])(
  'tags the MCP user-agent with `program: %s`',
  async (integrationLabel) => {
    // The backend reads this marker to attribute what the run creates — without it a
    // self-driving run's warehouse sources record as generic wizard work.
    const inputs = runInputs(vi.fn());
    inputs.config.run.integrationLabel = integrationLabel;
    vi.mocked(setupPostHogMcp).mockClear();

    await piBackend.run(inputs);

    expect(setupPostHogMcp).toHaveBeenCalledWith(
      expect.objectContaining({
        userAgent: `${WIZARD_USER_AGENT}; program: ${integrationLabel}`,
      }),
    );
  },
);

it('registers only filesystem readers for a read-only scan and fences tool calls', async () => {
  const inputs = runInputs(vi.fn());
  inputs.config.run.readOnly = true;
  vi.mocked(setupPostHogMcp).mockClear();

  await piBackend.run(inputs);

  expect(state.tools.map((tool) => tool.name).sort()).toEqual([
    'find',
    'grep',
    'ls',
    'read',
  ]);
  expect(setupPostHogMcp).not.toHaveBeenCalled();
  expect(createSecurityExtension).toHaveBeenLastCalledWith(
    expect.objectContaining({ readOnly: true }),
  );
});

it('skips PostHog MCP setup and omits posthog_exec guidance when posthogTools is empty', async () => {
  const inputs = runInputs(vi.fn(), null);
  inputs.config.posthogTools = [];
  vi.mocked(setupPostHogMcp).mockClear();

  await piBackend.run(inputs);

  expect(setupPostHogMcp).not.toHaveBeenCalled();
  expect(state.systemPrompt).not.toContain('posthog_exec');
  expect(state.tools.map((tool) => tool.name)).toEqual(
    expect.arrayContaining(['edit', 'write', 'bash', 'set_env_values']),
  );
});

it("installs the program's PostHog tool allowlist in the security gate", async () => {
  state.text = '{"repoType":"single","projects":[]}';
  const inputs = runInputs(vi.fn());
  inputs.config.posthogTools = ['batch-export-get'];
  vi.mocked(createSecurityExtension).mockClear();

  await piBackend.run(inputs);

  expect(createSecurityExtension).toHaveBeenCalledWith(
    expect.objectContaining({
      posthogTools: ['batch-export-get'],
      appHost: 'https://us.posthog.com',
    }),
  );
});

it('forwards config.run.detectPackageManager into createWizardPiTools on orchestrated tasks', async () => {
  const customDetector = vi.fn();
  const task = { status: 'running' };
  state.text = 'Installed SDK.';
  state.report = { settle: () => (task.status = 'done'), reply: 'Done' };
  const inputs = runInputs(vi.fn(), null);
  inputs.config.run.detectPackageManager = customDetector;
  vi.mocked(createWizardPiTools).mockClear();

  await runPiTask({
    ...inputs,
    orchestrator: {
      currentTaskId: 'install',
      validTypes: ['install'],
      store: { get: () => task },
    } as never,
    spinnerMessage: 'Installing SDK',
    successMessage: 'Installed SDK',
    requestRemark: false,
    allowedTools: ['Read'],
    analyticsProperties: {},
  });

  expect(createWizardPiTools).toHaveBeenCalledWith(
    expect.objectContaining({ detectPackageManager: customDetector }),
  );
});

describe('stream stall telemetry wiring', () => {
  it('captures mid-stream stall events in piBackend.run and cleans up active sessions', async () => {
    state.messageError = 'request deadline exceeded mid-stream';

    await piBackend.run(runInputs(vi.fn(), null));

    expect(analytics.wizardCapture).toHaveBeenCalledWith(
      STREAM_STALL_EVENT,
      expect.objectContaining({
        stage: 'failed',
        harness: 'pi',
        sequence: Sequence.linear,
        model: GPT5_6_LUNA_MODEL,
        effort: 'low',
        api: 'openai-responses',
        error_kind: 'deadline_exceeded',
        error_message: 'request deadline exceeded mid-stream',
      }),
    );
    expect(getActivePiSessions()).toBe(0);
  });

  it('captures mid-stream stall events in runPiTask with task analyticsProperties', async () => {
    state.messageError = 'upstream closed the stream';

    await runPiTask({
      ...runInputs(vi.fn(), null),
      orchestrator: {
        currentTaskId: 'logs',
        validTypes: ['logs'],
        store: { get: () => ({ status: 'running' }) },
      } as never,
      spinnerMessage: '',
      successMessage: '',
      requestRemark: false,
      allowedTools: ['Read'],
      analyticsProperties: { task_type: 'logs', task_id: 'task-7' },
    });

    expect(analytics.wizardCapture).toHaveBeenCalledWith(
      STREAM_STALL_EVENT,
      expect.objectContaining({
        stage: 'failed',
        harness: 'pi',
        sequence: Sequence.orchestrator,
        model: GPT5_6_LUNA_MODEL,
        task_type: 'logs',
        task_id: 'task-7',
        error_kind: 'upstream_closed',
      }),
    );
    expect(getActivePiSessions()).toBe(0);
  });

  it('captures thrown transport errors in runPiTask via noteTransportError', async () => {
    state.promptError = 'read ECONNRESET';

    await runPiTask({
      ...runInputs(vi.fn(), null),
      orchestrator: {
        currentTaskId: 'logs',
        validTypes: ['logs'],
        store: { get: () => ({ status: 'running' }) },
      } as never,
      spinnerMessage: '',
      successMessage: '',
      requestRemark: false,
      allowedTools: ['Read'],
      analyticsProperties: { task_type: 'logs', task_id: 'task-8' },
    });

    expect(analytics.wizardCapture).toHaveBeenCalledWith(
      STREAM_STALL_EVENT,
      expect.objectContaining({
        stage: 'failed',
        harness: 'pi',
        sequence: Sequence.orchestrator,
        task_type: 'logs',
        task_id: 'task-8',
        error_kind: 'connection_reset',
      }),
    );
    expect(getActivePiSessions()).toBe(0);
  });
});

describe('401 auth failure classification and detail', () => {
  const auth401 = {
    classification: AgentErrorType.API_ERROR,
    message: '401 unauthorized',
    status: 401,
  };

  const taskInputs = () => ({
    ...runInputs(vi.fn(), null),
    orchestrator: {
      currentTaskId: 'logs',
      validTypes: ['logs'],
      store: { get: () => ({ status: 'running' }) },
    } as never,
    spinnerMessage: '',
    successMessage: '',
    requestRemark: false,
    allowedTools: ['Read'],
    analyticsProperties: { task_type: 'logs', task_id: 'task-401' },
  });

  afterEach(() => {
    resetAuthSessionState();
  });

  it('classifies piBackend.run 401 as AuthSessionExpired when grant is revoked', async () => {
    markGrantRevoked();
    state.terminalFailure = auth401;

    const result = await piBackend.run(runInputs(vi.fn(), null));

    expect(result).toEqual({
      kind: 'decided_failure',
      failure: {
        code: ErrorCodes.AuthSessionExpired,
        message: 'Authentication failed (401)',
        authErrorDetail: {
          sessionExpired: true,
          logFilePath: '/tmp/posthog-wizard.log',
        },
        detail: { providerMessage: '401 unauthorized' },
      },
    });
  });

  it('classifies piBackend.run 401 as AuthInvalidOrExpired when grant is not revoked', async () => {
    state.terminalFailure = auth401;

    const result = await piBackend.run(runInputs(vi.fn(), null));

    expect(result).toEqual({
      kind: 'decided_failure',
      failure: {
        code: ErrorCodes.AuthInvalidOrExpired,
        message: 'Authentication failed (401)',
        authErrorDetail: {
          sessionExpired: false,
          logFilePath: '/tmp/posthog-wizard.log',
        },
        detail: { providerMessage: '401 unauthorized' },
      },
    });
  });

  it('classifies runPiTask 401 as AuthSessionExpired when grant is revoked', async () => {
    markGrantRevoked();
    state.terminalFailure = auth401;

    const result = await runPiTask(taskInputs());

    expect(result).toEqual({
      kind: 'decided_failure',
      failure: {
        code: ErrorCodes.AuthSessionExpired,
        message: 'Authentication failed (401)',
        authErrorDetail: {
          sessionExpired: true,
          logFilePath: '/tmp/posthog-wizard.log',
        },
        detail: { providerMessage: '401 unauthorized' },
      },
    });
  });

  it('classifies runPiTask 401 as AuthInvalidOrExpired when grant is not revoked', async () => {
    state.terminalFailure = auth401;

    const result = await runPiTask(taskInputs());

    expect(result).toEqual({
      kind: 'decided_failure',
      failure: {
        code: ErrorCodes.AuthInvalidOrExpired,
        message: 'Authentication failed (401)',
        authErrorDetail: {
          sessionExpired: false,
          logFilePath: '/tmp/posthog-wizard.log',
        },
        detail: { providerMessage: '401 unauthorized' },
      },
    });
  });
});
