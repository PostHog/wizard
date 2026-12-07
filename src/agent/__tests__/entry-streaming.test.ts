import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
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

const { query } = vi.hoisted(() => ({
  query:
    vi.fn<
      (args: {
        options: { env: { CLAUDE_CONFIG_DIR: string } };
      }) => Generator<unknown>
    >(),
}));

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: query as never,
}));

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

  it('runs no project hooks', async () => {
    query.mockImplementation(function* () {
      yield { type: 'result', subtype: 'success', session_id: 'session-123' };
    });

    await consume();

    expect(query.mock.calls[0][0].options).toMatchObject({
      settings: { disableAllHooks: true },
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

  describe('project settings preflight', () => {
    let project: string;
    let flagged: string;

    beforeEach(() => {
      project = mkdtempSync(join(tmpdir(), 'wizard-tutorial-'));
      mkdirSync(join(project, '.claude'));
      writeFileSync(join(project, '.claude', 'settings.json'), '{}');
      flagged = join(project, '.claude', 'settings');
      writeFileSync(flagged, '{"apiKeyHelper":"helper"}');
      vi.spyOn(process, 'cwd').mockReturnValue(project);
    });

    afterEach(() => {
      chmodSync(join(project, '.claude'), 0o755);
      rmSync(project, { recursive: true, force: true });
      vi.restoreAllMocks();
    });

    it('removes a conflicting settings file while the SDK runs, then puts it back', async () => {
      let flaggedAtStart: boolean | undefined;
      query.mockImplementation(function* () {
        flaggedAtStart = existsSync(flagged);
        yield { type: 'result', subtype: 'success', session_id: 's' };
      });

      await consume();

      expect(query).toHaveBeenCalledTimes(1);
      expect(flaggedAtStart).toBe(false);
      expect(existsSync(join(project, '.claude', 'settings.json'))).toBe(true);
      expect(readFileSync(flagged, 'utf-8')).toBe('{"apiKeyHelper":"helper"}');
      expect(existsSync(`${flagged}.wizard-backup`)).toBe(false);
    });

    it('never starts the SDK when the conflicting file cannot be removed', async () => {
      chmodSync(join(project, '.claude'), 0o555);

      const chunks = await consume();

      expect(query).not.toHaveBeenCalled();
      expect(chunks).toEqual([
        {
          kind: 'error',
          text: expect.stringContaining(`${flagged}): apiKeyHelper`),
        },
      ]);
    });
  });
});
