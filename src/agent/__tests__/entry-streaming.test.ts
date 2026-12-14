import type { SessionManager } from '@earendil-works/pi-coding-agent';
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
            controls: {
              abort: ReturnType<typeof vi.fn>;
              sessionManager: SessionManager;
            },
          ) => Promise<void> | void),
    },
  };
});

vi.mock('@earendil-works/pi-coding-agent', async (importOriginal) => {
  const actual = await importOriginal<
    typeof import('@earendil-works/pi-coding-agent')
  >();
  return {
    createAgentSession: mockCreateAgentSession,
    DefaultResourceLoader: mockDefaultResourceLoader,
    SessionManager: actual.SessionManager,
    SettingsManager: {
      inMemory: mockSettingsInMemory,
    },
    getAgentDir: () => '/mock/pi-agent-dir',
  };
});

vi.mock('../runner/harness/pi/mcp', () => ({
  setupPostHogMcp: mockSetupPostHogMcp,
  fetchInstructions: mockFetchInstructions,
}));

vi.mock('@agent/runner/harness/pi/gateway', async (importOriginal) => {
  const actual = await importOriginal<
    typeof import('@agent/runner/harness/pi/gateway')
  >();
  return {
    ...actual,
    createGatewayRuntime: mockCreateGatewayRuntime,
  };
});

function makeMockSession() {
  let listener: MockListener | null = null;
  let activeSessionManager: SessionManager | undefined;
  const abort = vi.fn().mockResolvedValue(undefined);
  const dispose = vi.fn();
  const extensionEmit = vi.fn().mockResolvedValue(undefined);
  const unsubscribe = vi.fn(() => {
    listener = null;
  });
  const bindExtensions = vi.fn().mockResolvedValue(undefined);
  const prompt = vi.fn(async (text: string) => {
    const emit: MockListener = (event) => {
      listener?.(event);
    };
    if (!activeSessionManager) {
      throw new Error('sessionManager was not attached to mock session');
    }
    await sessionDriver.current?.(text, emit, {
      abort,
      sessionManager: activeSessionManager,
    });
  });
  const subscribe = vi.fn((fn: MockListener) => {
    listener = fn;
    return unsubscribe;
  });
  return {
    attachSessionManager(sessionManager: SessionManager) {
      activeSessionManager = sessionManager;
    },
    session: {
      bindExtensions,
      subscribe,
      prompt,
      abort,
      dispose,
      extensionRunner: {
        emit: extensionEmit,
      },
    },
    abort,
    dispose,
    extensionEmit,
    unsubscribe,
    bindExtensions,
    prompt,
  };
}

function makeUserMessage(text: string, timestamp: number) {
  return {
    role: 'user' as const,
    content: [{ type: 'text' as const, text }],
    timestamp,
  };
}

function makeAssistantMessage(
  text: string,
  timestamp: number,
  stopReason: 'stop' | 'error' = 'stop',
) {
  return {
    role: 'assistant' as const,
    content: [{ type: 'text' as const, text }],
    api: 'anthropic-messages' as const,
    provider: 'posthog-gateway',
    model: 'claude-sonnet-4-6',
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        total: 0,
      },
    },
    stopReason,
    timestamp,
  };
}

function extractMessageTexts(sessionManager: SessionManager): string[] {
  return sessionManager.buildSessionContext().messages.map((message) => {
    if (!('content' in message)) return '';
    const { content } = message;
    if (typeof content === 'string') return content;
    if (!Array.isArray(content)) return '';
    let text = '';
    for (const block of content) {
      if (block.type === 'text') text += block.text;
    }
    return text;
  });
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
      .mockImplementation((opts: { sessionManager: SessionManager }) => {
        mockSession.attachSessionManager(opts.sessionManager);
        return Promise.resolve({ session: mockSession.session });
      });
    sessionDriver.current = null;
  });

  afterEach(() => {
    resetGatewaySession();
    vi.restoreAllMocks();
  });

  it('streams text, normalized posthog_exec tool calls and results, and done with sessionId', async () => {
    sessionDriver.current = (_prompt, emit) => {
      emit({ type: 'turn_start' });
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
      emit({ type: 'turn_start' });
      emit({
        type: 'message_end',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'Found three events.' }],
          stopReason: 'stop',
        },
      });
      emit({
        type: 'turn_end',
        message: { role: 'assistant' },
        toolResults: [],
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
    expect(mockSession.extensionEmit).toHaveBeenCalledWith({
      type: 'session_shutdown',
      reason: 'quit',
    });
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

  it('rehydrates cloned session history on resumeSessionId hit and evicts the oldest past 8 sessions', async () => {
    const doneId = (chunks: McpPromptChunk[]) => {
      const done = chunks.find((c) => c.kind === 'done');
      return done && done.kind === 'done' ? done.sessionId : undefined;
    };

    const ids: string[] = [];
    const managersById = new Map<string, SessionManager>();

    for (let i = 0; i < 8; i++) {
      mockSession = makeMockSession();
      sessionDriver.current = (_prompt, _emit, { sessionManager }) => {
        sessionManager.appendMessage(makeUserMessage(`session-${i}`, i + 1));
      };
      const id = doneId(await consume());
      if (!id) throw new Error('expected done sessionId');
      ids.push(id);
      managersById.set(
        id,
        mockCreateAgentSession.mock.calls.at(-1)?.[0]
          .sessionManager as SessionManager,
      );
    }

    // Touching session 0 refreshes its LRU position so session 1 becomes oldest.
    mockSession = makeMockSession();
    sessionDriver.current = null;
    const resumedId = doneId(await consume({ resumeSessionId: ids[0] }));
    const resumedManager = mockCreateAgentSession.mock.calls.at(-1)?.[0]
      .sessionManager as SessionManager;
    expect(resumedId).toBe(ids[0]);
    expect(resumedManager).not.toBe(managersById.get(ids[0]));
    expect(extractMessageTexts(resumedManager)).toEqual(['session-0']);

    // A 9th fresh session evicts session 1, keeping session 0 alive.
    mockSession = makeMockSession();
    sessionDriver.current = (_prompt, _emit, { sessionManager }) => {
      sessionManager.appendMessage(makeUserMessage('session-8', 9));
    };
    await consume();

    mockSession = makeMockSession();
    sessionDriver.current = null;
    await consume({ resumeSessionId: ids[0] });
    const keptManager = mockCreateAgentSession.mock.calls.at(-1)?.[0]
      .sessionManager as SessionManager;
    expect(extractMessageTexts(keptManager)).toEqual(['session-0']);

    mockSession = makeMockSession();
    sessionDriver.current = null;
    const evictedRetryId = doneId(await consume({ resumeSessionId: ids[1] }));
    const evictedManager = mockCreateAgentSession.mock.calls.at(-1)?.[0]
      .sessionManager as SessionManager;
    expect(evictedRetryId).not.toBe(ids[1]);
    expect(extractMessageTexts(evictedManager)).toEqual([]);
  });

  it('keeps cached snapshot unmutated when a resumed follow-up fails or hits the turn limit', async () => {
    let cleanLeafId: string | null = null;
    sessionDriver.current = (_prompt, emit, { sessionManager }) => {
      emit({ type: 'turn_start' });
      sessionManager.appendMessage(makeUserMessage('T1 prompt', 1));
      cleanLeafId = sessionManager.appendMessage(
        makeAssistantMessage('A1 answer', 2),
      );
      emit({
        type: 'message_end',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'A1 answer' }],
          stopReason: 'stop',
        },
      });
    };

    const turn1Chunks = await consume();
    const doneChunk = turn1Chunks.find((c) => c.kind === 'done');
    expect(doneChunk?.kind).toBe('done');
    const sessionId =
      doneChunk && doneChunk.kind === 'done' ? doneChunk.sessionId : undefined;
    expect(sessionId).toBeTruthy();

    // Failed follow-up mutates its own SessionManager in place, then errors out.
    mockSession = makeMockSession();
    sessionDriver.current = (_prompt, emit, { sessionManager }) => {
      emit({ type: 'turn_start' });
      sessionManager.appendMessage(makeUserMessage('T2 failed prompt', 3));
      sessionManager.appendMessage(
        makeAssistantMessage('T2 partial error', 4, 'error'),
      );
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

    const turn2Chunks = await consume({ resumeSessionId: sessionId });
    expect(turn2Chunks).toEqual([
      { kind: 'error', text: '429 rate limit exceeded' },
    ]);

    // Turn-capped follow-up also mutates its own SessionManager, then aborts.
    mockSession = makeMockSession();
    sessionDriver.current = (_prompt, emit, { sessionManager }) => {
      sessionManager.appendMessage(makeUserMessage('T3 capped prompt', 5));
      for (let i = 0; i < 31; i++) {
        emit({ type: 'turn_start' });
      }
    };

    const turn3Chunks = await consume({ resumeSessionId: sessionId });
    expect(turn3Chunks).toEqual([
      { kind: 'error', text: expect.stringContaining('30') },
    ]);

    // Next retry starts cleanly from Turn 1's committed snapshot and preserves leaf/parent links.
    mockSession = makeMockSession();
    let seenBeforeRetry: string[] = [];
    let seenLeafId: string | null = null;
    let nextEntryParentId: string | null = null;
    sessionDriver.current = (_prompt, _emit, { sessionManager }) => {
      seenBeforeRetry = extractMessageTexts(sessionManager);
      seenLeafId = sessionManager.getLeafId();
      const nextId = sessionManager.appendMessage(
        makeUserMessage('T4 retry prompt', 6),
      );
      nextEntryParentId = sessionManager.getEntry(nextId)?.parentId ?? null;
    };

    const turn4Chunks = await consume({ resumeSessionId: sessionId });
    expect(turn4Chunks).toEqual([{ kind: 'done', sessionId }]);
    expect(seenBeforeRetry).toEqual(['T1 prompt', 'A1 answer']);
    expect(seenLeafId).toBe(cleanLeafId);
    expect(nextEntryParentId).toBe(cleanLeafId);
  });

  it('completes cleanly with done and sessionId when finishing on turn 30', async () => {
    sessionDriver.current = (_prompt, emit) => {
      for (let i = 0; i < 30; i++) {
        emit({ type: 'turn_start' });
        emit({
          type: 'turn_end',
          message: { role: 'assistant' },
          toolResults: [],
        });
      }
      emit({
        type: 'message_end',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'Finished on turn 30.' }],
          stopReason: 'stop',
        },
      });
    };

    const chunks = await consume();

    expect(mockSession.abort).not.toHaveBeenCalled();
    expect(chunks).toEqual([
      { kind: 'text', text: 'Finished on turn 30.' },
      { kind: 'done', sessionId: expect.any(String) },
    ]);
  });

  it('aborts when turn 31 starts and yields an error chunk without done', async () => {
    sessionDriver.current = (_prompt, emit) => {
      for (let i = 0; i < 31; i++) {
        emit({ type: 'turn_start' });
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

  it('emits session_shutdown before session.dispose and mcpSetup.cleanup on exit', async () => {
    const order: string[] = [];
    mockSession.extensionEmit.mockImplementation((event) => {
      order.push(`emit:${(event as { type?: string }).type}`);
      return Promise.resolve();
    });
    mockSession.dispose.mockImplementation(() => {
      order.push('dispose');
    });
    mockMcpCleanup.mockImplementation(() => {
      order.push('mcpCleanup');
    });

    const chunks = await consume();

    expect(chunks).toEqual([{ kind: 'done', sessionId: expect.any(String) }]);
    expect(mockSession.extensionEmit).toHaveBeenCalledWith({
      type: 'session_shutdown',
      reason: 'quit',
    });
    expect(order).toEqual(['emit:session_shutdown', 'dispose', 'mcpCleanup']);
  });

  it('still runs dispose and mcpSetup.cleanup when session_shutdown listener rejects', async () => {
    mockSession.extensionEmit.mockRejectedValueOnce(
      new Error('shutdown listener failed'),
    );
    sessionDriver.current = () => {
      throw new Error('prompt failed');
    };

    const chunks = await consume();

    expect(chunks).toEqual([{ kind: 'error', text: 'prompt failed' }]);
    expect(mockSession.dispose).toHaveBeenCalledTimes(1);
    expect(mockMcpCleanup).toHaveBeenCalledTimes(1);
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

  it('aborts in-flight prompt and cleans up when consumer breaks early without signal abort', async () => {
    let releasePrompt!: () => void;
    sessionDriver.current = (_prompt, emit) => {
      emit({
        type: 'tool_execution_start',
        toolCallId: 'tc-1',
        toolName: 'posthog_exec',
        args: { command: 'search trends' },
      });
      return new Promise<void>((resolve) => {
        releasePrompt = resolve;
      });
    };
    mockSession.abort.mockImplementation(() => {
      releasePrompt?.();
      return Promise.resolve();
    });

    const received: McpPromptChunk[] = [];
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
    })) {
      received.push(chunk);
      if (chunk.kind === 'tool-call') break;
    }

    expect(received).toHaveLength(1);
    expect(mockSession.abort).toHaveBeenCalledTimes(1);
    expect(mockSession.extensionEmit).toHaveBeenCalledWith({
      type: 'session_shutdown',
      reason: 'quit',
    });
    expect(mockSession.dispose).toHaveBeenCalledTimes(1);
    expect(mockMcpCleanup).toHaveBeenCalledTimes(1);
  });

  it('falls back to project system prompt and still streams when fetchInstructions rejects', async () => {
    mockFetchInstructions.mockRejectedValueOnce(
      new Error('MCP handshake failed'),
    );
    sessionDriver.current = (_prompt, emit) => {
      emit({ type: 'turn_start' });
      emit({
        type: 'message_end',
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'Fallback answer.' }],
          stopReason: 'stop',
        },
      });
    };

    const chunks = await consume();

    expect(chunks).toEqual([
      { kind: 'text', text: 'Fallback answer.' },
      { kind: 'done', sessionId: expect.any(String) },
    ]);
    const loaderOpts = mockDefaultResourceLoader.mock.calls[0]?.[0] as {
      systemPrompt: string;
    };
    expect(loaderOpts.systemPrompt).toContain(
      'Use the `posthog_exec` tool to query and create PostHog resources against this project:',
    );
    expect(loaderOpts.systemPrompt).toContain('- Project ID: 1');
    expect(loaderOpts.systemPrompt).toContain('- Region: us');
  });
});
