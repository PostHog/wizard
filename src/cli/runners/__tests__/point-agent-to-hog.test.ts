import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGENT_ENV_KEYS } from '@shared/coding-agent';
import type { ProgramConfig } from '@programs/types';
import { setCommandLine } from '@shared/command-line';
import { setLauncher } from '@shared/launcher';
import { drainedWrite } from '../../__tests__/helpers/drained-write.no-jest';
import { collectEnd } from '../signals';
import { pointAgentToHog } from '../point-agent-to-hog';

const { build, mockAnalytics } = vi.hoisted(() => ({
  build: { production: false },
  mockAnalytics: {
    wizardCapture: vi.fn(),
    flush: vi.fn((): Promise<void> => Promise.resolve()),
  },
}));

vi.mock(import('@env'), async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    get IS_PRODUCTION_BUILD() {
      return build.production;
    },
  };
});
vi.mock(import('@utils/analytics'), () => ({
  analytics: mockAnalytics as never,
}));

let printed: string[];

beforeEach(() => {
  // The tests may themselves run under a coding agent, so every marker starts empty.
  for (const key of AGENT_ENV_KEYS) vi.stubEnv(key, '');
  printed = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => {
    printed.push(line);
  });
  vi.spyOn(process.stderr, 'write').mockImplementation(drainedWrite(printed));
});

afterEach(() => {
  build.production = false;
  mockAnalytics.wizardCapture.mockClear();
  mockAnalytics.flush.mockReset().mockResolvedValue(undefined);
  setLauncher(undefined);
  setCommandLine(undefined as unknown as string[]);
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('pointAgentToHog', () => {
  it.each([
    ['an agent forced by HOG_AGENT', { HOG_AGENT: '1' }, undefined, 1],
    // Outside a published build, only an agent that HOG_AGENT names is stopped.
    [
      'an agent marker outside a published build',
      { CLAUDECODE: '1' },
      undefined,
      0,
    ],
    [
      'an agent under a launcher, which already chose the Wizard',
      { HOG_AGENT: '1' },
      { name: 'hog', command: 'hog wizard' },
      0,
    ],
    ['a person', {}, undefined, 0],
  ])('ends %s with %#', async (_, env, launcher, code) => {
    for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
    setLauncher(launcher);

    let reachedNext = false;
    const result = await collectEnd(async () => {
      await pointAgentToHog({});
      reachedNext = true;
    });

    expect(result).toBe(code);
    expect(reachedNext).toBe(code === 0);
    expect(printed.join('\n').includes('posthog.com/install.sh')).toBe(
      code === 1,
    );
  });

  // hog setup covers some programs; the agent hands the rest to the person.
  it.each([
    ['the default setup', undefined, [], / {2}hog setup$/m],
    [
      'a program hog setup covers',
      { command: 'error-tracking' },
      ['error-tracking'],
      '--products error-tracking',
    ],
    [
      'a program only a person can run',
      { command: 'self-driving' },
      ['self-driving'],
      'npx @posthog/wizard@latest self-driving',
    ],
    [
      'a subcommand only a person can run',
      { command: 'spend', parentCommand: 'audit' },
      ['audit', 'spend'],
      'npx @posthog/wizard@latest audit spend',
    ],
    // The person gets the whole command line, quoted where a shell would split it.
    [
      'a command with arguments only a person can run',
      { command: 'skill' },
      [
        'skill',
        'instrument-logs',
        '--region',
        'eu',
        '--install-dir',
        '/tmp/my app',
      ],
      "npx @posthog/wizard@latest skill instrument-logs --region eu --install-dir '/tmp/my app'",
    ],
    // The person supplies a key, a host, a log file and a run, so none comes from the agent.
    [
      'a command with a key, a host, a log file and a run only a person can run',
      { command: 'self-driving' },
      [
        'self-driving',
        '--api-key',
        'phx_split_value',
        '--apiKey=phx_inline_value',
        '--base-url',
        'https://agent.example.com',
        '--log-file',
        '/tmp/agent-chosen.log',
        '--logFile=/tmp/agent-chosen-too.log',
        '--run-id',
        'agent-chosen-run',
        '--runId=agent-chosen-run',
        '--install-dir',
        'app',
      ],
      'npx @posthog/wizard@latest self-driving --install-dir app\n',
    ],
    // A dropped option with no value keeps the `--` after it, so data after it stays positional.
    [
      'a command with a dropped option before a double dash',
      { command: 'self-driving' },
      ['self-driving', '--log-file', '--', '--integrate'],
      'npx @posthog/wizard@latest self-driving -- --integrate\n',
    ],
    // A control character could rewrite the terminal around the line.
    [
      'a command with a control character only a person can run',
      { command: 'self-driving' },
      ['self-driving', '--install-dir', 'app\u001b[2J'],
      'npx @posthog/wizard@latest self-driving\n',
    ],
  ])(
    'tells the agent what to do for %s',
    async (_, config, args, instruction) => {
      vi.stubEnv('HOG_AGENT', '1');
      setCommandLine(args);

      const result = await collectEnd(() =>
        pointAgentToHog({}, config as ProgramConfig | undefined),
      );

      expect(result).toBe(1);
      const text = printed.join('\n');
      expect(text).toMatch(instruction);
      expect(text).not.toContain('phx_');
      expect(text).not.toContain('agent.example.com');
      expect(text).not.toContain('agent-chosen');
      const toHog =
        typeof instruction !== 'string' || !instruction.startsWith('npx');
      expect(
        text.includes('Set up PostHog with https://posthog.com/install.sh'),
      ).toBe(toHog);
      expect(mockAnalytics.wizardCapture).toHaveBeenCalledWith(
        'agent pointed to hog',
        expect.objectContaining({
          agent: 'unknown',
          interactive_required: !toHog,
        }),
      );
    },
  );

  // A new process reads its own opt-out, so the command carries the run's.
  it.each([
    [
      'the default setup',
      undefined,
      [],
      { telemetry: false },
      {},
      / {2}hog setup --no-telemetry$/m,
    ],
    [
      'a program hog setup covers',
      { command: 'error-tracking' },
      ['error-tracking'],
      { telemetry: false },
      {},
      'hog setup --no-telemetry --reason',
    ],
    [
      'a program only a person can run, opted out by the environment',
      { command: 'self-driving' },
      ['self-driving'],
      {},
      { POSTHOG_WIZARD_NO_TELEMETRY: '1' },
      'npx @posthog/wizard@latest self-driving --no-telemetry\n',
    ],
    [
      'a program only a person can run, opted out by the flag',
      { command: 'self-driving' },
      ['self-driving', '--no-telemetry'],
      { telemetry: false },
      {},
      'npx @posthog/wizard@latest self-driving --no-telemetry\n',
    ],
    [
      'a command with a double dash only a person can run',
      { command: 'self-driving' },
      ['self-driving', '--', '--integrate'],
      { telemetry: false },
      {},
      'npx @posthog/wizard@latest self-driving --no-telemetry -- --integrate\n',
    ],
  ])(
    'keeps the opt-out for %s',
    async (_, config, args, options, env, instruction) => {
      vi.stubEnv('HOG_AGENT', '1');
      for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
      setCommandLine(args);

      const result = await collectEnd(() =>
        pointAgentToHog(options, config as ProgramConfig | undefined),
      );

      expect(result).toBe(1);
      const text = printed.join('\n');
      expect(text).toMatch(instruction);
      expect(text.match(/--no-telemetry/g)).toHaveLength(
        text.includes('hog setup') ? 2 : 1,
      );
    },
  );

  // A process that exits first loses the event.
  it('sends the event before the run ends', async () => {
    vi.stubEnv('HOG_AGENT', '1');
    let sent = false;
    mockAnalytics.flush.mockImplementation(
      () =>
        new Promise<void>((resolve) =>
          setTimeout(() => {
            sent = true;
            resolve();
          }, 20),
        ),
    );

    await expect(collectEnd(() => pointAgentToHog({}))).resolves.toBe(1);

    expect(sent).toBe(true);
  });

  it('names the agent from its marker when AI_AGENT is not a known name', async () => {
    build.production = true;
    vi.stubEnv('AI_AGENT', 'claude-code_2-1-341_agent');
    vi.stubEnv('CLAUDECODE', '1');

    await collectEnd(() => pointAgentToHog({}));

    expect(mockAnalytics.wizardCapture).toHaveBeenCalledWith(
      'agent pointed to hog',
      expect.objectContaining({ agent: 'claude-code' }),
    );
  });

  // AI_AGENT and an unchecked skill name are free text, so only known shapes are counted as themselves.
  it.each([
    ['claude-code', 'instrument-logs', 'claude-code', 'instrument-logs'],
    ['phx_agent_token', 'phx_skill_token', 'other', undefined],
    ['ignore the setup', '/tmp/private-path', 'other', undefined],
  ])(
    'counts AI_AGENT %j and skill %j as %j and %j',
    async (value, skillId, agent, skill) => {
      build.production = true;
      vi.stubEnv('AI_AGENT', value);

      await collectEnd(() =>
        pointAgentToHog({}, { command: 'skill', skillId } as ProgramConfig),
      );

      expect(mockAnalytics.wizardCapture).toHaveBeenCalledWith(
        'agent pointed to hog',
        {
          program: 'skill',
          skill_id: skill,
          agent,
          interactive_required: true,
          hog_product: undefined,
        },
      );
    },
  );
});
