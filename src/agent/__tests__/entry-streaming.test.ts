import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { streamMcpPrompt } from '@agent';
import type { McpPromptChunk } from '@agent/types';
import {
  configureGatewayCredentialsForCI,
  resetGatewaySession,
} from '@agent/gateway-session';
import { HostResolution } from '@shared/host-resolution';

const { query, onMint, extraConflicts } = vi.hoisted(() => ({
  onMint: { current: null as null | (() => void | Promise<void>) },
  extraConflicts: {
    current: [] as import('@shared/claude-settings').SettingsConflict[],
  },
  query: vi.fn<
    (args: {
      options: {
        env: { CLAUDE_CONFIG_DIR: string };
        settingSources?: string[];
        strictMcpConfig?: boolean;
        mcpServers?: Record<string, unknown>;
      };
    }) => Generator<unknown>
  >(),
}));

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: query as never,
}));

vi.mock('@shared/claude-settings', async (importOriginal) => {
  const actual = await importOriginal<
    typeof import('@shared/claude-settings')
  >();
  return {
    ...actual,
    checkAllSettingsConflicts: (
      ...args: Parameters<typeof actual.checkAllSettingsConflicts>
    ) => [
      ...actual.checkAllSettingsConflicts(...args),
      ...extraConflicts.current,
    ],
  };
});

vi.mock('@agent/gateway-session', async (importOriginal) => {
  const actual = await importOriginal<
    typeof import('@agent/gateway-session')
  >();
  return {
    ...actual,
    gatewayAuth: async (...args: Parameters<typeof actual.gatewayAuth>) => {
      const hook = onMint.current;
      onMint.current = null;
      await hook?.();
      return actual.gatewayAuth(...args);
    },
  };
});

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
  beforeEach(() => {
    for (const name of [
      'ANTHROPIC_BASE_URL',
      'ANTHROPIC_AUTH_TOKEN',
      'CLAUDE_CODE_OAUTH_TOKEN',
      'CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS',
    ]) {
      vi.stubEnv(name, process.env[name]);
    }
    configureGatewayCredentialsForCI(
      'test-gateway-token',
      1,
      'https://ai-gateway.us.posthog.com',
    );
  });

  afterEach(() => {
    for (const [args] of query.mock.calls) {
      rmSync(args.options.env.CLAUDE_CONFIG_DIR, {
        recursive: true,
        force: true,
      });
    }
    query.mockReset();
    resetGatewaySession();
    vi.unstubAllEnvs();
  });

  it('forwards text and completion with the resumable session ID', async () => {
    query.mockImplementation(function* () {
      yield {
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Found three events.' }] },
      };
      yield { type: 'result', subtype: 'success', session_id: 'session-123' };
    });

    await expect(consume()).resolves.toEqual([
      { kind: 'text', text: 'Found three events.' },
      { kind: 'done', sessionId: 'session-123' },
    ]);
  });

  it('isolates settings sources and MCP config while keeping posthog-wizard MCP', async () => {
    query.mockImplementation(function* () {
      yield { type: 'result', subtype: 'success', session_id: 'session-123' };
    });

    await consume();

    expect(query.mock.calls[0][0].options).toMatchObject({
      settingSources: [],
      strictMcpConfig: true,
      settings: { disableAllHooks: true },
      mcpServers: {
        'posthog-wizard': expect.objectContaining({ type: 'http' }),
      },
    });
  });

  it('forwards an SDK stream failure after partial output', async () => {
    query.mockImplementation(function* () {
      yield {
        type: 'assistant',
        message: { content: [{ type: 'text', text: 'Checking events...' }] },
      };
      throw new Error('SDK connection lost');
    });

    await expect(consume()).resolves.toEqual([
      { kind: 'text', text: 'Checking events...' },
      { kind: 'error', text: 'SDK connection lost' },
    ]);
  });

  it('propagates setup failures instead of silently ending the stream', async () => {
    resetGatewaySession();

    await expect(consume({ programId: undefined })).rejects.toThrow(
      'this run has no program to attribute its spend to',
    );
  });

  describe('settings isolation and managed preflight', () => {
    let project: string;
    let home: string;
    let flagged: string;

    beforeEach(() => {
      project = mkdtempSync(join(tmpdir(), 'wizard-tutorial-'));
      home = mkdtempSync(join(tmpdir(), 'wizard-tutorial-home-'));
      vi.stubEnv('HOME', home);
      mkdirSync(join(project, '.claude'));
      writeFileSync(join(project, '.claude', 'settings.json'), '{}');
      flagged = join(project, '.claude', 'settings');
      writeFileSync(flagged, '{"apiKeyHelper":"helper"}');
      vi.spyOn(process, 'cwd').mockReturnValue(project);
    });

    afterEach(() => {
      onMint.current = null;
      extraConflicts.current = [];
      chmodSync(join(project, '.claude'), 0o755);
      rmSync(project, { recursive: true, force: true });
      rmSync(home, { recursive: true, force: true });
      vi.restoreAllMocks();
    });

    it('leaves project settings files untouched and starts the SDK with settingSources: []', async () => {
      let flaggedAtStart: boolean | undefined;
      query.mockImplementation(function* () {
        flaggedAtStart = existsSync(flagged);
        yield { type: 'result', subtype: 'success', session_id: 's' };
      });

      const chunks = await consume();

      expect(chunks).toEqual([{ kind: 'done', sessionId: 's' }]);
      expect(query).toHaveBeenCalledTimes(1);
      expect(flaggedAtStart).toBe(true);
      expect(readFileSync(flagged, 'utf-8')).toBe('{"apiKeyHelper":"helper"}');
      expect(readdirSync(home)).toEqual([]);
    });

    it('succeeds from ~ even when ~/.claude/settings.json has overrides', async () => {
      mkdirSync(join(home, '.claude'));
      const userSettings = join(home, '.claude', 'settings.json');
      writeFileSync(userSettings, '{"apiKeyHelper":"user-helper"}');
      vi.spyOn(process, 'cwd').mockReturnValue(home);
      query.mockImplementation(function* () {
        yield { type: 'result', subtype: 'success', session_id: 'home-s' };
      });

      const chunks = await consume();

      expect(chunks).toEqual([{ kind: 'done', sessionId: 'home-s' }]);
      expect(query).toHaveBeenCalledTimes(1);
      expect(readFileSync(userSettings, 'utf-8')).toBe(
        '{"apiKeyHelper":"user-helper"}',
      );
      expect(existsSync(join(home, '.posthog-wizard'))).toBe(false);
    });

    it('never mints a token or starts the SDK when org-managed settings conflict', async () => {
      let minted = false;
      onMint.current = () => {
        minted = true;
      };
      extraConflicts.current = [
        {
          source: 'managed',
          path: '/etc/claude-code/managed-settings.json',
          keys: ['apiKeyHelper'],
          writable: false,
        },
      ];

      const chunks = await consume();

      expect(minted).toBe(false);
      expect(query).not.toHaveBeenCalled();
      expect(chunks).toEqual([
        {
          kind: 'error',
          text: expect.stringContaining(
            '/etc/claude-code/managed-settings.json): apiKeyHelper',
          ),
          code: 'settings-conflict',
        },
      ]);
      expect(readFileSync(flagged, 'utf-8')).toBe('{"apiKeyHelper":"helper"}');
    });

    it('never starts the SDK when a managed conflict appears while the token mints', async () => {
      onMint.current = () => {
        extraConflicts.current = [
          {
            source: 'managed',
            path: '/etc/claude-code/managed-settings.json',
            keys: ['ANTHROPIC_BASE_URL'],
            writable: false,
          },
        ];
      };

      const chunks = await consume();

      expect(query).not.toHaveBeenCalled();
      expect(chunks).toEqual([
        expect.objectContaining({
          kind: 'error',
          code: 'settings-conflict',
          text: expect.stringContaining('ANTHROPIC_BASE_URL'),
        }),
      ]);
    });
  });
});
