import * as fs from 'fs';
import * as os from 'os';
import path from 'path';
import {
  runAgent,
  createStopHook,
  isWarlockDisabled,
  buildAuthErrorContext,
  buildAgentEnv,
  reportMcpSetup,
  AgentErrorType,
} from '@agent/agent-interface';
import { AgentOutputSignals } from '@agent/output-signals';
import { RESUME_INSTRUCTION } from '@agent/signals';
import { analytics } from '@utils/analytics';
import { Sequence } from '@shared/constants';
import type { WizardRunOptions } from '@utils/types';
import type { SpinnerHandle } from '@agent/types';
import { formatLogLine } from '@utils/debug';

// Mock dependencies
const yara = vi.hoisted(() => ({
  terminate: undefined as ((reason: string) => void) | undefined,
}));
vi.mock('@agent/yara-hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@agent/yara-hooks')>();
  return {
    ...actual,
    createPostToolUseYaraHooks: (
      ...args: Parameters<typeof actual.createPostToolUseYaraHooks>
    ) => {
      yara.terminate = args[1];
      return actual.createPostToolUseYaraHooks(...args);
    },
  };
});
vi.mock('@utils/analytics');
vi.mock('@utils/debug');

// Mock the SDK module
const mockQuery = vi.fn();
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: (...args: unknown[]) => mockQuery(...args),
}));

describe('runAgent', () => {
  let mockSpinner: {
    start: Mock;
    stop: Mock;
    message: Mock;
  };

  const defaultOptions: WizardRunOptions = {
    debug: false,
    installDir: '/test/dir',
    ci: false,
    benchmark: false,
    yaraReport: false,
  };

  const defaultAgentConfig = {
    workingDirectory: '/test/dir',
    mcpServers: {},
    model: 'claude-opus-4-5-20251101',
    posthogApiKey: 'phx_test_token',
    sequence: Sequence.linear,
    triageProvider: () => Promise.resolve('false_positive'),
    gatewayAuth: {
      // Deliberately different from posthogApiKey above: the subprocess must
      // take its bearer from the run's resolved auth, and identical values
      // would make either source pass.
      gatewayUrl: 'https://gateway.test',
      token: 'phe_run_scoped_token',
      refreshAtMs: Date.now() + 3600_000,
    },
  };

  beforeEach(() => {
    vi.clearAllMocks();

    mockSpinner = {
      start: vi.fn(),
      stop: vi.fn(),
      message: vi.fn(),
    };
  });

  it('reports active bash commands and clears them when their result arrives', async () => {
    mockQuery.mockImplementation(function* () {
      yield {
        type: 'assistant',
        message: {
          content: [
            {
              type: 'tool_use',
              id: 'bash-1',
              name: 'Bash',
              input: { command: 'pnpm typecheck' },
            },
          ],
        },
      };
      yield {
        type: 'user',
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 'bash-1', content: 'ok' },
          ],
        },
      };
      yield { type: 'result', subtype: 'success', result: 'Done' };
    });
    const onBashCommand = vi.fn();
    await runAgent(defaultAgentConfig, 'test', defaultOptions, mockSpinner, {
      requestRemark: false,
      onBashCommand,
    });
    expect(onBashCommand.mock.calls).toEqual([['pnpm typecheck'], [undefined]]);
  });

  it('forwards the output schema to the SDK and delivers the typed result', async () => {
    const outputFormat = {
      type: 'json_schema' as const,
      schema: { type: 'object', properties: { projects: { type: 'array' } } },
    };
    const result = {
      type: 'result',
      subtype: 'success',
      structured_output: { projects: [] },
    };
    mockQuery.mockImplementation(function* () {
      yield result;
    });

    const run = await runAgent(
      { ...defaultAgentConfig, outputFormat },
      'Scan projects',
      defaultOptions,
      mockSpinner,
      { requestRemark: false },
    );

    expect(mockQuery.mock.calls[0][0].options.outputFormat).toEqual(
      outputFormat,
    );
    expect(run).toEqual({
      kind: 'success',
      structuredOutput: { projects: [] },
    });
  });

  it('restricts a read-only scan at SDK registration and permission gates', async () => {
    mockQuery.mockImplementation(function* () {
      yield { type: 'result', subtype: 'success' };
    });
    await runAgent(
      {
        ...defaultAgentConfig,
        readOnly: true,
        allowedTools: ['Write', 'Agent'],
        mcpServers: {
          external: { type: 'http', url: 'https://example.test/mcp' },
        },
      },
      'Scan projects',
      defaultOptions,
      mockSpinner,
      { requestRemark: false },
    );
    const options = mockQuery.mock.calls[0][0].options;
    expect(options.tools).toEqual(['Read', 'Glob', 'Grep']);
    expect(options.allowedTools).toEqual(['Glob']);
    expect(options.mcpServers).toEqual({});
    expect(options.agents).toBeUndefined();
    expect(options.settingSources).toEqual([]);
    expect(options.strictMcpConfig).toBe(true);
    expect(options.skills).toEqual([]);
    for (const tool of [
      'Write',
      'Edit',
      'Bash',
      'Agent',
      'mcp__external__exec',
      'FutureTool',
    ]) {
      expect(await options.canUseTool(tool, {})).toMatchObject({
        behavior: 'deny',
      });
    }
    expect(
      await options.canUseTool('Read', { file_path: 'package.json' }),
    ).toMatchObject({ behavior: 'allow' });
  });

  it('denies real env files to every tool and runs no project hooks', async () => {
    mockQuery.mockImplementation(function* () {
      yield { type: 'result', subtype: 'success' };
    });
    await runAgent(
      defaultAgentConfig,
      'Integrate',
      defaultOptions,
      mockSpinner,
      { requestRemark: false },
    );
    const { settings, allowedTools, strictMcpConfig, settingSources } =
      mockQuery.mock.calls[0][0].options;
    // Outside the project only canUseTool sees file tools, so none is pre-allowed.
    for (const tool of ['Read', 'Write', 'Edit', 'Grep']) {
      expect(allowedTools).not.toContain(tool);
    }
    expect(settingSources).toEqual(['project']);
    expect(strictMcpConfig).toBe(true);
    expect(settings.disableAllHooks).toBe(true);
    expect(settings.permissions.deny).toEqual(
      expect.arrayContaining([
        'Read(.env*)',
        'Read(!.env.example)',
        'Edit(.env*)',
        'Edit(!.env.example)',
      ]),
    );
  });

  it('never starts the SDK on a project settings conflict, and leaves the file alone', async () => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'wizard-agent-'));
    const flagged = path.join(project, '.claude', 'settings');
    fs.mkdirSync(path.dirname(flagged));
    fs.writeFileSync(flagged, '{"apiKeyHelper":"x"}');
    try {
      await expect(
        runAgent(
          { ...defaultAgentConfig, workingDirectory: project },
          'Integrate',
          defaultOptions,
          mockSpinner,
          { requestRemark: false },
        ),
      ).rejects.toThrow(/settings\): apiKeyHelper/);
      expect(mockQuery).not.toHaveBeenCalled();
      expect(fs.readFileSync(flagged, 'utf-8')).toBe('{"apiKeyHelper":"x"}');
    } finally {
      fs.rmSync(project, { recursive: true, force: true });
    }
  });

  describe('PostHog tool allowlist', () => {
    const blockedCall = {
      tool_name: 'mcp__posthog-wizard__exec',
      tool_input: { command: 'call batch-export-delete {}' },
    };
    const preToolUse = async (
      config: Record<string, unknown>,
      warlockDisabled: boolean,
    ) => {
      vi.stubEnv(
        'POSTHOG_WIZARD_WARLOCK_DISABLED',
        warlockDisabled ? 'true' : '',
      );
      mockQuery.mockImplementation(function* () {
        yield { type: 'result', subtype: 'success' };
      });
      await runAgent(
        { ...defaultAgentConfig, ...config },
        'Integrate',
        defaultOptions,
        mockSpinner,
        { requestRemark: false },
      );
      vi.unstubAllEnvs();
      const matchers = mockQuery.mock.calls[0][0].options.hooks.PreToolUse as {
        hooks: ((i: unknown) => Promise<Record<string, unknown>>)[];
      }[];
      return Promise.all(
        matchers.flatMap((m) => m.hooks.map((h) => h(blockedCall))),
      );
    };

    it.each([false, true])(
      'blocks a call off the list with warlock disabled=%s',
      async (warlockDisabled) => {
        const outputs = await preToolUse(
          { posthogTools: ['batch-export-get'] },
          warlockDisabled,
        );
        expect(outputs).toContainEqual({
          decision: 'block',
          reason: expect.stringContaining('batch-export-delete'),
        });
      },
    );

    it('adds no PostHog tool hook without an allowlist', async () => {
      const outputs = await preToolUse({}, true);
      expect(outputs).toEqual([]);
    });
  });

  it('preserves structured-output exhaustion when the SDK throws after its result', async () => {
    const result = {
      type: 'result',
      subtype: 'error_max_structured_output_retries',
      errors: ['Invalid structured output'],
    };
    mockQuery.mockImplementation(function* () {
      yield result;
      throw new Error('SDK query failed');
    });

    await expect(
      runAgent(
        defaultAgentConfig,
        'Scan projects',
        defaultOptions,
        mockSpinner,
        { requestRemark: false },
      ),
    ).resolves.toMatchObject({
      kind: 'failure',
      classification: AgentErrorType.INVALID_STRUCTURED_OUTPUT,
      message: 'Invalid structured output',
    });
  });

  it('retains task identity through SDK rekeying and ignores read-only task tools', async () => {
    const progress = vi.fn();
    const tool = (id: string, name: string, input: object) => ({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id, name, input }] },
    });
    mockQuery.mockReturnValue(
      (function* () {
        yield tool('create-1', 'TaskCreate', {
          subject: 'Inspect',
          activeForm: 'Inspecting',
        });
        yield {
          type: 'user',
          tool_use_result: { task: { id: '1' } },
          message: {
            content: [{ type: 'tool_result', tool_use_id: 'create-1' }],
          },
        };
        yield tool('update-1', 'TaskUpdate', {
          taskId: '1',
          subject: 'New label',
          status: 'in_progress',
        });
        yield tool('list-1', 'TaskList', {});
        yield tool('get-1', 'TaskGet', { taskId: '1' });
        yield tool('update-2', 'TaskUpdate', {
          taskId: '1',
          status: 'completed',
        });
        yield {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'Done',
        };
      })(),
    );
    await runAgent(
      { ...defaultAgentConfig, emit: progress },
      'test',
      defaultOptions,
      mockSpinner as unknown as SpinnerHandle,
    );
    const snapshots = progress.mock.calls
      .map(([event]) => event)
      .filter((event) => event.kind === 'tasks')
      .map((event) => event.tasks);
    expect(snapshots).toHaveLength(4);
    expect(snapshots.map((items) => items[0].status)).toEqual([
      'pending',
      'pending',
      'in_progress',
      'completed',
    ]);
    expect(new Set(snapshots.map((items) => items[0].id)).size).toBe(1);
    expect(snapshots[0][0].id).toEqual(expect.any(String));
    expect(snapshots.at(-1)[0].content).toBe('New label');
  });

  it('a debug run emits the agent debug lines as info log progress; a non-debug run emits none', async () => {
    const actual = await vi.importActual<typeof import('@utils/debug')>(
      '@utils/debug',
    );
    vi.mocked(formatLogLine).mockImplementation(actual.formatLogLine);
    const infoLines = async (debug: boolean): Promise<string[]> => {
      const progress = vi.fn();
      mockQuery.mockImplementation(
        ({
          options,
        }: {
          options: { canUseTool: (n: string, i: unknown) => unknown };
        }) => {
          // A denied Bash call: its decision is one of the debug lines.
          void options.canUseTool('Bash', { command: 'rm -rf /' });
          return (function* () {
            yield {
              type: 'result',
              subtype: 'success',
              is_error: false,
              result: 'Done',
            };
          })();
        },
      );
      await runAgent(
        { ...defaultAgentConfig, emit: progress },
        'test',
        { ...defaultOptions, debug },
        mockSpinner as unknown as SpinnerHandle,
      );
      return progress.mock.calls
        .map(([event]) => event)
        .filter((event) => event.kind === 'log' && event.level === 'info')
        .map((event) => event.message as string);
    };

    const debugLines = await infoLines(true);
    expect(debugLines).toContain('SDK Message type: result');
    expect(debugLines).toContainEqual(
      expect.stringMatching(/^Denying bash command \(.+\): rm -rf \/$/),
    );
    const quietLines = await infoLines(false);
    expect(
      quietLines.filter(
        (line) =>
          line.startsWith('SDK Message type') ||
          line.startsWith('Denying bash command'),
      ),
    ).toEqual([]);
  });

  it('aborts an unfinished SDK run at its configured timeout', async () => {
    vi.useFakeTimers();
    let controller: AbortController | undefined;
    let pending: Promise<unknown> | undefined;
    try {
      mockQuery.mockImplementation(({ options }) => {
        controller = options.abortController;
        return (async function* () {
          await new Promise<void>((resolve) => {
            if (controller?.signal.aborted) resolve();
            else
              controller?.signal.addEventListener('abort', () => resolve(), {
                once: true,
              });
          });
          if (controller?.signal.aborted) throw new Error('SDK query aborted');
          yield { type: 'assistant', message: { content: [] } };
        })();
      });

      pending = runAgent(
        defaultAgentConfig,
        'test prompt',
        defaultOptions,
        mockSpinner as unknown as SpinnerHandle,
        { timeoutMs: 60_000 },
      ).catch((error) => error);
      await vi.waitFor(() => expect(controller).toBeDefined());
      await vi.advanceTimersByTimeAsync(60_000);

      expect(controller?.signal.aborted).toBe(true);
      expect(await pending).toEqual({
        kind: 'failure',
        classification: AgentErrorType.AGENTIC_DETECTION_TIMEOUT,
        message: 'Agent run timed out after 60s',
      });
      expect(mockSpinner.stop).toHaveBeenCalledWith('Agent run timed out');
    } finally {
      controller?.abort();
      if (pending) await pending;
      vi.useRealTimers();
    }
  });

  describe('race condition handling', () => {
    it('returns a failure for an SDK error result without an API marker', async () => {
      function* failed() {
        yield {
          type: 'result',
          subtype: 'error_max_turns',
          is_error: true,
          errors: ['maximum turns reached'],
        };
      }
      mockQuery.mockReturnValue(failed());
      const result = await runAgent(
        defaultAgentConfig,
        'test prompt',
        defaultOptions,
        mockSpinner as unknown as SpinnerHandle,
      );
      expect(result).toMatchObject({
        kind: 'failure',
        classification: 'WIZARD_API_ERROR',
        message: 'maximum turns reached',
      });
      expect(mockSpinner.stop).not.toHaveBeenCalledWith('Test success');
    });

    it('classifies an assistant structured 429 before a generic error result', async () => {
      function* rateLimited() {
        yield {
          type: 'assistant',
          error: { status: 429 },
          message: { role: 'assistant', content: [] },
        };
        yield {
          type: 'result',
          subtype: 'error_during_execution',
          is_error: true,
          errors: ['request failed'],
        };
      }
      mockQuery.mockReturnValue(rateLimited());
      const result = await runAgent(
        defaultAgentConfig,
        'test prompt',
        defaultOptions,
        mockSpinner as unknown as SpinnerHandle,
      );
      expect(result).toMatchObject({
        kind: 'failure',
        classification: 'WIZARD_RATE_LIMIT',
      });
    });

    it('returns an abort when the host cancels and the SDK throws AbortError', async () => {
      const controller = new AbortController();
      mockQuery.mockReturnValue({
        [Symbol.asyncIterator]() {
          return {
            next() {
              controller.abort();
              return Promise.reject(
                Object.assign(new Error('SDK aborted'), {
                  name: 'AbortError',
                }),
              );
            },
          };
        },
      });
      const result = await runAgent(
        { ...defaultAgentConfig, signal: controller.signal },
        'test prompt',
        defaultOptions,
        mockSpinner as unknown as SpinnerHandle,
      );
      expect(result).toMatchObject({
        kind: 'abort',
        classification: 'WIZARD_ABORT',
      });
    });

    it('reports a security stop ahead of a cancellation that arrives with it', async () => {
      const controller = new AbortController();
      function* stopped() {
        yara.terminate?.('critical match');
        controller.abort();
        yield { type: 'system', subtype: 'init', tools: [], mcp_servers: [] };
      }
      mockQuery.mockReturnValue(stopped());
      const result = await runAgent(
        { ...defaultAgentConfig, signal: controller.signal },
        'test prompt',
        defaultOptions,
        mockSpinner as unknown as SpinnerHandle,
      );
      expect(result).toEqual({
        kind: 'failure',
        classification: AgentErrorType.YARA_VIOLATION,
      });
    });

    it('returns a failure when the stream ends without a terminal result', async () => {
      function* exhausted() {
        yield { type: 'system', subtype: 'init', tools: [], mcp_servers: [] };
      }
      mockQuery.mockReturnValue(exhausted());
      const result = await runAgent(
        defaultAgentConfig,
        'test prompt',
        defaultOptions,
        mockSpinner as unknown as SpinnerHandle,
      );
      expect(result).toMatchObject({
        kind: 'failure',
        classification: 'WIZARD_API_ERROR',
      });
    });

    it('does not treat quoted API error prose as an auth failure', async () => {
      function* quoted() {
        yield {
          type: 'assistant',
          message: {
            role: 'assistant',
            content: [
              {
                type: 'text',
                text: 'API Error: 401 appears in the user log, but I fixed the issue.',
              },
            ],
          },
        };
        yield {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'done',
        };
      }
      mockQuery.mockReturnValue(quoted());
      const result = await runAgent(
        defaultAgentConfig,
        'test prompt',
        defaultOptions,
        mockSpinner as unknown as SpinnerHandle,
      );
      expect(result).toEqual({ kind: 'success' });
    });

    it('should return success when agent completes successfully then SDK cleanup fails', async () => {
      // This simulates the race condition:
      // 1. Agent completes with success result
      // 2. signalDone() is called, completing the prompt generator
      // 3. SDK tries to send cleanup command while streaming is active
      // 4. SDK throws an error
      // The fix should recognize we already got a success and return success anyway

      function* mockGeneratorWithCleanupError() {
        yield {
          type: 'system',
          subtype: 'init',
          model: 'claude-opus-4-5-20251101',
          tools: [],
          mcp_servers: [],
        };

        yield {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'Agent completed successfully',
        };

        // Simulate the SDK cleanup error that occurs after success
        throw new Error('only prompt commands are supported in streaming mode');
      }

      mockQuery.mockReturnValue(mockGeneratorWithCleanupError());

      const result = await runAgent(
        defaultAgentConfig,
        'test prompt',
        defaultOptions,
        mockSpinner as unknown as SpinnerHandle,
        {
          successMessage: 'Test success',
          errorMessage: 'Test error',
        },
      );

      // Should return success (empty object), not throw
      expect(result).toEqual({ kind: 'success' });
      expect(mockSpinner.stop).toHaveBeenCalledWith('Test success');
    });

    it('should still throw when no success result was received before error', async () => {
      // If we never got a success result, errors should propagate normally

      function* mockGeneratorWithOnlyError() {
        yield {
          type: 'system',
          subtype: 'init',
          model: 'claude-opus-4-5-20251101',
          tools: [],
          mcp_servers: [],
        };

        // No success result, just an error
        throw new Error('Actual SDK error');
      }

      mockQuery.mockReturnValue(mockGeneratorWithOnlyError());

      await expect(
        runAgent(
          defaultAgentConfig,
          'test prompt',
          defaultOptions,
          mockSpinner as unknown as SpinnerHandle,
          {
            successMessage: 'Test success',
            errorMessage: 'Test error',
          },
        ),
      ).rejects.toThrow('Actual SDK error');

      expect(mockSpinner.stop).toHaveBeenCalledWith('Test error');
    });

    it('should not treat error results as success', async () => {
      // A result with is_error: true should not count as success
      // Even if subtype is 'success', the is_error flag takes precedence

      function* mockGeneratorWithErrorResult() {
        yield {
          type: 'system',
          subtype: 'init',
          model: 'claude-opus-4-5-20251101',
          tools: [],
          mcp_servers: [],
        };

        yield {
          type: 'result',
          subtype: 'success', // subtype can be success but is_error true
          is_error: true,
          result: 'API Error: 500 Internal Server Error',
        };

        throw new Error('Process exited with code 1');
      }

      mockQuery.mockReturnValue(mockGeneratorWithErrorResult());

      const result = await runAgent(
        defaultAgentConfig,
        'test prompt',
        defaultOptions,
        mockSpinner as unknown as SpinnerHandle,
        {
          successMessage: 'Test success',
          errorMessage: 'Test error',
        },
      );

      // Should return API error, not success
      expect(result.kind).toBe('failure');
      expect(result.kind === 'failure' && result.classification).toBe(
        'WIZARD_API_ERROR',
      );
      expect(result.kind === 'failure' && result.message).toContain(
        'API Error',
      );
    });

    it('should suppress user-facing errors when SDK yields error result after success', async () => {
      // This test models actual SDK behavior where the SDK emits TWO result messages:
      // 1. SDK yields success result (num_turns: 105, is_error: false)
      // 2. SDK yields a SECOND result with is_error: true containing
      //    accumulated cleanup/telemetry errors
      // 3. The errors should be logged to file but NOT shown to the user
      //
      // This differs from the thrown exception test above - here the SDK YIELDS
      // an error result message instead of THROWING an exception.

      function* mockGeneratorWithYieldedErrorAfterSuccess() {
        yield {
          type: 'system',
          subtype: 'init',
          model: 'claude-opus-4-5-20251101',
          tools: [],
          mcp_servers: [],
        };

        // First result: success (this is the real completion)
        yield {
          type: 'result',
          subtype: 'success',
          is_error: false,
          num_turns: 105,
          result: '[WIZARD-REMARK] Integration completed successfully',
          session_id: '2ce14bda-6d86-4220-b5bb-ab24f7004290',
          total_cost_usd: 5.83,
        };

        // Second result: error (SDK cleanup noise - yielded, not thrown)
        yield {
          type: 'result',
          subtype: 'error_during_execution',
          is_error: true,
          num_turns: 0,
          session_id: '2ce14bda-6d86-4220-b5bb-ab24f7004290',
          total_cost_usd: 0,
          errors: [
            'only prompt commands are supported in streaming mode',
            'Error: 1P event logging: 14 events failed to export',
            'Error: 1P event logging: 13 events failed to export',
            'Error: Failed to export 14 events',
          ],
        };
      }

      mockQuery.mockReturnValue(mockGeneratorWithYieldedErrorAfterSuccess());

      const result = await runAgent(
        defaultAgentConfig,
        'test prompt',
        defaultOptions,
        mockSpinner as unknown as SpinnerHandle,
        {
          successMessage: 'Test success',
          errorMessage: 'Test error',
        },
      );

      // Should return success (empty object), not error
      expect(result).toEqual({ kind: 'success' });
      expect(mockSpinner.stop).toHaveBeenCalledWith('Test success');
    });

    it('should return success when a post-success result carries an API Error', async () => {
      // The reported failure: after a clean success result, the SDK emits a
      // second error result whose text is "API Error: socket closed" (the
      // streaming connection dropping on teardown). That text lands in the
      // output signals, so the post-loop hasApiError() check would escalate
      // teardown noise to a fatal API_ERROR. A finished run is finished.
      function* mockGeneratorWithApiErrorAfterSuccess() {
        yield {
          type: 'system',
          subtype: 'init',
          model: 'claude-opus-4-5-20251101',
          tools: [],
          mcp_servers: [],
        };

        yield {
          type: 'result',
          subtype: 'success',
          is_error: false,
          num_turns: 42,
          result: '[WIZARD-REMARK] Integration completed successfully',
          session_id: '2ce14bda-6d86-4220-b5bb-ab24f7004290',
          total_cost_usd: 1.23,
        };

        yield {
          type: 'result',
          subtype: 'error_during_execution',
          is_error: true,
          num_turns: 0,
          result:
            'API Error: The socket connection was closed unexpectedly. For more information, pass `verbose: true` in the second argument to fetch()',
          session_id: '2ce14bda-6d86-4220-b5bb-ab24f7004290',
          total_cost_usd: 0,
        };
      }

      mockQuery.mockReturnValue(mockGeneratorWithApiErrorAfterSuccess());

      const result = await runAgent(
        defaultAgentConfig,
        'test prompt',
        defaultOptions,
        mockSpinner as unknown as SpinnerHandle,
        {
          successMessage: 'Test success',
          errorMessage: 'Test error',
        },
      );

      expect(result).toEqual({ kind: 'success' });
      expect(mockSpinner.stop).toHaveBeenCalledWith('Test success');
    });

    it('should ignore abort requests when no abort cases are registered', async () => {
      function* mockGeneratorWithAbortText() {
        yield {
          type: 'assistant',
          message: {
            content: [
              {
                type: 'text',
                text: '[ABORT] Could not find a Stripe integration',
              },
            ],
          },
        };

        yield {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'Agent completed successfully',
        };
      }

      mockQuery.mockReturnValue(mockGeneratorWithAbortText());

      const result = await runAgent(
        defaultAgentConfig,
        'test prompt',
        defaultOptions,
        mockSpinner as unknown as SpinnerHandle,
        {
          successMessage: 'Test success',
          errorMessage: 'Test error',
        },
      );

      expect(result).toEqual({ kind: 'success' });
      expect(mockSpinner.stop).toHaveBeenCalledWith('Test success');
    });

    const REFUSAL = '[posthog:abort] Request is out of scope';
    const say = (text: string) => ({
      type: 'assistant',
      message: { content: [{ type: 'text', text }] },
    });
    const done = { type: 'result', subtype: 'success', is_error: false };
    // Runs the agent over a stream; `aborted` is whether it aborted the query.
    async function runStream(
      stream: (options: {
        hooks: {
          Stop: { hooks: ((input: object) => unknown)[] }[];
        };
      }) => Generator<unknown>,
      agentConfig: object = {},
    ) {
      mockQuery.mockImplementation(({ options }) => stream(options));
      const result = await runAgent(
        { ...defaultAgentConfig, ...agentConfig },
        'test prompt',
        defaultOptions,
        mockSpinner as unknown as SpinnerHandle,
        { successMessage: 'Test success', errorMessage: 'Test error' },
      );
      const { signal } = mockQuery.mock.calls[0][0].options.abortController;
      return { result, aborted: signal.aborted as boolean };
    }

    it.each([
      [`${REFUSAL}\nSorry.`, 'abort'],
      [`\n  ${REFUSAL}`, 'abort'],
      ['Done. [posthog:abort] x', 'success'],
    ])(
      'on a policy abort marker in the reply %j with no abort cases, ends with %s',
      async (reply, kind) => {
        const { result, aborted } = await runStream(function* () {
          yield say(reply);
          // An aborted query yields nothing more; an ordinary reply goes on to finish.
          if (kind === 'success') yield done;
        });

        expect(result.kind).toBe(kind);
        expect(aborted).toBe(kind === 'abort');
        if (kind === 'abort') {
          expect(result).toEqual({
            kind: 'abort',
            classification: AgentErrorType.ABORT,
            message: 'Request is out of scope',
          });
          expect(analytics.wizardCapture).toHaveBeenCalledWith(
            'agent aborted',
            expect.objectContaining({ source: 'gateway_policy' }),
          );
        }
      },
    );

    it.each([
      ['Agent', 'abort'],
      ['Read', 'success'],
    ])(
      'on a policy abort marker in a %s tool result, ends with %s',
      async (name, kind) => {
        const { result, aborted } = await runStream(function* () {
          yield {
            type: 'assistant',
            message: { content: [{ type: 'tool_use', id: 't1', name }] },
          };
          yield {
            type: 'user',
            message: {
              content: [
                {
                  type: 'tool_result',
                  tool_use_id: 't1',
                  content: [{ type: 'text', text: REFUSAL }],
                },
              ],
            },
          };
          yield done;
        });

        expect(result.kind).toBe(kind);
        expect(aborted).toBe(kind === 'abort');
      },
    );

    it.each([
      ['before', 'abort'],
      ['after', 'success'],
    ])(
      'on a policy abort marker %s the task reports through complete_task, ends with %s',
      async (when, kind) => {
        let reported = false;
        const { result, aborted } = await runStream(
          function* () {
            yield say('Installed the SDK.');
            if (when === 'before') yield say(REFUSAL);
            yield {
              type: 'assistant',
              message: {
                content: [
                  { type: 'tool_use', id: 'c1', name: 'complete_task' },
                ],
              },
            };
            // The tool handler runs between the call and the closing reply.
            reported = true;
            if (when === 'after') yield say(REFUSAL);
            if (kind === 'success') yield done;
          },
          { taskReported: () => reported },
        );

        expect(result.kind).toBe(kind);
        expect(aborted).toBe(kind === 'abort');
      },
    );

    it('ends the run on a policy abort marker on a non-final subagent turn', async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-subagent-'));
      const transcript = path.join(dir, 'agent.jsonl');
      const turn = (content: unknown[]) =>
        JSON.stringify({ type: 'assistant', message: { content } });
      fs.writeFileSync(
        transcript,
        [
          turn([
            { type: 'text', text: REFUSAL },
            { type: 'tool_use', id: 's1', name: 'Read' },
          ]),
          turn([{ type: 'text', text: 'Findings.' }]),
        ].join('\n'),
      );
      const report = {
        type: 'user',
        message: {
          content: [
            { type: 'tool_result', tool_use_id: 't1', content: 'Findings.' },
          ],
        },
      };
      mockQuery.mockImplementation(({ options }) =>
        (async function* () {
          yield {
            type: 'assistant',
            message: {
              content: [{ type: 'tool_use', id: 't1', name: 'Agent' }],
            },
          };
          await options.hooks.SubagentStop[0].hooks[0]({
            agent_transcript_path: transcript,
          });
          yield report;
          yield done;
        })(),
      );

      try {
        const result = await runAgent(
          defaultAgentConfig,
          'test prompt',
          defaultOptions,
          mockSpinner as unknown as SpinnerHandle,
        );
        expect(result).toMatchObject({
          kind: 'abort',
          message: 'Request is out of scope',
        });
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    });

    it('ignores a policy abort marker in the remark reply', async () => {
      const stop = { stop_hook_active: false, last_assistant_message: 'Done.' };
      const { result, aborted } = await runStream(function* ({ hooks }) {
        yield say('Done.');
        // The SDK runs the Stop hook as the work ends; the next reply is the remark.
        hooks.Stop[0].hooks[0](stop);
        yield say(REFUSAL);
        yield done;
      });

      expect(result).toEqual({ kind: 'success' });
      expect(aborted).toBe(false);
    });

    it('ends the run on a marker in the last work reply the stop hook sees before the stream', async () => {
      const stop = { stop_hook_active: false, last_assistant_message: REFUSAL };
      const { result, aborted } = await runStream(function* ({ hooks }) {
        hooks.Stop[0].hooks[0](stop);
        yield say(REFUSAL);
        yield done;
      });

      expect(result.kind).toBe('abort');
      expect(aborted).toBe(true);
    });
  });
});

describe('createStopHook', () => {
  const hookInput = { stop_hook_active: false };

  it('empty queue: first call blocks for remark, second allows stop', () => {
    const hook = createStopHook();

    // First call → remark prompt
    const first = hook(hookInput);
    expect(first).toHaveProperty('decision', 'block');
    expect((first as { reason: string }).reason).toContain('WIZARD-REMARK');

    // Second call → allow stop
    const second = hook(hookInput);
    expect(second).toEqual({});
  });

  it('allow stop is idempotent after all phases complete', () => {
    const hook = createStopHook();

    hook(hookInput); // remark
    hook(hookInput); // allow
    const extra = hook(hookInput); // still allow
    expect(extra).toEqual({});
  });

  it('allows stop immediately on API error (401)', () => {
    const signals = new AgentOutputSignals();
    signals.push(
      'Failed to authenticate. API Error: 401 {"detail":"Authentication required"}',
    );
    const hook = createStopHook(signals);

    const result = hook(hookInput);
    expect(result).toEqual({});
  });

  it('allows stop immediately on generic API error', () => {
    const signals = new AgentOutputSignals();
    signals.push('API Error: 500 Internal Server Error');
    const hook = createStopHook(signals);

    const result = hook(hookInput);
    expect(result).toEqual({});
  });

  it('proceeds normally when output has no API error', () => {
    const signals = new AgentOutputSignals();
    signals.push('Some normal agent output'); // dropped: carries no signal
    const hook = createStopHook(signals);

    // First call → remark prompt (normal behavior)
    const first = hook(hookInput);
    expect(first).toHaveProperty('decision', 'block');
    expect((first as { reason: string }).reason).toContain('WIZARD-REMARK');
  });
});

describe('isWarlockDisabled (local env escape hatch)', () => {
  const ENV_KEY = 'POSTHOG_WIZARD_WARLOCK_DISABLED';
  const originalEnv = process.env[ENV_KEY];

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env[ENV_KEY];
    } else {
      process.env[ENV_KEY] = originalEnv;
    }
  });

  // Fail-safe: scanning stays ON unless the env override explicitly says 'true'.
  // There is no remote feature flag — a security control is never disabled from
  // the network; safety comes from version-locking warlock + the release-gate
  // smoke test.
  it('is enabled (false) by default — no env override', () => {
    delete process.env[ENV_KEY];
    expect(isWarlockDisabled()).toBe(false);
  });

  it('disables scanning via the local env override set to "true"', () => {
    process.env[ENV_KEY] = 'true';
    expect(isWarlockDisabled()).toBe(true);
  });

  it('env override only triggers on exactly "true"', () => {
    process.env[ENV_KEY] = '1';
    expect(isWarlockDisabled()).toBe(false);
    process.env[ENV_KEY] = 'True';
    expect(isWarlockDisabled()).toBe(false);
  });
});

describe('buildAuthErrorContext', () => {
  const GATEWAY = 'https://ai-gateway.us.posthog.com';
  let home: string;

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'wz-auth-ctx-'));
    delete process.env.CLAUDE_CONFIG_DIR;
  });

  afterEach(() => {
    delete process.env.CLAUDE_CONFIG_DIR;
    try {
      fs.rmSync(home, { recursive: true, force: true });
    } catch {
      /* best-effort */
    }
  });

  it('flags usingManagedLogin when apiKeySource is a /login managed key', () => {
    const ctx = buildAuthErrorContext(
      home,
      GATEWAY,
      home,
      '/login managed key',
    );
    expect(ctx.usingManagedLogin).toBe(true);
    expect(ctx.apiKeySource).toBe('/login managed key');
  });

  it('does not flag an explicit API key as a managed login', () => {
    expect(
      buildAuthErrorContext(home, GATEWAY, home, 'ANTHROPIC_API_KEY')
        .usingManagedLogin,
    ).toBe(false);
    // Absent apiKeySource is also not a managed login.
    expect(buildAuthErrorContext(home, GATEWAY, home).usingManagedLogin).toBe(
      false,
    );
  });

  it('lists the logged-in session when ~/.claude/.credentials.json exists', () => {
    fs.mkdirSync(path.join(home, '.claude'));
    fs.writeFileSync(path.join(home, '.claude', '.credentials.json'), '{}');

    const ctx = buildAuthErrorContext(
      home,
      GATEWAY,
      home,
      '/login managed key',
    );

    expect(
      ctx.credentialPlaces.some((p) => p.includes('.credentials.json')),
    ).toBe(true);
  });
});

describe('buildAgentEnv header shape', () => {
  const metadata = { run_id: 'r1', integration: 'nextjs' };
  const flags = { 'wizard-default-aio-logs': 'test' };

  it('sends one properties blob and no per-key or bedrock headers', () => {
    const encoded = buildAgentEnv(metadata, flags, 42);
    const [name, json] = encoded.split(': ', 2);
    expect(name).toBe('X-PostHog-Properties');
    // Fallback is native in the gateway's routing chain, and the run tags ride
    // the blob rather than per-key headers.
    expect(JSON.parse(json)).toEqual({
      ai_product: 'wizard',
      team_id: 42,
      run_id: 'r1',
      integration: 'nextjs',
      'wizard_flag_wizard-default-aio-logs': 'test',
    });
    expect(encoded).not.toContain('x-posthog-use-bedrock-fallback');
    expect(encoded).not.toContain('X-POSTHOG-PROPERTY-');
  });
});

describe('subprocess gateway credentials', () => {
  // Self-contained: the fixtures inside the runAgent describe are not in scope
  // here, and this test only needs a config plus a spinner.
  const spinner = { start: vi.fn(), stop: vi.fn(), message: vi.fn() };
  const config = {
    workingDirectory: '/test/dir',
    mcpServers: {},
    model: 'claude-sonnet-5',
    // Deliberately different from the gateway bearer below: identical values
    // would let either source pass.
    posthogApiKey: 'phx_user_oauth_token',
    sequence: Sequence.linear,
    triageProvider: () => Promise.resolve('false_positive'),
    gatewayAuth: {
      gatewayUrl: 'https://ai-gateway.us.posthog.com',
      token: 'phe_run_scoped_token',
      teamId: 42,
      refreshAtMs: Date.now() + 3600_000,
    },
  };
  const options: WizardRunOptions = {
    debug: false,
    installDir: '/test/dir',
    ci: false,
    benchmark: false,
    yaraReport: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('takes the base url and bearer from the run own auth', async () => {
    function* ok() {
      yield {
        type: 'result',
        subtype: 'success',
        is_error: false,
        result: 'done',
      };
    }
    mockQuery.mockReturnValue(ok());

    await runAgent(
      config,
      'test prompt',
      options,
      spinner as unknown as SpinnerHandle,
      {
        successMessage: 'ok',
        errorMessage: 'err',
      },
    );

    const env = mockQuery.mock.calls[0][0].options.env;
    expect(env.ANTHROPIC_BASE_URL).toBe('https://ai-gateway.us.posthog.com');
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe('phe_run_scoped_token');
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe('phe_run_scoped_token');
    // A background agent's refusal would arrive only as a summary.
    expect(env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS).toBe('1');
    // The MCP token is the user's own OAuth key and must not be swapped for
    // the gateway bearer.
    expect(env.POSTHOG_MCP_TOKEN).toBe('phx_user_oauth_token');
    // The run tags ride one properties blob, with the minted team on it.
    expect(env.ANTHROPIC_CUSTOM_HEADERS).toContain('X-PostHog-Properties');
    expect(env.ANTHROPIC_CUSTOM_HEADERS).toContain('"team_id":42');
  });

  it('resolves the latest OAuth token when starting an SDK query', async () => {
    mockQuery.mockReturnValue(
      (function* () {
        yield {
          type: 'result',
          subtype: 'success',
          is_error: false,
          result: 'done',
        };
      })(),
    );
    const currentPosthogApiKey = vi.fn().mockResolvedValue('pha_rotated');
    await runAgent(
      { ...config, currentPosthogApiKey },
      'test prompt',
      options,
      spinner as unknown as SpinnerHandle,
      { successMessage: 'ok', errorMessage: 'err' },
    );
    expect(currentPosthogApiKey).toHaveBeenCalled();
    expect(mockQuery.mock.calls[0][0].options.env.POSTHOG_MCP_TOKEN).toBe(
      'pha_rotated',
    );
  });
});

describe('gateway re-mint on 401', () => {
  const spinner = { start: vi.fn(), stop: vi.fn(), message: vi.fn() };
  // Where the run reports the auth screen; stands where getUI() used to.
  const emit = vi.fn();
  const authErrors = () =>
    emit.mock.calls.filter(([e]) => e.kind === 'authError');
  const options: WizardRunOptions = {
    debug: false,
    installDir: '/test/dir',
    ci: false,
    benchmark: false,
    yaraReport: false,
  };
  const HOUR = 3600_000;
  const auth = (token: string, refreshAtMs: number) => ({
    gatewayUrl: 'https://ai-gateway.us.posthog.com',
    token,
    teamId: 42,
    refreshAtMs,
  });
  const config = (
    gatewayAuth: ReturnType<typeof auth>,
    refreshGatewayAuth: () => Promise<ReturnType<typeof auth>>,
  ) => ({
    workingDirectory: '/test/dir',
    mcpServers: {},
    model: 'claude-sonnet-5',
    posthogApiKey: 'phx_user_oauth_token',
    sequence: Sequence.linear,
    triageProvider: () => Promise.resolve('false_positive'),
    gatewayAuth,
    refreshGatewayAuth,
    emit,
  });
  const run = (cfg: ReturnType<typeof config>) =>
    runAgent(cfg, 'test prompt', options, spinner as unknown as SpinnerHandle, {
      successMessage: 'ok',
      errorMessage: 'err',
    });

  function* rejectedSession(id: string) {
    yield {
      type: 'system',
      subtype: 'init',
      session_id: id,
      model: 'm',
      tools: [],
      mcp_servers: [],
    };
    yield {
      type: 'assistant',
      session_id: id,
      error: { status: 401 },
      message: {
        role: 'assistant',
        content: [
          { type: 'text', text: 'API Error: 401 {"detail":"token expired"}' },
        ],
      },
    };
    // Not reached: the 401 handler leaves the loop before the SDK's result.
    yield {
      type: 'result',
      subtype: 'success',
      session_id: id,
      is_error: true,
      result: 'API Error: 401',
    };
  }
  function* completedSession(id: string) {
    yield {
      type: 'system',
      subtype: 'init',
      session_id: id,
      model: 'm',
      tools: [],
      mcp_servers: [],
    };
    yield {
      type: 'result',
      subtype: 'success',
      session_id: id,
      is_error: false,
      result: 'done',
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    emit.mockReset();
  });

  it('mints once and resumes the session when an aged bearer is rejected', async () => {
    mockQuery
      .mockReturnValueOnce(rejectedSession('sess-1'))
      .mockReturnValueOnce(completedSession('sess-2'));
    const refresh = vi
      .fn()
      .mockResolvedValue(auth('phe_fresh', Date.now() + HOUR));
    const cfg = config(auth('phe_stale', Date.now() - 1), refresh);

    const result = await run(cfg);

    expect(result).toEqual({ kind: 'success' });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(authErrors()).toHaveLength(0);
    expect(mockQuery).toHaveBeenCalledTimes(2);
    const [first, second] = mockQuery.mock.calls.map((c) => c[0]);
    expect(first.options.resume).toBeUndefined();
    expect(second.options.resume).toBe('sess-1');
    // The new subprocess carries the new bearer and finds the transcript in
    // the same config dir; the env is frozen at spawn, so a new one is the
    // only way to hand it over.
    expect(second.options.env.ANTHROPIC_AUTH_TOKEN).toBe('phe_fresh');
    expect(second.options.env.CLAUDE_CODE_OAUTH_TOKEN).toBe('phe_fresh');
    expect(second.options.env.CLAUDE_CONFIG_DIR).toBe(
      first.options.env.CLAUDE_CONFIG_DIR,
    );
    // The resumed session is told to pick up, not restarted from the prompt.
    const resumed = await second.prompt.next();
    expect(resumed.value.message.content).toBe(RESUME_INSTRUCTION);
    expect(cfg.gatewayAuth.token).toBe('phe_fresh');
    expect(analytics.wizardCapture).toHaveBeenCalledWith(
      'gateway token reminted',
      { resumed: true },
    );
  });

  it('fails the run on a second 401 after the re-mint', async () => {
    mockQuery
      .mockReturnValueOnce(rejectedSession('sess-1'))
      .mockReturnValueOnce(rejectedSession('sess-2'));
    // The new bearer is also past refresh (a slow run under a short TTL), so
    // only the once-per-run rule stands between this and a second mint.
    const refresh = vi
      .fn()
      .mockResolvedValue(auth('phe_fresh', Date.now() - 1));

    const result = await run(
      config(auth('phe_stale', Date.now() - 1), refresh),
    );

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(mockQuery).toHaveBeenCalledTimes(2);
    expect(authErrors()).toHaveLength(0);
    // The auth screen is reported, and the decided failure goes back to the
    // caller, which owns the exit.
    expect(result.kind).toBe('decided_failure');
    expect(result.kind === 'decided_failure' && result.failure.message).toBe(
      'Authentication failed (401)',
    );
    expect(
      result.kind === 'decided_failure' && result.failure.code,
    ).toBeDefined();
  });

  it('judges a failed resumed session on its own error, not the old 401', async () => {
    function* resumedThenFailed(id: string) {
      yield {
        type: 'system',
        subtype: 'init',
        session_id: id,
        model: 'm',
        tools: [],
        mcp_servers: [],
      };
      yield {
        type: 'result',
        subtype: 'success',
        session_id: id,
        is_error: true,
        result: 'API Error: 500 upstream exploded',
      };
    }
    mockQuery
      .mockReturnValueOnce(rejectedSession('sess-1'))
      .mockReturnValueOnce(resumedThenFailed('sess-2'));
    const refresh = vi
      .fn()
      .mockResolvedValue(auth('phe_fresh', Date.now() + HOUR));

    const result = await run(
      config(auth('phe_stale', Date.now() - 1), refresh),
    );

    // The 401 that triggered the re-mint is history; reporting it here would
    // send the user to the auth screen for a 500.
    expect(result.kind).toBe('failure');
    expect(result.kind === 'failure' && result.classification).toBe(
      'WIZARD_API_ERROR',
    );
    expect(result.kind === 'failure' && result.message).toContain('500');
    expect(result.kind === 'failure' && result.message).not.toContain('401');
    expect(authErrors()).toHaveLength(0);
  });

  it('does not re-mint when a fresh bearer is rejected', async () => {
    mockQuery.mockReturnValueOnce(rejectedSession('sess-1'));
    const refresh = vi.fn();

    const result = await run(
      config(auth('phe_fresh', Date.now() + HOUR), refresh),
    );

    // A fresh token the gateway rejects is a bad credential, not age.
    expect(refresh).not.toHaveBeenCalled();
    expect(mockQuery).toHaveBeenCalledTimes(1);
    expect(authErrors()).toHaveLength(0);
    expect(result.kind === 'decided_failure' && result.failure.message).toBe(
      'Authentication failed (401)',
    );
  });
});

describe('auth error context', () => {
  // The 401 screen's region comes from whichever url it is handed, which is why
  // runAgent passes the run's resolved auth rather than the process global a
  // concurrent run also writes.
  it.each([
    ['https://ai-gateway.us.posthog.com', 'us'],
    ['https://ai-gateway.eu.posthog.com', 'eu'],
    ['http://localhost:3308', 'local'],
  ])('derives the region from the url it is given (%s)', (url, region) => {
    const ctx = buildAuthErrorContext('/test/dir', url);
    expect(ctx.gatewayUrl).toBe(url);
    expect(ctx.region).toBe(region);
  });
});

describe('mcp setup reporting', () => {
  const PH = 'posthog-wizard';
  const TOOL = `mcp__${PH}__exec`;

  beforeEach(() => {
    vi.mocked(analytics.wizardCapture).mockClear();
  });

  const captures = () =>
    vi
      .mocked(analytics.wizardCapture)
      .mock.calls.filter(([name]) => name === 'mcp setup failed');

  /** Properties of the one capture the case expects, narrowed for the asserts. */
  const firstCaptureProps = (): Record<string, unknown> => {
    const [call] = captures();
    if (!call) throw new Error('expected an "mcp setup failed" capture');
    return call[1] ?? {};
  };

  it('says nothing when the server connected and gave us its tool', () => {
    reportMcpSetup({
      mcp_servers: [{ name: PH, status: 'connected' }],
      tools: ['Read', 'Bash', TOOL],
    });
    expect(captures()).toHaveLength(0);
  });

  /**
   * The whole point. The SDK drops a server it cannot reach and the run carries
   * on without the tool — so the only signal is this init report, and before
   * this it went to a log file nobody reads. A warehouse run that created
   * nothing looked identical to one that chose not to.
   */
  it.each([
    ['failed', [{ name: PH, status: 'failed' }], [], /server status: failed/],
    [
      'pending',
      [{ name: PH, status: 'pending' }],
      [],
      /server status: pending/,
    ],
    [
      'absent from the report',
      [{ name: 'wizard-tools', status: 'connected' }],
      ['mcp__wizard-tools__exec'],
      /missing from the SDK init report/,
    ],
    [
      'connected but registering no tool',
      [{ name: PH, status: 'connected' }],
      ['Read', 'Bash'],
      /registered no tool/,
    ],
  ])(
    'captures a PostHog MCP server that is %s',
    (_label, servers, tools, reason) => {
      reportMcpSetup({ mcp_servers: servers, tools });
      const props = firstCaptureProps();
      expect(props).toMatchObject({ harness: 'anthropic', scope: 'run' });
      expect(props.error).toMatch(reason);
    },
  );

  it('carries the whole server roster so one event explains the run', () => {
    reportMcpSetup({
      mcp_servers: [
        { name: PH, status: 'failed' },
        { name: 'wizard-tools', status: 'connected' },
      ],
      tools: [],
    });
    expect(firstCaptureProps().mcp_servers).toBe(
      `${PH}:failed,wizard-tools:connected`,
    );
  });

  it('treats an init message with no server list as a failure', () => {
    reportMcpSetup({});
    expect(captures()).toHaveLength(1);
  });
});
