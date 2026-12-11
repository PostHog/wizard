import { streamMcpPrompt } from '@agent';
import type { McpPromptChunk } from '@agent/types';
import {
  configureGatewayCredentialsForCI,
  resetGatewaySession,
} from '@agent/gateway-session';
import { HostResolution } from '@shared/host-resolution';

type MockListener = (event: Record<string, unknown>) => void;

const {
  mockCreateAgentSession,
  mockDefaultResourceLoader,
  mockResourceReload,
  mockSessionManagerInMemory,
  mockSettingsInMemory,
  mockSetupPostHogMcp,
  mockFetchInstructions,
  mockCreateGatewayRuntime,
  mockExtensionFactory,
  mockMcpCleanup,
  sessionDriver,
} = vi.hoisted(() => {
  const extensionFactory = vi.fn();
  const mcpCleanup = vi.fn();
  const resourceReload = vi.fn().mockResolvedValue(undefined);
  return {
    mockCreateAgentSession: vi.fn(),
    mockDefaultResourceLoader: vi.fn(),
    mockResourceReload: resourceReload,
    mockSessionManagerInMemory: vi.fn(),
    mockSettingsInMemory: vi.fn(),
    mockSetupPostHogMcp: vi.fn(),
    mockFetchInstructions: vi.fn(),
    mockCreateGatewayRuntime: vi.fn(),
    mockExtensionFactory: extensionFactory,
    mockMcpCleanup: mcpCleanup,
    sessionDriver: {
      current: null as
        | null
        | ((
            prompt: string,
            emit: MockListener,
            controls: { abort: ReturnType<typeof vi.fn> },
          ) => Promise<void> | void),
    },
  };
});

vi.mock('@earendil-works/pi-coding-agent', () => ({
  createAgentSession: mockCreateAgentSession,
  DefaultResourceLoader: mockDefaultResourceLoader,
  SessionManager: {
    inMemory: mockSessionManagerInMemory,
  },
  SettingsManager: {
    inMemory: mockSettingsInMemory,
  },
  getAgentDir: () => '/mock/pi-agent-dir',
}));

vi.mock('../runner/harness/pi/mcp', () => ({
  setupPostHogMcp: mockSetupPostHogMcp,
  fetchInstructions: mockFetchInstructions,
}));

vi.mock('../runner/harness/pi/gateway', async (importOriginal) => {
  const actual = await importOriginal<
    typeof import('../runner/harness/pi/gateway')
  >();
  return {
    ...actual,
    createGatewayRuntime: mockCreateGatewayRuntime,
  };
});

function makeMockSession() {
  let listener: MockListener | null = null;
  const abort = vi.fn().mockResolvedValue(undefined);
  const dispose = vi.fn();
  const unsubscribe = vi.fn(() => {
    listener = null;
  });
  const bindExtensions = vi.fn().mockResolvedValue(undefined);
  const prompt = vi.fn(async (text: string) => {
    const emit: MockListener = (event) => {
      listener?.(event);
    };
    await sessionDriver.current?.(text, emit, { abort });
  });
  const subscribe = vi.fn((fn: MockListener) => {
    listener = fn;
    return unsubscribe;
  });
  return {
    session: {
      bindExtensions,
      subscribe,
      prompt,
      abort,
      dispose,
    },
    abort,
    dispose,
    unsubscribe,
    bindExtensions,
    prompt,
  };
}

async function consume(
  overrides: Partial<Parameters<typeof streamMcpPrompt>[0]> = {},
): Promise<McpPromptChunk[]> {
  const chunks: McpPromptChunk[] = [];
  for await (const chunk of streamMcpPrompt({
    prompt: 'List events',
    credentials: {
      accessToken: 'test-access-token',
      projectApiKey: 'test-project-key',
      projectId: 1,
      host: HostResolution.fromRegion('us'),
    },
    signal: new AbortController().signal,
    programId: 'mcp-tutorial',
    ...overrides,
  })) {
    chunks.push(chunk);
  }
  return chunks;
}

describe('public agent prompt stream', () => {
  let mockSession: ReturnType<typeof makeMockSession>;

  beforeEach(() => {
    configureGatewayCredentialsForCI(
      'test-gateway-token',
      1,
      'https://ai-gateway.us.posthog.com',
    );
    mockMcpCleanup.mockReset();
    mockExtensionFactory.mockReset();
    mockResourceReload.mockReset().mockResolvedValue(undefined);
    mockDefaultResourceLoader.mockReset().mockImplementation((opts) => ({
      opts,
      reload: mockResourceReload,
    }));
    mockSettingsInMemory.mockReset().mockImplementation((overrides, opts) => ({
      __kind: 'in-memory-settings',
      overrides,
      opts,
    }));
    mockSessionManagerInMemory
      .mockReset()
      .mockImplementation((cwd: string) => ({
        __kind: 'in-memory-session',
        cwd,
        id: Symbol('session-manager'),
      }));
    mockSetupPostHogMcp.mockReset().mockResolvedValue({
      extensionFactory: mockExtensionFactory,
      cleanup: mockMcpCleanup,
    });
    mockFetchInstructions
      .mockReset()
      .mockResolvedValue('Use posthog_exec to query PostHog.');
    mockCreateGatewayRuntime.mockReset().mockImplementation((provider) =>
      Promise.resolve({
        provider,
        getModel: vi.fn((_provider: string, id: string) => ({
          id,
          provider: 'posthog-gateway',
        })),
      }),
    );

    mockSession = makeMockSession();
    mockCreateAgentSession
      .mockReset()
      .mockImplementation(() =>
        Promise.resolve({ session: mockSession.session }),
      );
    sessionDriver.current = null;
  });

  afterEach(() => {
    resetGatewaySession();
    vi.restoreAllMocks();
  });

  it('streams text, normalized posthog_exec tool calls and results, and done with sessionId', async () => {
    sessionDriver.current = (_prompt, emit) => {
      emit({
        type: 'message_update',
        assistantMessageEvent: { type: 'text_delta', delta: 'Checking ' },
      });
      emit({
        type: 'message_update',
        assistantMessageEvent: { type: 'text_delta', delta: 'events…' },
      });
      emit({
        type: 'message_end',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'Checking events…' }],
          stopReason: 'toolUse',
        },
      });
      emit({
        type: 'tool_execution_start',
        toolCallId: 'tc-1',
        toolName: 'posthog_exec',
        args: { command: 'call query-trends {"event":"signup"}' },
      });
      emit({
        type: 'tool_execution_end',
        toolCallId: 'tc-1',
        toolName: 'posthog_exec',
        result: { content: [{ type: 'text', text: '{"total":42}' }] },
        isError: false,
      });
      emit({
        type: 'turn_end',
        message: { role: 'assistant' },
        toolResults: [],
      });
      emit({
        type: 'message_end',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'Found three events.' }],
          stopReason: 'stop',
        },
      });
    };

    const chunks = await consume();

    expect(chunks).toEqual([
      { kind: 'text', text: 'Checking events…' },
      {
        kind: 'tool-call',
        toolName: 'exec',
        detail: '{"command":"call query-trends {\\"event\\":\\"signup\\"}"}',
        command: 'call query-trends {"event":"signup"}',
      },
      { kind: 'tool-result', toolName: 'exec', detail: '{"total":42}' },
      { kind: 'text', text: 'Found three events.' },
      { kind: 'done', sessionId: expect.any(String) },
    ]);
    expect(mockSession.bindExtensions).toHaveBeenCalledWith({});
    expect(mockSession.dispose).toHaveBeenCalledTimes(1);
    expect(mockMcpCleanup).toHaveBeenCalledTimes(1);
  });

  it('rejects when gatewayAuth fails', async () => {
    resetGatewaySession();

    await expect(consume({ programId: undefined })).rejects.toThrow(
      'this run has no program to attribute its spend to',
    );
    expect(mockCreateAgentSession).not.toHaveBeenCalled();
    expect(mockSetupPostHogMcp).not.toHaveBeenCalled();
  });

  it('isolates Pi with noTools builtin, empty customTools, in-memory settings, and disk-free loader', async () => {
    await consume();

    expect(mockSettingsInMemory).toHaveBeenCalledWith(
      {},
      { projectTrusted: false },
    );
    const settingsInstance = mockSettingsInMemory.mock.results[0].value;
    expect(mockDefaultResourceLoader).toHaveBeenCalledWith(
      expect.objectContaining({
        settingsManager: settingsInstance,
        noExtensions: true,
        noSkills: true,
        noContextFiles: true,
        noPromptTemplates: true,
        noThemes: true,
        extensionFactories: [mockExtensionFactory],
        systemPrompt: expect.stringContaining(
          'Use posthog_exec to query PostHog.',
        ),
      }),
    );
    expect(mockResourceReload).toHaveBeenCalledTimes(1);
    expect(mockCreateAgentSession).toHaveBeenCalledWith(
      expect.objectContaining({
        noTools: 'builtin',
        customTools: [],
        settingsManager: settingsInstance,
      }),
    );
    // Gateway headers carry 1M context beta and program attribution properties.
    const registeredProvider = mockCreateGatewayRuntime.mock.calls[0][0];
    expect(registeredProvider.headers).toMatchObject({
      'anthropic-beta': 'context-1m-2025-08-07',
      'X-PostHog-Properties': expect.stringContaining(
        '"program_id":"mcp-tutorial"',
      ),
    });
  });

  it('reuses SessionManager on resumeSessionId hit and evicts the oldest past 8 sessions', async () => {
    const doneId = (chunks: McpPromptChunk[]) => {
      const done = chunks.find((c) => c.kind === 'done');
      return done && done.kind === 'done' ? done.sessionId : undefined;
    };

    const ids: string[] = [];
    const managersById = new Map<string, unknown>();

    for (let i = 0; i < 8; i++) {
      mockSession = makeMockSession();
      const id = doneId(await consume());
      if (!id) throw new Error('expected done sessionId');
      ids.push(id);
      managersById.set(
        id,
        mockCreateAgentSession.mock.calls.at(-1)?.[0].sessionManager,
      );
    }

    // Touching session 0 refreshes its LRU position so session 1 becomes oldest.
    mockSession = makeMockSession();
    const resumedId = doneId(await consume({ resumeSessionId: ids[0] }));
    expect(resumedId).toBe(ids[0]);
    expect(mockCreateAgentSession.mock.calls.at(-1)?.[0].sessionManager).toBe(
      managersById.get(ids[0]),
    );

    // A 9th fresh session evicts session 1, keeping session 0 alive.
    mockSession = makeMockSession();
    await consume();

    mockSession = makeMockSession();
    await consume({ resumeSessionId: ids[0] });
    expect(mockCreateAgentSession.mock.calls.at(-1)?.[0].sessionManager).toBe(
      managersById.get(ids[0]),
    );

    mockSession = makeMockSession();
    const evictedRetryId = doneId(await consume({ resumeSessionId: ids[1] }));
    expect(evictedRetryId).not.toBe(ids[1]);
    expect(
      mockCreateAgentSession.mock.calls.at(-1)?.[0].sessionManager,
    ).not.toBe(managersById.get(ids[1]));
  });

  it('aborts at MAX_TURNS = 30 and yields an error chunk without done', async () => {
    sessionDriver.current = (_prompt, emit) => {
      for (let i = 0; i < 30; i++) {
        emit({
          type: 'turn_end',
          message: { role: 'assistant' },
          toolResults: [],
        });
      }
    };

    const chunks = await consume();

    expect(mockSession.abort).toHaveBeenCalledTimes(1);
    expect(chunks).toEqual([
      {
        kind: 'error',
        text: expect.stringContaining('30'),
      },
    ]);
  });

  it('reports terminal assistant error turns without yielding done', async () => {
    sessionDriver.current = (_prompt, emit) => {
      emit({
        type: 'message_end',
        message: {
          role: 'assistant',
          content: [],
          stopReason: 'error',
          errorMessage: '429 rate limit exceeded',
        },
      });
    };

    const chunks = await consume();

    expect(chunks).toEqual([
      { kind: 'error', text: '429 rate limit exceeded' },
    ]);
  });

  it('cleans up mcpSetup and abort listener when prompt throws', async () => {
    const controller = new AbortController();
    const removeSpy = vi.spyOn(controller.signal, 'removeEventListener');
    sessionDriver.current = (_prompt, emit) => {
      emit({
        type: 'message_update',
        assistantMessageEvent: { type: 'text_delta', delta: 'Partial output' },
      });
      throw new Error('Pi stream dropped');
    };

    const chunks = await consume({ signal: controller.signal });

    expect(chunks).toEqual([
      { kind: 'text', text: 'Partial output' },
      { kind: 'error', text: 'Pi stream dropped' },
    ]);
    expect(mockMcpCleanup).toHaveBeenCalledTimes(1);
    expect(mockSession.dispose).toHaveBeenCalledTimes(1);
    expect(mockSession.unsubscribe).toHaveBeenCalledTimes(1);
    expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function));
  });

  it('exits cleanly without calling prompt when signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();

    const chunks = await consume({ signal: controller.signal });

    expect(chunks).toEqual([]);
    expect(mockCreateAgentSession).not.toHaveBeenCalled();
    expect(mockSession.prompt).not.toHaveBeenCalled();
  });

  it('aborts session and cleans up mcpSetup and abort listener when signal aborts mid-run', async () => {
    const controller = new AbortController();
    const removeSpy = vi.spyOn(controller.signal, 'removeEventListener');
    sessionDriver.current = async () => {
      controller.abort();
      await new Promise((resolve) => setImmediate(resolve));
    };

    const chunks = await consume({ signal: controller.signal });

    expect(chunks).toEqual([]);
    expect(mockSession.abort).toHaveBeenCalledTimes(1);
    expect(mockMcpCleanup).toHaveBeenCalledTimes(1);
    expect(mockSession.dispose).toHaveBeenCalledTimes(1);
    expect(removeSpy).toHaveBeenCalledWith('abort', expect.any(Function));
  });
});
