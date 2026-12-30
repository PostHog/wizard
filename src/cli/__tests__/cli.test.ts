import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { drainedWrite } from './helpers/drained-write.no-jest';
// Mock functions are created via vi.hoisted so they exist before the hoisted
// vi.mock factories that reference them run.
// NOTE: variable names must be unique across test files because .test.ts
// files without top-level imports/exports share a single TS project scope.
const {
  mockRunTuiCli,
  mockRunHeadlessCli,
  mockConfigureLogFileCli,
  mockTestDiscoveryCli,
} = vi.hoisted(() => ({
  mockConfigureLogFileCli: vi.fn(),
  mockTestDiscoveryCli: vi.fn(),
  // The TUI host parks on its intro; headless resolves 0.
  mockRunTuiCli: vi.fn(
    (..._args: Parameters<typeof import('@tui').runTui>) =>
      new Promise<number>(() => undefined),
  ),
  mockRunHeadlessCli: vi.fn(
    (..._args: Parameters<typeof import('@headless').runHeadless>) =>
      Promise.resolve(0),
  ),
}));

// The CLI's job ends at the host: it parses arguments, picks the TUI or the
// headless host, and hands it the launch values. These stand in for the hosts.
vi.mock(import('@tui'), async (importOriginal) => ({
  ...(await importOriginal()),
  runTui: mockRunTuiCli,
}));
vi.mock(import('@headless'), async (importOriginal) => ({
  ...(await importOriginal()),
  runHeadless: mockRunHeadlessCli,
}));

// Test discovery mode reads the repo; this stands in for that read.
vi.mock(import('@programs'), async (importOriginal) => ({
  ...(await importOriginal()),
  testDiscovery: mockTestDiscoveryCli,
}));

vi.mock('semver', () => ({ satisfies: () => true }));
vi.mock(import('@programs/posthog-integration'), () => ({
  config: {
    id: 'posthog-integration',
    steps: [],
    run: null,
  } as never,
}));
vi.mock('@utils/environment', () => ({
  isNonInteractiveEnvironment: () => false,
  readEnvironment: () => ({}),
}));
// CI-path dynamic imports need mocks to prevent unhandled rejections
vi.mock('@utils/env-api-key', () => ({
  readApiKeyFromEnv: () => undefined,
}));
vi.mock('@utils/debug', () => ({
  logToFile: vi.fn(),
  configureLogFile: mockConfigureLogFileCli,
  configureLogFileFromEnvironment: vi.fn(),
}));
vi.mock('@utils/analytics', () => ({
  analytics: {
    setTag: vi.fn(),
    wizardCapture: vi.fn(),
    flush: vi.fn().mockResolvedValue(undefined),
    shutdown: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock(import('@host/wizard-abort'), async (importOriginal) => ({
  ...(await importOriginal()),
  wizardAbort: vi.fn(),
}));

// The first test in this file loads the whole CLI module graph from source,
// which can pass vitest's 5s default on a loaded CI runner.
const CLI_TEST_TIMEOUT_MS = 15_000;

describe('CLI argument parsing', { timeout: CLI_TEST_TIMEOUT_MS }, () => {
  const originalArgv = process.argv;
  const originalSignals = new Map(
    (['SIGINT', 'SIGTERM', 'SIGHUP'] as const).map(
      (signal) => [signal, process.listeners(signal)] as const,
    ),
  );
  // eslint-disable-next-line @typescript-eslint/unbound-method
  const originalExit = process.exit;

  // The wizard's env vars that individual tests set. Cleared around each test
  // by mutating the live process.env in place — reassigning `process.env` to a
  // fresh object (as this used to) defeats yargs' `.env()` reader once the
  // module graph has been reset and yargs re-imported, so env-only flags stop
  // being picked up.
  const WIZARD_ENV_KEYS = [
    'POSTHOG_WIZARD_REGION',
    'POSTHOG_WIZARD_CI',
    'POSTHOG_WIZARD_API_KEY',
    'POSTHOG_WIZARD_INSTALL_DIR',
    'POSTHOG_WIZARD_LOCAL_DEV',
    'POSTHOG_WIZARD_LOCAL_CONTEXT_MILL',
    'POSTHOG_WIZARD_LOCAL_MCP',
    'POSTHOG_WIZARD_LOCAL_POSTHOG',
    'POSTHOG_WIZARD_CONTEXT_MILL_VERSION',
    'POSTHOG_TASK_RUN_ID',
    'POSTHOG_WIZARD_RUN_ID',
    'POSTHOG_TASK_ID',
  ];
  const clearWizardEnv = () => {
    for (const key of WIZARD_ENV_KEYS) delete process.env[key];
  };

  beforeEach(() => {
    vi.clearAllMocks();

    // Reset environment
    clearWizardEnv();

    // Mock process.exit so the test runner doesn't exit. The CLI dispatch is
    // async (it dynamically imports the matched command file), so a throwing
    // mock would escape as an unhandled rejection rather than halting the
    // handler. A no-op suffices: validation failures `return` right after
    // calling exit, and tests assert on the recorded exit code.
    process.exit = vi.fn() as unknown as typeof process.exit;
  });

  afterEach(() => {
    for (const [signal, original] of originalSignals) {
      for (const listener of process.listeners(signal)) {
        if (!original.includes(listener))
          process.removeListener(signal, listener);
      }
    }
    process.argv = originalArgv;
    process.exit = originalExit;
    clearWizardEnv();
    vi.resetModules();
  });

  const writeAndCallBack = drainedWrite();

  /**
   * Helper to run the CLI with given arguments
   */
  async function runCLI(
    args: string[],
    options?: import('../index').CliOptions,
  ) {
    process.argv = ['node', 'bin.ts', ...args];

    // vi.resetModules() (afterEach) clears the registry, so this builds the
    // command line fresh on every call, as bin.ts does.
    const { exitWith, runCli } = await import('../index');
    exitWith(() => runCli(args, options));

    await settle();
  }

  async function settle() {
    // The CLI dispatch fires detached async work (`void (async () => …)()`)
    // that awaits a deep chain of dynamic imports before reaching a mocked
    // sink. Under jest these imports were synchronous (babel-commonjs), so the
    // chain completed within runCLI; under the real ESM runner it spans many
    // async turns.
    //
    // First anchor: pump the event loop until this run reaches a sink —
    // a host (success paths) or process.exit (validation-failure paths).
    // This guarantees the run has acted before we return, so it can't leak a
    // first sink call into the next test.
    // Poll on a real timer (not a fixed event-loop-turn count): afterEach's
    // vi.resetModules() forces a full graph reload from disk on every run, so
    // the chain is I/O-bound and can be starved when vitest runs files in
    // parallel. A wall-clock budget tolerates that load; it returns as soon as
    // the sink fires, so the budget is only spent in the worst case.
    const sank = () =>
      mockRunTuiCli.mock.calls.length > 0 ||
      mockRunHeadlessCli.mock.calls.length > 0 ||
      (process.exit as unknown as Mock).mock.calls.length > 0;
    for (let i = 0; i < 300 && !sank(); i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    // Then drain: process.exit is a no-op here, so a validation-failure chain
    // keeps running past it and may still reach a host. A short wait lets
    // that trailing work finish inside this test rather than leaking into the
    // next one. (Success chains past their sink only park on the never-resolving
    // intro gate or hit mocked no-ops.)
    await new Promise((resolve) => setTimeout(resolve, 150));
  }

  /** The launch values the last host was handed; every path builds its session from them. */
  function getLastBuildSessionArgs(): Record<string, unknown> {
    const calls = [
      ...mockRunTuiCli.mock.calls,
      ...mockRunHeadlessCli.mock.calls,
    ];
    expect(calls.length).toBeGreaterThan(0);
    return calls[calls.length - 1][1].session;
  }

  /** The mode the headless host was started in. */
  function headlessMode(): string {
    const calls = mockRunHeadlessCli.mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    return calls[calls.length - 1][1].mode;
  }

  // Note: --region reaches the session only on the non-interactive paths;
  // interactively it's ignored (OAuth reads the region off the token
  // response), so the non-CI cases just assert parsing succeeds.

  describe('--region flag', () => {
    test.each(['us', 'eu'])(
      'accepts "%s" as a valid region',
      async (region) => {
        await runCLI(['--region', region]);
        expect(mockRunTuiCli).toHaveBeenCalled();
      },
    );
  });

  describe('email command', () => {
    test('`wizard email` starts the transactional email program', async () => {
      await runCLI(['email']);

      expect(mockRunTuiCli).toHaveBeenCalledTimes(1);
      expect(mockRunTuiCli.mock.calls[0][0].id).toBe('transactional-email');
    });

    test("the email offer's command runs where it is pasted, whatever POSTHOG_WIZARD_INSTALL_DIR says", async () => {
      process.env.POSTHOG_WIZARD_INSTALL_DIR = '/elsewhere';

      await runCLI(['email', '--project-id', '42', '--install-dir=.']);

      const args = getLastBuildSessionArgs();
      expect(args.projectId).toBe('42');
      expect(args.installDir).toBe(process.cwd());
    });
  });

  describe('environment variables', () => {
    test('respects POSTHOG_WIZARD_REGION', async () => {
      process.env.POSTHOG_WIZARD_REGION = 'eu';

      await runCLI([]);

      expect(mockRunTuiCli).toHaveBeenCalled();
    });

    test('CLI args override environment variables', async () => {
      process.env.POSTHOG_WIZARD_REGION = 'us';

      await runCLI(['--region', 'eu']);

      expect(mockRunTuiCli).toHaveBeenCalled();
    });

    test.each([
      ['nothing', [], {}, false],
      ['--no-telemetry', ['--no-telemetry'], {}, true],
      ['--telemetry=0', ['--telemetry=0'], {}, true],
      ['DO_NOT_TRACK', [], { DO_NOT_TRACK: '1' }, true],
      [
        'POSTHOG_WIZARD_NO_TELEMETRY',
        [],
        { POSTHOG_WIZARD_NO_TELEMETRY: 'off' },
        true,
      ],
      [
        'an empty POSTHOG_WIZARD_NO_TELEMETRY',
        [],
        { POSTHOG_WIZARD_NO_TELEMETRY: '' },
        false,
      ],
      // yargs accepts the hidden option's camel-case spelling.
      ['--noTelemetry', ['--noTelemetry'], {}, true],
      ['--noTelemetry=1', ['--noTelemetry=1'], {}, true],
      ['--noTelemetry=yes', ['--noTelemetry=yes'], {}, true],
      ['--noTelemetry=false', ['--noTelemetry=false'], {}, false],
      ['--noTelemetry=0', ['--noTelemetry=0'], {}, false],
    ])(
      'opts the run out of telemetry from %s',
      async (_case, args, env, optedOut) => {
        vi.stubEnv('DO_NOT_TRACK', undefined);
        vi.stubEnv('POSTHOG_WIZARD_NO_TELEMETRY', undefined);
        for (const [name, value] of Object.entries(env)) {
          vi.stubEnv(name, value);
        }
        // A real exit ends the process; the suite's no-op stub would hide strict parsing rejecting the variable.
        process.exit = vi.fn(() => {
          throw new Error('process.exit');
        }) as unknown as typeof process.exit;

        await runCLI(args);

        const { telemetryOptedOut } = await import('@shared/telemetry-opt-out');
        expect(process.exit).not.toHaveBeenCalled();
        expect(getLastBuildSessionArgs().noTelemetry).toBe(optedOut);
        expect(telemetryOptedOut()).toBe(optedOut);
        vi.unstubAllEnvs();
      },
    );
  });

  describe('as a library', () => {
    // Everything a run prints, from the streams and the console.
    let printed: string[];
    let silenced: { mockRestore(): void }[];

    beforeEach(async () => {
      // The tests may themselves run under a coding agent, so every marker starts empty.
      const { AGENT_ENV_KEYS } = await import('@shared/coding-agent');
      for (const key of AGENT_ENV_KEYS) vi.stubEnv(key, '');
      printed = [];
      const record = (...parts: unknown[]) => {
        printed.push(parts.join(' '));
      };
      silenced = [
        vi
          .spyOn(process.stdout, 'write')
          .mockImplementation(drainedWrite(printed)),
        vi
          .spyOn(process.stderr, 'write')
          .mockImplementation(drainedWrite(printed)),
        vi.spyOn(console, 'error').mockImplementation(record),
        vi.spyOn(console, 'log').mockImplementation(record),
      ];
    });

    afterEach(() => {
      for (const spy of silenced) spy.mockRestore();
      vi.unstubAllEnvs();
    });

    // hog runs the Wizard in its own process: the run hands back its code, and the process stays up.
    test.each([
      ['--version', ['--version'], 0, {}],
      ['an unknown flag', ['--signup'], 1, {}],
      [
        'a CI run with no API key',
        ['--ci', '--install-dir', '/tmp/test'],
        1,
        {},
      ],
      // A coding agent gets pointed to `hog setup` before any screen opens.
      ['a coding agent', [], 1, { HOG_AGENT: '1' }],
      [
        'a coding agent running a program',
        ['self-driving'],
        1,
        { HOG_AGENT: '1' },
      ],
    ])('resolves %s to %i without exiting', async (_case, args, code, env) => {
      for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
      const { runCli } = await import('../index');

      await expect(runCli(args)).resolves.toBe(code);

      expect(process.exit).not.toHaveBeenCalled();
      expect(mockRunTuiCli).not.toHaveBeenCalled();
      expect(mockRunHeadlessCli).not.toHaveBeenCalled();
      expect(printed.join('')).not.toContain('PHW_INTERNAL_UNHANDLED');
    });

    // A launcher accepts a name only when the list has it, so every listed name has to run.
    test('lists only commands that run, and never the default one', async () => {
      const stdout = vi
        .spyOn(process.stdout, 'write')
        .mockImplementation(writeAndCallBack);
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        const { listCommands, runCli } = await import('../index');
        const names = listCommands().map((command) => command.name);

        expect(names).toContain('error-tracking');
        expect(names).not.toContain('$0');
        for (const name of names) {
          await expect(runCli([name, '--help'])).resolves.toBe(0);
        }
      } finally {
        stdout.mockRestore();
        log.mockRestore();
      }
    });

    test("names the launcher's command in help and tags its run on analytics", async () => {
      const { setLauncher } = await import('@shared/launcher');
      const { analytics } = await import('@utils/analytics');
      const { runCli } = await import('../index');
      setLauncher({ name: 'hog', command: 'hog wizard', runId: 'run-1' });

      await expect(runCli(['--help'])).resolves.toBe(0);

      expect(printed.join('')).toMatch(/^hog wizard\b/m);
      expect(analytics.setTag).toHaveBeenCalledWith('launcher', 'hog');
      expect(analytics.setTag).toHaveBeenCalledWith('launcher_run_id', 'run-1');

      // A later run in the same process without a launcher clears both tags.
      setLauncher(undefined);
      await runCli(['--help']);

      expect(analytics.setTag).toHaveBeenLastCalledWith(
        'launcher_run_id',
        undefined,
      );
      expect(analytics.setTag).toHaveBeenCalledWith('launcher', undefined);
    });

    // The tutorial streams on Pi, so standalone launcher builds run it directly.
    test.each([
      ['', false],
      [' with the opt-out', true],
    ])(
      'runs the MCP tutorial under a launcher%s',
      async (_case, noTelemetry) => {
        const { setLauncher } = await import('@shared/launcher');
        const tui = await import('@tui');
        const runTuiTool = vi.spyOn(tui, 'runTuiTool').mockResolvedValue(0);
        const { runCli } = await import('../index');
        setLauncher({ name: 'hog', command: 'hog wizard', runId: 'run-1' });

        try {
          await expect(
            runCli(['mcp', 'tutorial'], { noTelemetry }),
          ).resolves.toBe(0);

          expect(runTuiTool).toHaveBeenCalledWith(
            'mcp-tutorial',
            expect.objectContaining({
              session: expect.objectContaining({ noTelemetry }),
            }),
          );
        } finally {
          setLauncher(undefined);
        }
      },
    );

    // A person reading these under hog types hog's command, not npx's.
    test.each([
      ['cli add help', ['cli', 'add', '--help'], 'hog wizard cli add --all'],
      ['an empty skill name', ['skill', ''], 'hog wizard skill audit-events'],
    ])("names the launcher's command for %s", async (_case, args, hint) => {
      // hog sets its launcher before the CLI loads, and help examples are built on load.
      vi.resetModules();
      const { setLauncher } = await import('@shared/launcher');
      setLauncher({ name: 'hog', command: 'hog wizard' });
      const { runCli } = await import('../index');

      await runCli(args);
      setLauncher(undefined);

      const output = printed.join('');
      expect(output).toContain(hint);
      expect(output).not.toMatch(/npx @posthog\/wizard|`wizard /);
    });

    // Analytics reports the command word, so a no-value flag before it must not hide it.
    test('reads the command word after a flag', async () => {
      const { runCli } = await import('../index');
      const { commandWord } = await import('@shared/command-line');

      await runCli(['--debug', 'audit', '--help']);

      expect(commandWord()).toBe('audit');
    });

    // hog hands over its own opt-out, which has to mean what --no-telemetry means.
    test.each([
      ['with', { noTelemetry: true }, true],
      ['without', {}, false],
    ])(
      "hands the session the launcher's opt-out %s it",
      async (_case, options, noTelemetry) => {
        await runCLI(['--install-dir', '/tmp/test'], options);

        expect(getLastBuildSessionArgs().noTelemetry).toBe(noTelemetry);
      },
    );
  });

  describe('backward compatibility', () => {
    test('all existing flags continue to work', async () => {
      await runCLI(['--debug', '--install-dir', '/custom/path']);

      const args = getLastBuildSessionArgs();

      // Existing flags forwarded to the host
      expect(args.debug).toBe(true);
      expect(args.installDir).toBe('/custom/path');
    });

    // `--signup` was removed, so a command or a leftover POSTHOG_WIZARD_SIGNUP that still sets it must stop with
    // an error before the Wizard starts a host or opens a browser.
    test.each([
      ['the --signup flag', ['--signup'], undefined],
      ['a leftover POSTHOG_WIZARD_SIGNUP', [], 'true'],
    ])('stops before starting anything on %s', async (_source, args, env) => {
      if (env !== undefined) process.env.POSTHOG_WIZARD_SIGNUP = env;
      const stderr = vi
        .spyOn(process.stderr, 'write')
        .mockImplementation(writeAndCallBack);
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      try {
        await runCLI(args);

        expect(process.exit).toHaveBeenCalledWith(1);
        expect(mockRunTuiCli).not.toHaveBeenCalled();
        expect(mockRunHeadlessCli).not.toHaveBeenCalled();
        const printed = [...stderr.mock.calls, ...consoleError.mock.calls]
          .flat()
          .join(' ');
        expect(printed).toMatch(/Unknown argument: signup/);
      } finally {
        delete process.env.POSTHOG_WIZARD_SIGNUP;
        stderr.mockRestore();
        consoleError.mockRestore();
      }
    });
  });

  // MCP commands now launch TUI — tested via integration tests

  describe('local dev flags', () => {
    // The hosts preflight every requested local server and abort if one is
    // down, which would stop the run. Stub the probe so
    // these assert flag plumbing rather than whether a dev stack happens to be
    // running on this machine. Reachability itself is covered in local-dev.test.
    beforeEach(() => {
      vi.stubGlobal('fetch', () =>
        Promise.resolve(new Response(null, { status: 200 })),
      );
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    // Skills resolve from the process-wide target the middleware sets, not
    // from a launch value — so assert the URL the run would actually fetch.
    async function skillsBaseUrl(): Promise<{ actual: string; local: string }> {
      const { getSkillsBaseUrl, LOCAL_SKILLS_BASE_URL } = await import(
        '@shared/constants'
      );
      return { actual: getSkillsBaseUrl(), local: LOCAL_SKILLS_BASE_URL };
    }

    test('forwards each --local-* target', async () => {
      await runCLI(['--local-context-mill']);
      const { actual, local } = await skillsBaseUrl();
      expect(actual).toBe(local);
      // Absent flags must be undefined, not false — see resolveLocalDev.
      const args = getLastBuildSessionArgs();
      expect(args.localMcp).toBeUndefined();
      expect(args.localPosthog).toBeUndefined();
    });

    test('forwards the --local-dev umbrella', async () => {
      await runCLI(['--local-dev']);
      expect(getLastBuildSessionArgs().localDev).toBe(true);
      const { actual, local } = await skillsBaseUrl();
      expect(actual).toBe(local);
    });

    // The reviewer's bug, end to end: the intro screens used to read the MCP
    // flag to pick a skills registry.
    test('--local-mcp alone leaves skills on production', async () => {
      await runCLI(['--local-mcp']);
      const { actual, local } = await skillsBaseUrl();
      expect(actual).not.toBe(local);
    });

    test('resolves POSTHOG_WIZARD_LOCAL_CONTEXT_MILL from the environment', async () => {
      process.env.POSTHOG_WIZARD_LOCAL_CONTEXT_MILL = 'true';
      await runCLI([]);
      const { actual, local } = await skillsBaseUrl();
      expect(actual).toBe(local);
    });

    // A global `local` would silently erase `--local` from
    // `wizard mcp add --help`; a global's `hidden` beats a command-level one.
    test('no global option is named `local`', async () => {
      const { GLOBAL_OPTIONS } = await import('../wizard');
      expect(Object.keys(GLOBAL_OPTIONS)).not.toContain('local');
    });
  });

  describe('--tui', () => {
    async function renderer(): Promise<string> {
      const { getTuiRenderer } = await import('@shared/tui-renderer');
      return getTuiRenderer();
    }
    afterEach(() => {
      delete process.env.POSTHOG_WIZARD_TUI;
    });

    test('is Ink unless the flag or the environment says Go, and the flag wins', async () => {
      await runCLI([]);
      expect(await renderer()).toBe('ink');
      await runCLI(['--tui=go']);
      expect(await renderer()).toBe('go');
      process.env.POSTHOG_WIZARD_TUI = 'go';
      await runCLI([]);
      expect(await renderer()).toBe('go');
      await runCLI(['--tui=ink']);
      expect(await renderer()).toBe('ink');
    });
  });

  describe('--context-mill-version', () => {
    const PINNED =
      'https://github.com/PostHog/context-mill/releases/download/v1.67.0';

    async function skillsBaseUrl(): Promise<string> {
      const { getSkillsBaseUrl } = await import('@shared/constants');
      return getSkillsBaseUrl();
    }

    test('pins the skills origin to the release', async () => {
      await runCLI(['--context-mill-version', '1.67.0']);
      expect(mockRunTuiCli).toHaveBeenCalled();
      expect(await skillsBaseUrl()).toBe(PINNED);
    });

    // The cloud runner configures a run through the sandbox environment.
    test('resolves POSTHOG_WIZARD_CONTEXT_MILL_VERSION from the environment', async () => {
      process.env.POSTHOG_WIZARD_CONTEXT_MILL_VERSION = 'v1.67.0';
      await runCLI([]);
      expect(mockRunTuiCli).toHaveBeenCalled();
      expect(await skillsBaseUrl()).toBe(PINNED);
    });

    test('rejects a value that is not a release version', async () => {
      process.env.POSTHOG_WIZARD_CONTEXT_MILL_VERSION = '../../evil';
      await runCLI([]);
      expect(process.exit).toHaveBeenCalledWith(1);
    });

    test('rejects a pin combined with a local context-mill', async () => {
      await runCLI(['--context-mill-version', '1.67.0', '--local-dev']);
      expect(process.exit).toHaveBeenCalledWith(1);
    });
  });

  describe('--ci flag', () => {
    test('accepts --region for a flat program command', async () => {
      await runCLI([
        'mcp-analytics',
        '--ci',
        '--region',
        'us',
        '--api-key',
        'phx_test',
        '--install-dir',
        '/tmp/test',
      ]);

      expect(process.exit).not.toHaveBeenCalledWith(1);
    });

    test('defaults to false when not specified', async () => {
      await runCLI([]);

      const args = getLastBuildSessionArgs();
      expect(args.ci).toBe(false);
    });

    test('can be set to true', async () => {
      await runCLI([
        '--ci',
        '--region',
        'us',
        '--api-key',
        'phx_test',
        '--install-dir',
        '/tmp/test',
      ]);

      const args = getLastBuildSessionArgs();
      expect(args.ci).toBe(true);
    });

    test('does not require --region when --ci is set', async () => {
      await runCLI([
        '--ci',
        '--api-key',
        'phx_test',
        '--install-dir',
        '/tmp/test',
      ]);

      expect(process.exit).not.toHaveBeenCalledWith(1);
    });

    test('leaves region unset when --region is not passed', async () => {
      await runCLI([
        '--ci',
        '--api-key',
        'phx_test',
        '--install-dir',
        '/tmp/test',
      ]);

      const args = getLastBuildSessionArgs();
      expect(args.region).toBeUndefined();
    });

    test('starts the headless host in ci mode', async () => {
      await runCLI([
        '--ci',
        '--api-key',
        'phx_test',
        '--install-dir',
        '/tmp/test',
      ]);

      expect(headlessMode()).toBe('ci');
      expect(mockRunTuiCli).not.toHaveBeenCalled();
    });

    // The CI bot authenticates with a wizard-app pha_ token, the same
    // credential headless takes. Either key reaches the host untouched and
    // neither draws the unexpected-prefix warning.
    test.each(['phx_ci_key', 'pha_ci_bot_token'])(
      'accepts %s without a prefix warning',
      async (apiKey) => {
        const log = vi
          .spyOn(console, 'log')
          .mockImplementation(() => undefined);
        try {
          await runCLI([
            '--ci',
            '--api-key',
            apiKey,
            '--install-dir',
            '/tmp/test',
          ]);

          expect(process.exit).not.toHaveBeenCalledWith(1);
          expect(getLastBuildSessionArgs().apiKey).toBe(apiKey);
          const lines = log.mock.calls.map((c) => c.map(String).join(' '));
          expect(lines.some((l) => l.includes('does not start with'))).toBe(
            false,
          );
        } finally {
          log.mockRestore();
        }
      },
    );
  });

  // The experimental headless flag is the published-build sibling of --ci: it
  // routes through the same non-interactive runner (session.ci === true), but
  // is its own flag and tags the build distinctly so the two modes segment in
  // analytics. Its CLI name is intentionally ugly/undocumented — sourced from
  // HEADLESS_FLAG in src/env.ts so this test never has to spell it out.
  describe('headless flag', () => {
    // Source of truth: HEADLESS_FLAG in src/env.ts. Hardcoded
    // here (not imported) to keep this file free of top-level imports — see the
    // note at the top of the file.
    const headlessFlag = '--headless-DONOTUSE-EXPERIMENTAL';

    test("starts the headless host in headless mode (not 'ci')", async () => {
      await runCLI([
        headlessFlag,
        '--api-key',
        'pha_test',
        '--install-dir',
        '/tmp/test',
      ]);

      expect(headlessMode()).toBe('headless');
    });

    // The dispatch checks the headless flag before --ci, so headless wins when
    // both are passed. Not a supported combination, but pin the precedence.
    test('takes precedence over --ci when both are passed', async () => {
      await runCLI([
        '--ci',
        headlessFlag,
        '--api-key',
        'pha_test',
        '--install-dir',
        '/tmp/test',
      ]);

      expect(headlessMode()).toBe('headless');
    });

    test('does not require --region when headless is set', async () => {
      await runCLI([
        headlessFlag,
        '--api-key',
        'pha_test',
        '--install-dir',
        '/tmp/test',
      ]);

      expect(process.exit).not.toHaveBeenCalledWith(1);
    });
  });

  describe('CI environment variables', () => {
    test('respects POSTHOG_WIZARD_CI', async () => {
      process.env.POSTHOG_WIZARD_CI = 'true';
      process.env.POSTHOG_WIZARD_REGION = 'us';
      process.env.POSTHOG_WIZARD_API_KEY = 'phx_env_key';
      process.env.POSTHOG_WIZARD_INSTALL_DIR = '/tmp/test';

      await runCLI([]);

      const args = getLastBuildSessionArgs();
      expect(args.ci).toBe(true);
    });

    test('respects POSTHOG_WIZARD_API_KEY', async () => {
      process.env.POSTHOG_WIZARD_CI = 'true';
      process.env.POSTHOG_WIZARD_REGION = 'eu';
      process.env.POSTHOG_WIZARD_API_KEY = 'phx_env_key';
      process.env.POSTHOG_WIZARD_INSTALL_DIR = '/tmp/test';

      await runCLI([]);

      const args = getLastBuildSessionArgs();
      expect(args.apiKey).toBe('phx_env_key');
    });

    test('accepts the task-run identity the sandbox exports', async () => {
      // These two are read straight from the environment, never as CLI options,
      // and their names must stay outside the POSTHOG_WIZARD_ prefix for that to
      // hold: `.env('POSTHOG_WIZARD')` turns every prefixed variable into an
      // option name and `.strictOptions()` fails the run on one it doesn't know,
      // so renaming them under the prefix would exit every cloud run before the
      // wizard does any work.
      process.env.POSTHOG_WIZARD_CI = 'true';
      process.env.POSTHOG_WIZARD_REGION = 'us';
      process.env.POSTHOG_WIZARD_API_KEY = 'phx_env_key';
      process.env.POSTHOG_WIZARD_INSTALL_DIR = '/tmp/test';
      process.env.POSTHOG_TASK_RUN_ID = 'task-run-uuid';
      process.env.POSTHOG_TASK_ID = 'task-uuid';

      await runCLI([]);

      expect(process.exit).not.toHaveBeenCalledWith(1);
    });

    test('POSTHOG_WIZARD_LOG_FILE picks the log file instead of failing the run', async () => {
      process.env.POSTHOG_WIZARD_CI = 'true';
      process.env.POSTHOG_WIZARD_REGION = 'us';
      process.env.POSTHOG_WIZARD_API_KEY = 'phx_env_key';
      process.env.POSTHOG_WIZARD_INSTALL_DIR = '/tmp/test';
      const original = process.env.POSTHOG_WIZARD_LOG_FILE;
      process.env.POSTHOG_WIZARD_LOG_FILE = '/tmp/wizard-cli-test.log';
      try {
        await runCLI([]);
        expect(process.exit).not.toHaveBeenCalledWith(1);
        expect(mockConfigureLogFileCli).toHaveBeenCalledWith({
          path: '/tmp/wizard-cli-test.log',
          pin: true,
        });
      } finally {
        if (original === undefined) delete process.env.POSTHOG_WIZARD_LOG_FILE;
        else process.env.POSTHOG_WIZARD_LOG_FILE = original;
      }
    });

    test('accepts the explicit WizardRun assignment through the strict environment parser', async () => {
      process.env.POSTHOG_WIZARD_CI = 'true';
      process.env.POSTHOG_WIZARD_REGION = 'us';
      process.env.POSTHOG_WIZARD_API_KEY = 'pha_test';
      process.env.POSTHOG_WIZARD_INSTALL_DIR = '/tmp/test';
      process.env.POSTHOG_WIZARD_RUN_ID =
        '019edb1a-cce4-4000-8f6d-682061862da9';
      await runCLI([]);
      expect(process.exit).not.toHaveBeenCalledWith(1);
      expect(getLastBuildSessionArgs().runId).toBeUndefined();
    });

    test('CLI args override CI environment variables', async () => {
      process.env.POSTHOG_WIZARD_CI = 'true';
      process.env.POSTHOG_WIZARD_REGION = 'us';
      process.env.POSTHOG_WIZARD_API_KEY = 'phx_env_key';
      process.env.POSTHOG_WIZARD_INSTALL_DIR = '/tmp/test';

      await runCLI([
        '--region',
        'eu',
        '--api-key',
        'phx_cli_key',
        '--install-dir',
        '/other/path',
      ]);

      const args = getLastBuildSessionArgs();
      expect(args.apiKey).toBe('phx_cli_key');
      expect(args.region).toBe('eu');
    });
  });

  describe('non-interactive run validation', () => {
    // Exits inside the async handler become unhandled rejections if
    // process.exit throws. Override to a silent no-op for this block — the
    // handler's exit calls are always terminal, so "continuing" past them is
    // harmless and lets us assert on both the exit code and mock state.
    beforeEach(() => {
      process.exit = vi.fn() as unknown as typeof process.exit;
    });

    test.each([
      ['--ci', ['--install-dir', '/tmp/test'], 'PHW_ARGS_MISSING_API_KEY'],
      ['--ci', ['--api-key', 'phx_test'], 'PHW_ARGS_MISSING_INSTALL_DIR'],
      [
        '--headless-DONOTUSE-EXPERIMENTAL',
        ['--install-dir', '/tmp/test'],
        'PHW_ARGS_MISSING_API_KEY',
      ],
      [
        '--headless-DONOTUSE-EXPERIMENTAL',
        ['--api-key', 'phx_test'],
        'PHW_ARGS_MISSING_INSTALL_DIR',
      ],
    ])(
      'refuses %s with %j as %s before starting the host',
      async (mode, args, code) => {
        const stderr = vi
          .spyOn(process.stderr, 'write')
          .mockImplementation(writeAndCallBack);
        try {
          await runCLI([mode, ...args]);

          expect(process.exit).toHaveBeenCalledWith(1);
          expect(mockRunHeadlessCli).not.toHaveBeenCalled();
          expect(stderr).toHaveBeenCalledWith(
            expect.stringMatching(new RegExp(`phw-error:.*${code}`)),
          );
        } finally {
          stderr.mockRestore();
        }
      },
    );

    test('--test-discovery previews before any credential check or host', async () => {
      mockTestDiscoveryCli.mockResolvedValue({
        program: 'posthog-integration',
      });
      // Stands in for the terminal; the exit waits for each write's callback.
      const written = vi.spyOn(process.stdout, 'write').mockImplementation(((
        _chunk: unknown,
        ...rest: unknown[]
      ) => {
        const done = rest.find((arg) => typeof arg === 'function') as
          | (() => void)
          | undefined;
        done?.();
        return true;
      }) as typeof process.stdout.write);
      try {
        // A CI run without --api-key stops, so the preview must come first.
        await runCLI([
          '--ci',
          '--install-dir',
          '/tmp/test',
          '--test-discovery',
          'json',
        ]);
        await vi.waitFor(() => expect(process.exit).toHaveBeenCalledWith(0), {
          timeout: 10_000,
        });
        expect(mockTestDiscoveryCli).toHaveBeenCalledTimes(1);
        expect(written).toHaveBeenCalledWith(
          expect.stringContaining('"program": "posthog-integration"'),
        );
      } finally {
        written.mockRestore();
      }
      expect(process.exit).not.toHaveBeenCalledWith(1);
      expect(mockRunHeadlessCli).not.toHaveBeenCalled();
      expect(mockRunTuiCli).not.toHaveBeenCalled();
    });

    test('--test-discovery previews the run as asked: its CI setting and the last --project', async () => {
      mockTestDiscoveryCli.mockResolvedValue({
        program: 'posthog-integration',
      });
      const written = vi.spyOn(process.stdout, 'write').mockImplementation(((
        _chunk: unknown,
        ...rest: unknown[]
      ) => {
        (
          rest.find((arg) => typeof arg === 'function') as
            | (() => void)
            | undefined
        )?.();
        return true;
      }) as typeof process.stdout.write);
      try {
        await runCLI([
          '--ci',
          '--install-dir',
          '/tmp/test',
          '--project',
          'apps/api',
          '--project',
          'apps/web',
          '--test-discovery',
          'json',
        ]);
        await vi.waitFor(() => expect(process.exit).toHaveBeenCalledWith(0), {
          timeout: 10_000,
        });
        expect(mockTestDiscoveryCli).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ ci: true }),
          'apps/web',
          // No gateway token was given, so the preview asks no model.
          undefined,
        );
      } finally {
        written.mockRestore();
      }
    });

    test('--test-discovery hands a pre-issued gateway token to the preview only with --test-discovery-decisions', async () => {
      mockTestDiscoveryCli.mockResolvedValue({
        program: 'posthog-integration',
      });
      const tokenFile = path.join(
        fs.mkdtempSync(path.join(os.tmpdir(), 'gateway-token-')),
        'token',
      );
      fs.writeFileSync(tokenFile, 'phs_test');
      process.env.WIZARD_CI_GATEWAY_TOKEN_FILE = tokenFile;
      const written = vi.spyOn(process.stdout, 'write').mockImplementation(((
        _chunk: unknown,
        ...rest: unknown[]
      ) => {
        (
          rest.find((arg) => typeof arg === 'function') as
            | (() => void)
            | undefined
        )?.();
        return true;
      }) as typeof process.stdout.write);
      try {
        const args = ['--install-dir', '/tmp/test', '--test-discovery', 'json'];
        // A token the shell holds for other work sends nothing on its own.
        await runCLI(args);
        await vi.waitFor(() => expect(process.exit).toHaveBeenCalledWith(0), {
          timeout: 10_000,
        });
        expect(mockTestDiscoveryCli).toHaveBeenLastCalledWith(
          expect.anything(),
          expect.anything(),
          undefined,
          undefined,
        );

        vi.mocked(process.exit).mockClear();
        await runCLI([...args, '--test-discovery-decisions']);
        await vi.waitFor(() => expect(process.exit).toHaveBeenCalledWith(0), {
          timeout: 10_000,
        });
        expect(mockTestDiscoveryCli).toHaveBeenLastCalledWith(
          expect.anything(),
          expect.anything(),
          undefined,
          { token: 'phs_test', url: 'https://ai-gateway.us.posthog.com' },
        );
      } finally {
        written.mockRestore();
        delete process.env.WIZARD_CI_GATEWAY_TOKEN_FILE;
        fs.rmSync(path.dirname(tokenFile), { recursive: true, force: true });
      }
    });

    test('an empty POSTHOG_WIZARD_TEST_DISCOVERY does not turn a run into a preview', async () => {
      process.env.POSTHOG_WIZARD_TEST_DISCOVERY = '';
      try {
        await runCLI(['--ci', '--install-dir', '/tmp/test']);
      } finally {
        delete process.env.POSTHOG_WIZARD_TEST_DISCOVERY;
      }
      // The CI path ran, and stopped on the missing --api-key.
      expect(process.exit).toHaveBeenCalledWith(1);
      expect(mockTestDiscoveryCli).not.toHaveBeenCalled();
    });

    test('rejects --ci without --api-key', async () => {
      await runCLI(['--ci', '--install-dir', '/tmp/test']);
      expect(process.exit).toHaveBeenCalledWith(1);
    });
  });
});
