import fs from 'fs';
import os from 'os';
import path from 'path';
import { DEFAULT_BINDING, runAgent, RunOutcome } from '@agent';
import {
  Harness,
  Integration,
  Sequence,
  WIZARD_VERSIONED_SDK_SKILLS_FLAG_KEY,
} from '@shared/constants';
import { HostResolution } from '@shared/host-resolution';
import { setLauncher } from '@shared/launcher';
import type { ApiUser } from '@shared/api';
import type { AgentProgress, RunResult } from '@agent/types';
import { ErrorCodes } from '@shared/errors';
import { OutroKind } from '@shared/outro';
import { RunPhase } from '@shared/run-state';
import {
  preflightClaudeSettings,
  restoreClaudeSettings,
  type ClaudeSettingsPreflight,
  type SettingsConflict,
} from '@shared/claude-settings';
import {
  evaluateWizardReadiness,
  WizardReadiness,
  type WizardReadinessResult,
} from '@shared/health-checks/readiness';
import { ServiceHealthStatus } from '@shared/health-checks/types';
import { runDecisionsSource } from '@services/detection/decisions';
import { analytics } from '@utils/analytics';
import { registerCleanup } from '@utils/cleanup';
import { logToFile } from '@utils/debug';
import { refreshAccessToken } from '@shared/oauth-tokens';
import {
  configureOAuthSession,
  oauthCredentials,
  resetOAuthSession,
} from '@shared/oauth-session';
import { preinstallPostHogCliOnce } from '@programs/shared/posthog-cli-preinstall';
import type { ResolvedProgramCredentials } from '../credentials';
import type {
  ProgramInput,
  ProgramOptions,
  ProgramProgress,
  ProgramStep,
} from '../program-input';
import type { ProgramSession } from '@programs/program-contract';
import { nothingToSetUp } from '@programs/program-contract';
import type { ProgramReadyContext } from '@programs/program-contract';
import type { ProgramRun } from '@programs/program-contract';
import type {
  CiRunnerContext,
  RunnerContext,
} from '@programs/program-contract';
import type { WizardSession } from '@services/session';
import {
  DISCOVERY_KEY,
  getDiscovery,
  getTraits,
  runDiscovery,
  setTrait,
  VERSIONED_SDK_SKILLS_ENABLED_KEY,
} from '@services/project-discovery';
import { scopeToProject } from '../detect-program';
import { AUDIT_CHECKS_KEY } from '@programs/audit';
import { FRAMEWORK_REGISTRY } from '@services/frameworks';
import { detectErrorCode } from '../detect-map';
import { config as metrics } from '@programs/metrics';
import {
  buildSession,
  ProgramAbort,
  runProgram,
  SessionStore,
  TASK_OUTCOMES_KEY,
} from '@programs';

vi.mock('@agent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@agent')>()),
  runAgent: vi.fn(),
  // Decisions mints through this; no test reaches the gateway.
  gatewayAuth: vi.fn(() => Promise.reject(new Error('no gateway in tests'))),
}));
vi.mock('@utils/analytics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@utils/analytics')>()),
  analytics: {
    runId: 'analytics-run-id',
    build: 'test',
    setTag: vi.fn(),
    setProgramTags: vi.fn(),
    wizardCapture: vi.fn(),
    captureException: vi.fn(),
    identifyUser: vi.fn(),
    setGroups: vi.fn(),
    groupIdentify: vi.fn(),
    getAllFlagsForWizard: vi.fn().mockResolvedValue({}),
    getCachedWizardFlags: vi.fn(() => null),
  },
}));
vi.mock(import('@shared/oauth-tokens'), () => ({
  refreshAccessToken: vi.fn(),
  missingOAuthScopes: vi.fn(() => []),
}));
vi.mock('@utils/debug');
vi.mock('@services/detection/decisions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@services/detection/decisions')>()),
  runDecisionsSource: vi.fn(() => Promise.resolve(null)),
}));
// Every run discovers, and discovery downloads the tool catalog.
vi.mock(
  import('@services/warehouse-sources/registry'),
  async (importOriginal) =>
    (
      await import(
        '@services/warehouse-sources/__tests__/helpers/tool-catalog.no-jest'
      )
    ).withFixtureCatalog(await importOriginal()),
);
vi.mock(import('@utils/cleanup'), () => ({
  registerCleanup: vi.fn(() => () => undefined),
}));
vi.mock(import('@shared/health-checks/readiness'), async (importOriginal) => ({
  ...(await importOriginal()),
  evaluateWizardReadiness: vi.fn(),
}));
vi.mock(import('@programs/shared/posthog-cli-preinstall'), () => ({
  preinstallPostHogCliOnce: vi.fn(),
}));
vi.mock(import('@shared/claude-settings'), async (importOriginal) => ({
  ...(await importOriginal()),
  preflightClaudeSettings: vi.fn(),
  restoreClaudeSettings: vi.fn(),
}));

const run = {
  integrationLabel: 'metrics',
  spinnerMessage: 'Configuring metrics',
  successMessage: 'Metrics configured',
  estimatedDurationMinutes: 5,
  reportFile: 'posthog-metrics-report.md',
  docsUrl: 'https://posthog.com/docs/metrics',
};

const snapshot = {
  tasks: [],
  statusMessages: ['Metrics configured'],
  usage: {
    inputTokens: 1,
    outputTokens: 2,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
  },
};

const credentials: ResolvedProgramCredentials = {
  posthog: {
    accessToken: 'phx_access_test',
    projectApiKey: 'phx_test',
    projectId: 42,
    host: HostResolution.fromRegion('us'),
  },
  project: null,
  apiUser: {
    organization: { is_ai_data_processing_approved: true },
  } as ApiUser,
};

/** A token close enough to expiry that runProgram refreshes it. */
const aging = () => ({
  ...credentials.posthog,
  accessToken: 'pha_aging',
  refreshToken: 'phr_aging',
  expiresAt: Date.now() + 10 * 60 * 1000,
});

const refreshedToken = {
  access_token: 'pha_refreshed',
  refresh_token: 'phr_rotated',
  expires_in: 3600,
  token_type: 'Bearer',
  scope: 'project:read',
};

const login = (apiUser: ApiUser | null = credentials.apiUser) => ({
  resolve: () => Promise.resolve({ ...credentials, apiUser }),
});

/** A caller's session store, as a host builds it from launch values. */
const store = (fields: Partial<WizardSession> = {}) => {
  const s = new SessionStore(buildSession({ installDir: '/project' }));
  s.update(fields);
  return s;
};

/** A plain program by default: it picks no project, whatever the registered config says. */
const input = (over: Partial<ProgramInput> = {}): ProgramInput => ({
  store: store(),
  config: { run, appliesTo: undefined },
  ...over,
});

/** A host's workflow: answers every step with `answer(step)`, in the order asked. */
const workflow = (answer: (step: ProgramStep) => boolean = () => true) => {
  const steps: ProgramStep[] = [];
  return {
    steps,
    confirmStep: vi.fn((step: ProgramStep) => {
      steps.push(step);
      return Promise.resolve(answer(step));
    }),
    finishStep: vi.fn(),
  };
};

const readiness = (decision: WizardReadiness): WizardReadinessResult => ({
  decision,
  health: {
    skillsOrigin: {
      status:
        decision === WizardReadiness.No
          ? ServiceHealthStatus.Down
          : ServiceHealthStatus.Degraded,
    },
  },
  reasons: [],
});

const managedConflict: SettingsConflict = {
  source: 'managed',
  path: '/etc/claude/managed-settings.json',
  keys: ['ANTHROPIC_BASE_URL'],
  writable: false,
};
const projectConflict: SettingsConflict = {
  source: 'project',
  path: '/project/.claude/settings',
  keys: ['apiKeyHelper'],
  writable: true,
};
const preflight = (
  over: Partial<ClaudeSettingsPreflight> = {},
): ClaudeSettingsPreflight => ({
  conflicts: [],
  warnOnly: [],
  neutralized: [],
  unfixable: [],
  ...over,
});

const agentConfig = (call = 0) => vi.mocked(runAgent).mock.calls[call][0];
const agentInput = (call = 0) => vi.mocked(runAgent).mock.calls[call][1];

describe('runProgram', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetOAuthSession();
    vi.mocked(runAgent).mockResolvedValue({
      outcome: RunOutcome.Success,
      snapshot,
    });
    vi.mocked(evaluateWizardReadiness).mockResolvedValue(
      readiness(WizardReadiness.Yes),
    );
    vi.mocked(preflightClaudeSettings).mockReturnValue(preflight());
  });

  it("runs the registered program with the caller's config laid over it, routed by its binding, and records the run in the store", async () => {
    const excludedTaskTypes = () => ['logs'];
    const { signal } = new AbortController();
    const interaction = { ask: vi.fn() };
    const resolved = {
      sequence: Sequence.linear,
      harness: Harness.anthropic,
      model: 'm',
    };
    vi.mocked(runAgent).mockImplementationOnce((_config, _input, options) => {
      options?.onProgress?.({ kind: 'binding', binding: resolved });
      options?.onProgress?.({ kind: 'lifecycle', phase: 'started' });
      options?.onProgress?.({ kind: 'status', message: 'Installing' });
      options?.onProgress?.({
        kind: 'lifecycle',
        phase: 'completed',
        message: 'Metrics configured',
      });
      return Promise.resolve({ outcome: RunOutcome.Success, snapshot });
    });
    const s = store({ harness: Harness.anthropic, sequence: Sequence.linear });
    const seen: ProgramProgress[] = [];
    const outcome = await runProgram(
      'metrics',
      {
        store: s,
        runId: 'run-1',
        config: {
          run,
          agentFlow: 'metrics-flow',
          allowedTools: ['Agent'],
          disallowedTools: ['wizard_ask'],
          excludedTaskTypes,
        },
        credentials,
      },
      {
        signal,
        interaction,
        onProgress: (progress) => void seen.push(progress),
      },
    );

    const [config, runInput, agentOptions] = vi.mocked(runAgent).mock.calls[0];
    expect(config).toMatchObject({
      programId: 'metrics',
      run,
      agentFlow: 'metrics-flow',
      allowedTools: ['Agent'],
      disallowedTools: ['wizard_ask'],
      // The agent resolves the launch overrides and flags over the program's own binding.
      routing: {
        binding: metrics.binding,
        overrides: { harness: Harness.anthropic, sequence: Sequence.linear },
      },
    });
    expect(config.excludedTaskTypes?.({})).toEqual(['logs']);
    expect(runInput.credentials).toBe(credentials.posthog);
    expect(agentOptions?.signal).toBe(signal);
    // The agent asks and notices through the caller's answerer.
    expect(agentOptions?.interaction).toBe(interaction);
    expect(outcome).toMatchObject({
      programId: 'metrics',
      outcome: RunOutcome.Success,
      runResults: [{ outcome: RunOutcome.Success }],
      diagnostics: [],
      artifacts: { reportFile: '/project/posthog-metrics-report.md' },
    });
    expect(outcome.failure).toBeUndefined();
    // The route the agent reported reaches the observer, labelled with its run.
    expect(seen[0]).toEqual({
      runId: 'run-1',
      event: { kind: 'binding', binding: resolved },
    });
    // The run's state is in the caller's store.
    expect(s.session).toMatchObject({
      credentials: { projectId: 42 },
      skillId: 'metrics',
      runPhase: RunPhase.Completed,
      outroData: { kind: OutroKind.Success, message: 'Metrics configured' },
    });
    expect(s.statusMessages).toContain('Installing');
  });

  it('a composed run ends completed and leaves the outro to its caller', async () => {
    vi.mocked(runAgent).mockImplementationOnce((_config, _input, options) => {
      options?.onProgress?.({ kind: 'lifecycle', phase: 'started' });
      return Promise.resolve({ outcome: RunOutcome.Success, snapshot });
    });
    const s = store();

    const result = await runProgram(
      'metrics',
      input({ store: s, credentials, composed: true }),
    );

    expect(result.outcome).toBe(RunOutcome.Success);
    expect(s.session.runPhase).toBe(RunPhase.Completed);
    expect(s.session.outroData).toBeNull();
  });

  describe('skills the run installs', () => {
    let dir: string;
    const skill = (id: string) => path.join(dir, '.claude', 'skills', id);
    const addSkill = (id: string) => {
      fs.mkdirSync(skill(id), { recursive: true });
      fs.writeFileSync(path.join(skill(id), '.posthog-wizard'), '');
    };

    beforeEach(() => {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-program-skills-'));
    });
    afterEach(() => {
      fs.rmSync(dir, { recursive: true, force: true });
    });

    it('removes them when the run ends and keeps skills that were already there', async () => {
      addSkill('kept-from-last-run');
      vi.mocked(runAgent).mockImplementationOnce(() => {
        addSkill('nextjs');
        return Promise.resolve({ outcome: RunOutcome.Success, snapshot });
      });

      await runProgram(
        'metrics',
        input({ store: store({ installDir: dir }), credentials }),
      );

      expect(fs.existsSync(skill('nextjs'))).toBe(false);
      expect(fs.existsSync(skill('kept-from-last-run'))).toBe(true);
    });

    it('removes them when the run fails', async () => {
      vi.mocked(runAgent).mockImplementationOnce(() => {
        addSkill('nextjs');
        return Promise.reject(new Error('agent crashed'));
      });

      await runProgram(
        'metrics',
        input({ store: store({ installDir: dir }), credentials }),
      ).catch(() => undefined);

      expect(fs.existsSync(skill('nextjs'))).toBe(false);
    });
  });

  it.each([[['batch-export-get', 'batch-export-create']], [[]], [undefined]])(
    "hands the program's PostHog tool allowlist %j to the agent",
    async (posthogTools) => {
      await runProgram(
        'metrics',
        input({ config: { run, posthogTools }, credentials }),
      );
      expect(agentConfig().posthogTools).toEqual(posthogTools);
    },
  );

  it('routes a program that declares no binding with the default one', async () => {
    await runProgram('not-registered', input({ credentials }));
    expect(agentConfig().routing.binding).toEqual(DEFAULT_BINDING);
    expect(agentConfig().programId).toBe('not-registered');
  });

  describe('the rollout gate', () => {
    const gate = { flagKey: 'wizard-gated', unavailableMessage: 'Not yet.' };
    const gated = (
      flags: Record<string, string> | undefined,
      order: string[] = [],
    ) =>
      runProgram('metrics', input({ config: { run, rolloutGate: gate } }), {
        credentials: {
          resolve: () => {
            order.push('login');
            return Promise.resolve(credentials);
          },
        },
        featureFlags:
          flags === undefined
            ? undefined
            : () => {
                order.push('flags');
                return Promise.resolve({ flags, payloads: {} });
              },
      });

    it.each([
      ['no flags loaded', undefined],
      ['the flag absent', {}],
      ['the flag false', { 'wizard-gated': 'false' }],
      ['the flag on another variant', { 'wizard-gated': 'control' }],
    ])('fails before any agent with %s', async (_name, flags) => {
      const result = await gated(flags);
      expect(result).toMatchObject({
        outcome: RunOutcome.Failed,
        failure: { code: ErrorCodes.CliFlagUnavailable, message: 'Not yet.' },
      });
      expect(runAgent).not.toHaveBeenCalled();
    });

    it('reads the flag after login and runs when it is on', async () => {
      const order: string[] = [];
      const result = await gated({ 'wizard-gated': 'true' }, order);
      expect(result.outcome).toBe(RunOutcome.Success);
      expect(order).toEqual(['login', 'flags']);
      expect(runAgent).toHaveBeenCalledOnce();
    });
  });

  it('fails before any agent when the PostHog SDK is too old for the program', async () => {
    const dir = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-too-old-')),
    );
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ dependencies: { 'posthog-node': '4.3.0' } }),
    );
    try {
      const result = await runProgram(
        'metrics',
        input({
          store: store({ installDir: dir }),
          config: { run, sdkFeature: 'errorTracking' },
          wizardFlags: { [WIZARD_VERSIONED_SDK_SKILLS_FLAG_KEY]: 'true' },
        }),
        { credentials: login() },
      );
      expect(result).toMatchObject({
        outcome: RunOutcome.Failed,
        failure: { code: ErrorCodes.DetectSdkTooOld },
      });
      expect(runAgent).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails a program with no run configuration before anything starts', async () => {
    const s = store();
    const result = await runProgram('not-registered', {
      store: s,
      credentials,
    });
    expect(result).toMatchObject({
      outcome: RunOutcome.Failed,
      failure: {
        message: 'Program "not-registered" has no run configuration.',
      },
    });
    expect(evaluateWizardReadiness).not.toHaveBeenCalled();
    expect(runAgent).not.toHaveBeenCalled();
    // A settled failure is in the store, so a host's last push carries it.
    expect(s.session.runPhase).toBe(RunPhase.Error);
    expect(s.session.outroData).toMatchObject({
      kind: OutroKind.Error,
      errorCode: ErrorCodes.InternalUnhandled,
    });
  });

  describe('detection', () => {
    it("runs a CI session's ciPreRun on a copy of the session and keeps what it wrote", async () => {
      const s = store({ ci: true });
      const ciPreRun = vi.fn((session: ProgramSession) => {
        session.installDir = '/project/apps/web';
        session.frameworkContext.scanned = true;
        return Promise.resolve();
      });
      await runProgram(
        'metrics',
        { store: s, config: { run, ciPreRun }, credentials },
        {},
      );
      expect(ciPreRun).toHaveBeenCalledOnce();
      expect(s.session.detectionComplete).toBe(true);
      expect(s.session.frameworkContext.scanned).toBe(true);
      expect(agentInput().installDir).toBe('/project/apps/web');
    });

    it("gives a CI ciPreRun's copy of the session the login it asked for", async () => {
      let seen: WizardSession['credentials'] = null;
      const ciPreRun = async (
        session: ProgramSession,
        runner: CiRunnerContext,
      ) => {
        await runner.authenticate('metrics');
        seen = session.credentials;
      };
      const s = store({ ci: true });
      await runProgram(
        'metrics',
        { store: s, config: { run, ciPreRun }, credentials },
        {},
      );
      expect(seen).toBe(credentials.posthog);
      expect(s.session.credentials).toBe(credentials.posthog);
    });

    it("ends a ProgramAbort from a CI ciPreRun as an aborted run, as main's decided stop ended", async () => {
      const s = store({ ci: true });
      const result = await runProgram(
        'metrics',
        {
          store: s,
          config: {
            run,
            ciPreRun: () =>
              Promise.reject(
                new ProgramAbort({
                  code: ErrorCodes.DetectNoFramework,
                  message: 'Could not auto-detect your framework.',
                }),
              ),
          },
          credentials,
        },
        {},
      );
      expect(result).toMatchObject({
        outcome: RunOutcome.Aborted,
        failure: { code: ErrorCodes.DetectNoFramework },
      });
      expect(s.session.outroData?.errorCode).toBe(ErrorCodes.DetectNoFramework);
      expect(runAgent).not.toHaveBeenCalled();
    });

    it("reports a CI detection's log lines as the program's own progress", async () => {
      const seen: ProgramProgress[] = [];
      const ciPreRun = (_session: ProgramSession, runner: CiRunnerContext) => {
        runner.log.info('Scanning the repo');
        runner.log.warn('Scan failed');
        return Promise.resolve();
      };
      await runProgram(
        'metrics',
        { store: store({ ci: true }), config: { run, ciPreRun }, credentials },
        { onProgress: (progress) => void seen.push(progress) },
      );
      expect(seen.map((p) => p.event).slice(0, 2)).toEqual([
        { kind: 'log', level: 'info', message: 'Scanning the repo' },
        { kind: 'log', level: 'warn', message: 'Scan failed' },
      ]);
    });

    it('skips the detection a host already ran', async () => {
      const onReady = vi.fn();
      await runProgram(
        'metrics',
        input({
          store: store({ detectionComplete: true }),
          config: { run, onReady },
          credentials,
        }),
      );
      expect(onReady).not.toHaveBeenCalled();
    });

    it('crashes on a CI ciPreRun that throws, keeping the error for the host', async () => {
      const s = store({ ci: true });
      const crash = new Error('detector crashed');
      const result = await runProgram(
        'metrics',
        {
          store: s,
          config: {
            run,
            ciPreRun: () => Promise.reject(crash),
          },
          credentials,
        },
        {},
      );
      expect(result).toMatchObject({
        outcome: RunOutcome.Crashed,
        failure: {
          code: ErrorCodes.InternalUnhandled,
          message: 'detector crashed',
          error: crash,
        },
      });
      expect(s.session.runPhase).toBe(RunPhase.Error);
      expect(runAgent).not.toHaveBeenCalled();
    });

    it('fails an unmet prerequisite with its code and detail before any login', async () => {
      const resolve = vi.fn();
      const onReady = vi.fn((ctx: ProgramReadyContext) =>
        ctx.setFrameworkContext('detectError', { kind: 'not-a-git-repo' }),
      );
      const s = store();
      const result = await runProgram(
        'metrics',
        { store: s, config: { run, onReady } },
        { credentials: { resolve } },
      );
      expect(result).toMatchObject({
        outcome: RunOutcome.Failed,
        failure: {
          code: detectErrorCode('not-a-git-repo'),
          detail: { kind: 'not-a-git-repo' },
          message: expect.stringContaining('Prerequisites not met'),
        },
      });
      expect(s.session.outroData?.errorCode).toBe(
        detectErrorCode('not-a-git-repo'),
      );
      expect(resolve).not.toHaveBeenCalled();
      expect(runAgent).not.toHaveBeenCalled();
    });
  });

  describe('the run definition', () => {
    it('builds the run from config.run on a copy of the session, keeps what it wrote, and labels the skill', async () => {
      const s = store();
      const build = vi.fn((session: ProgramSession, runner: RunnerContext) => {
        runner.setFrameworkContext('picked', 'ios');
        session.typescript = true;
        return Promise.resolve({ ...run, skillId: 'skill-x' } as ProgramRun);
      });

      await runProgram('metrics', {
        store: s,
        config: { run: build },
        credentials,
      });

      expect(build).toHaveBeenCalledWith(
        expect.objectContaining({ installDir: '/project' }),
        expect.any(Object),
      );
      expect(s.session.frameworkContext.picked).toBe('ios');
      expect(s.session.typescript).toBe(true);
      expect(s.session.skillId).toBe('skill-x');
      expect(agentConfig().run).toMatchObject({ skillId: 'skill-x' });
      expect(agentInput().skillId).toBe('skill-x');
    });

    it("reports config.run's log lines and spinner as the program's own progress", async () => {
      const seen: ProgramProgress[] = [];
      await runProgram(
        'metrics',
        input({
          runId: 'run-1',
          config: {
            run: (_session: ProgramSession, runner: RunnerContext) => {
              runner.log.warn('Installing the CLI');
              runner.spinner().start('Working');
              return Promise.resolve(run as ProgramRun);
            },
          },
          credentials,
        }),
        { onProgress: (progress) => void seen.push(progress) },
      );
      expect(seen.slice(0, 2)).toEqual([
        {
          runId: 'run-1',
          event: { kind: 'log', level: 'warn', message: 'Installing the CLI' },
        },
        {
          runId: 'run-1',
          event: { kind: 'spinner', action: 'start', message: 'Working' },
        },
      ]);
    });

    it('turns a ProgramAbort from config.run into a failed outcome with its code, before any preflight or login', async () => {
      const resolve = vi.fn();
      const s = store();
      const result = await runProgram(
        'metrics',
        {
          store: s,
          config: {
            run: () =>
              Promise.reject(
                new ProgramAbort({
                  code: ErrorCodes.DetectUnsupportedPlatform,
                  message: 'Not supported yet',
                }),
              ),
          },
        },
        { credentials: { resolve } },
      );

      expect(result).toMatchObject({
        outcome: RunOutcome.Failed,
        failure: {
          code: ErrorCodes.DetectUnsupportedPlatform,
          message: 'Not supported yet',
        },
      });
      expect(s.session.outroData?.errorCode).toBe(
        ErrorCodes.DetectUnsupportedPlatform,
      );
      expect(evaluateWizardReadiness).not.toHaveBeenCalled();
      expect(resolve).not.toHaveBeenCalled();
      expect(runAgent).not.toHaveBeenCalled();
    });

    it('rethrows any other error config.run throws, after recording it in the store', async () => {
      const error = new Error('detector crashed');
      const s = store();
      await expect(
        runProgram(
          'metrics',
          input({
            store: s,
            config: { run: () => Promise.reject(error) },
            credentials,
          }),
        ),
      ).rejects.toBe(error);
      expect(runAgent).not.toHaveBeenCalled();
      expect(s.session.runPhase).toBe(RunPhase.Error);
      expect(s.session.outroData).toMatchObject({
        kind: OutroKind.Error,
        message: 'detector crashed',
        errorCode: ErrorCodes.InternalUnhandled,
      });
    });

    it("binds the run's hooks, seed tasks, exclusions and facts to the store's session", async () => {
      const s = store();
      const postRun = vi.fn(() => Promise.resolve());
      const buildOutroData = vi.fn(() => null);
      const nextSteps = { heading: 'Next', items: ['next'] };
      const buildOutroNextSteps = vi.fn(() => nextSteps);
      const seedTasks = vi.fn(() => []);
      const excludedTaskTypes = vi.fn(() => ['logs']);
      const detectedFacts = vi.fn(() => ['A server lives in apps/mcp']);

      await runProgram('metrics', {
        store: s,
        config: {
          run: { ...run, postRun, buildOutroData, buildOutroNextSteps },
          seedTasks,
          excludedTaskTypes,
          detectedFacts,
        },
        credentials,
      });

      const {
        hooks,
        seedTasks: boundSeed,
        excludedTaskTypes: boundExcluded,
        projectFacts,
      } = agentConfig();
      const creds = credentials.posthog;
      await hooks?.postRun?.(creds);
      expect(postRun).toHaveBeenCalledWith(s.session, creds);
      // A null outro becomes "none", so the agent builds its default.
      expect(hooks?.buildOutroData?.(creds)).toBeUndefined();
      expect(buildOutroData).toHaveBeenCalledWith(s.session, creds);
      expect(hooks?.buildOutroNextSteps?.(creds, ['install'])).toBe(nextSteps);
      expect(buildOutroNextSteps).toHaveBeenCalledWith(s.session, creds, [
        'install',
      ]);
      hooks?.recordTaskOutcomes?.([]);
      expect(s.session.frameworkContext[TASK_OUTCOMES_KEY]).toEqual([]);
      boundSeed?.();
      expect(seedTasks).toHaveBeenCalledWith(s.session);
      expect(boundExcluded?.({ flag: 'on' })).toEqual(['logs']);
      expect(excludedTaskTypes).toHaveBeenCalledWith({ flag: 'on' }, s.session);
      // Facts reach the run without the Decisions service, as in production.
      expect(projectFacts?.()).toEqual(['A server lives in apps/mcp']);
      expect(detectedFacts).toHaveBeenCalledWith({}, s.session);
    });

    it("derives the run input from the store's launch values", async () => {
      await runProgram('metrics', {
        store: store({
          ci: true,
          debug: true,
          yaraReport: true,
          e2eAsk: true,
          projectId: 7,
          apiKey: 'phx_session',
          region: 'eu',
          integration: Integration.nextjs,
        }),
        config: { run },
        credentials,
      });

      expect(agentInput()).toMatchObject({
        installDir: '/project',
        skillId: 'metrics',
        integration: Integration.nextjs,
        frameworkDocsUrl:
          FRAMEWORK_REGISTRY[Integration.nextjs].metadata.docsUrl,
        flags: {
          ci: true,
          debug: true,
          yaraReport: true,
          e2eAsk: true,
          localMcp: false,
        },
        host: { projectId: 7, apiKey: 'phx_session', region: 'eu' },
      });
    });
  });

  describe('the preflight', () => {
    it.each<[string, ReturnType<typeof workflow> | undefined]>([
      ['no workflow', undefined],
      ['a workflow that continues', workflow()],
    ])('a blocking outage with %s runs anyway', async (_case, host) => {
      vi.mocked(evaluateWizardReadiness).mockResolvedValueOnce(
        readiness(WizardReadiness.No),
      );
      const s = store();
      const warnings: string[] = [];
      const result = await runProgram(
        'metrics',
        input({ store: s, credentials }),
        {
          workflow: host,
          onProgress: ({ event }) => {
            if (event.kind === 'log') warnings.push(event.message);
          },
        },
      );
      expect(result.outcome).toBe(RunOutcome.Success);
      expect(runAgent).toHaveBeenCalledOnce();
      expect(s.session.readinessResult?.decision).toBe(WizardReadiness.No);
      // With nobody to ask, the outage is reported as the run goes on.
      if (!host) {
        expect(warnings).toContain('Service health issues detected.');
        expect(warnings.join('\n')).toContain('✖ Skills download: down');
      }
    });

    it('a blocking outage the host declines fails the run before any login', async () => {
      const outage = readiness(WizardReadiness.No);
      vi.mocked(evaluateWizardReadiness).mockResolvedValueOnce(outage);
      const host = workflow((step) => step.kind !== 'service-outage');
      const resolve = vi.fn();

      const result = await runProgram('metrics', input(), {
        workflow: host,
        credentials: { resolve },
      });

      expect(host.steps).toEqual([
        expect.objectContaining({ kind: 'service-outage', readiness: outage }),
      ]);
      expect(result).toMatchObject({
        outcome: RunOutcome.Failed,
        failure: {
          code: ErrorCodes.EnvServiceOutage,
          message: expect.stringContaining('Skills download (down)'),
        },
      });
      expect(resolve).not.toHaveBeenCalled();
      expect(runAgent).not.toHaveBeenCalled();
    });

    it('reports degraded services that do not block, and runs', async () => {
      const degraded = readiness(WizardReadiness.YesWithWarnings);
      vi.mocked(evaluateWizardReadiness).mockResolvedValueOnce(degraded);
      const s = store();
      const seen: AgentProgress[] = [];

      const result = await runProgram(
        'metrics',
        input({ store: s, credentials }),
        { onProgress: ({ event }) => void seen.push(event) },
      );

      expect(seen[0]).toEqual({
        kind: 'log',
        level: 'warn',
        message: 'Service health warnings detected.',
      });
      expect(s.session.readinessResult).toEqual(degraded);
      expect(result.outcome).toBe(RunOutcome.Success);
    });

    it.each<[string, () => Partial<ProgramInput>]>([
      [
        'the host already ran it',
        () => ({
          store: store({ readinessResult: readiness(WizardReadiness.No) }),
        }),
      ],
      ['the program opts out', () => ({ config: { run, healthCheck: false } })],
    ])('skips the health check when %s', async (_case, over) => {
      const host = workflow();
      const result = await runProgram(
        'metrics',
        input({ credentials, ...over() }),
        { workflow: host },
      );
      expect(evaluateWizardReadiness).not.toHaveBeenCalled();
      expect(host.steps.map((step) => step.kind)).not.toContain(
        'service-outage',
      );
      expect(result.outcome).toBe(RunOutcome.Success);
    });

    const anthropicBinding = {
      sequence: Sequence.linear,
      harness: Harness.anthropic,
    };

    it('fails closed on a settings conflict it cannot neutralize when there is no host to ask', async () => {
      vi.mocked(preflightClaudeSettings).mockReturnValueOnce(
        preflight({
          conflicts: [managedConflict],
          unfixable: [managedConflict],
        }),
      );

      const result = await runProgram(
        'metrics',
        input({
          credentials,
          config: { run, appliesTo: undefined, binding: anthropicBinding },
        }),
      );

      expect(result).toMatchObject({
        outcome: RunOutcome.Failed,
        failure: {
          code: ErrorCodes.SettingsUnfixableConflict,
          message: expect.stringContaining('ANTHROPIC_BASE_URL'),
        },
      });
      expect(runAgent).not.toHaveBeenCalled();
    });

    it.each([
      ['no host to ask', undefined],
      ['the host declines', () => false],
    ])(
      'puts moved settings back when another conflict fails the run (%s)',
      async (_label, answer) => {
        vi.mocked(preflightClaudeSettings).mockReturnValueOnce(
          preflight({
            conflicts: [projectConflict, managedConflict],
            neutralized: [projectConflict],
            unfixable: [managedConflict],
          }),
        );

        const result = await runProgram(
          'metrics',
          input({
            credentials,
            config: { run, appliesTo: undefined, binding: anthropicBinding },
          }),
          answer ? { workflow: workflow(answer) } : {},
        );

        expect(result.outcome).toBe(RunOutcome.Failed);
        expect(runAgent).not.toHaveBeenCalled();
        expect(restoreClaudeSettings).toHaveBeenCalledWith('/project');
      },
    );

    it('hands an unfixable conflict to the host with a fix it can apply, then runs and puts the settings back', async () => {
      vi.mocked(preflightClaudeSettings)
        .mockReturnValueOnce(
          preflight({
            conflicts: [managedConflict],
            unfixable: [managedConflict],
          }),
        )
        .mockReturnValueOnce(preflight({ neutralized: [projectConflict] }));
      const host = workflow((step) => {
        if (step.kind === 'settings-conflict') step.fix();
        return true;
      });

      const result = await runProgram(
        'metrics',
        input({
          credentials,
          config: { run, appliesTo: undefined, binding: anthropicBinding },
        }),
        { workflow: host },
      );

      expect(host.steps).toContainEqual(
        expect.objectContaining({
          kind: 'settings-conflict',
          conflicts: [managedConflict],
        }),
      );
      expect(preflightClaudeSettings).toHaveBeenNthCalledWith(2, '/project');
      expect(result.outcome).toBe(RunOutcome.Success);
      expect(restoreClaudeSettings).toHaveBeenCalledWith('/project');
    });

    it.each([
      [true, RunOutcome.Success],
      [false, RunOutcome.Failed],
    ])(
      'backs up a writable project settings conflict without asking (backed up: %s → %s)',
      async (backedUp, outcome) => {
        vi.mocked(preflightClaudeSettings).mockReturnValueOnce(
          preflight({
            conflicts: [projectConflict],
            ...(backedUp
              ? { neutralized: [projectConflict] }
              : { unfixable: [projectConflict] }),
          }),
        );

        const result = await runProgram(
          'metrics',
          input({
            credentials,
            config: { run, appliesTo: undefined, binding: anthropicBinding },
          }),
        );

        expect(preflightClaudeSettings).toHaveBeenCalledWith('/project');
        expect(result.outcome).toBe(outcome);
        if (backedUp) {
          // The run neutralized them for itself; they're back once it settles.
          expect(restoreClaudeSettings).toHaveBeenCalledWith('/project');
        } else {
          expect(result.failure?.code).toBe(
            ErrorCodes.SettingsUnfixableConflict,
          );
        }
      },
    );

    it('runs Claude settings preflight when --harness anthropic overrides a Pi binding', async () => {
      vi.mocked(preflightClaudeSettings).mockReturnValueOnce(
        preflight({
          conflicts: [managedConflict],
          unfixable: [managedConflict],
        }),
      );

      const result = await runProgram(
        'metrics',
        input({
          credentials,
          store: store({ harness: Harness.anthropic }),
          config: {
            run,
            appliesTo: undefined,
            binding: { sequence: Sequence.linear, harness: Harness.pi },
          },
        }),
      );

      expect(preflightClaudeSettings).toHaveBeenCalledWith('/project');
      expect(result.outcome).toBe(RunOutcome.Failed);
      expect(result.failure?.code).toBe(ErrorCodes.SettingsUnfixableConflict);
      expect(runAgent).not.toHaveBeenCalled();
    });

    it('skips Claude settings preflight for a Pi-bound program', async () => {
      vi.mocked(preflightClaudeSettings).mockReturnValue(
        preflight({
          conflicts: [managedConflict],
          unfixable: [managedConflict],
        }),
      );

      const result = await runProgram(
        'metrics',
        input({
          credentials,
          config: {
            run,
            appliesTo: undefined,
            binding: { sequence: Sequence.linear, harness: Harness.pi },
          },
        }),
      );

      expect(preflightClaudeSettings).not.toHaveBeenCalled();
      expect(restoreClaudeSettings).not.toHaveBeenCalled();
      expect(result.outcome).toBe(RunOutcome.Success);
      expect(runAgent).toHaveBeenCalledTimes(1);
    });

    it('skips Claude settings preflight when piOnlyPin (hog launcher) overrides an Anthropic binding or CLI flag', async () => {
      vi.mocked(preflightClaudeSettings).mockReturnValue(
        preflight({
          conflicts: [managedConflict],
          unfixable: [managedConflict],
        }),
      );
      setLauncher({ name: 'hog', command: 'hog wizard' });
      try {
        const result = await runProgram(
          'metrics',
          input({
            credentials,
            store: store({ harness: Harness.anthropic }),
            config: {
              run,
              appliesTo: undefined,
              binding: {
                sequence: Sequence.linear,
                harness: Harness.anthropic,
              },
            },
          }),
        );

        expect(preflightClaudeSettings).not.toHaveBeenCalled();
        expect(result.outcome).toBe(RunOutcome.Success);
        expect(runAgent).toHaveBeenCalledTimes(1);
      } finally {
        setLauncher(undefined);
      }
    });

    it('skips Claude settings preflight for a prepared runStep bound to Pi', async () => {
      const host = workflow();
      const result = await runProgram(
        'metrics',
        input({
          credentials,
          config: {
            run,
            appliesTo: undefined,
            binding: { sequence: Sequence.linear, harness: Harness.pi },
            runSteps: { prep: { onRunPrep: vi.fn() } },
          },
        }),
        { workflow: host },
      );

      expect(preflightClaudeSettings).not.toHaveBeenCalled();
      expect(result.outcome).toBe(RunOutcome.Success);
      expect(runAgent).toHaveBeenCalledTimes(1);
    });

    it('runs Claude settings preflight after prep for a prepared runStep bound to Anthropic', async () => {
      vi.mocked(preflightClaudeSettings).mockReturnValueOnce(
        preflight({
          conflicts: [projectConflict],
          neutralized: [projectConflict],
        }),
      );
      const host = workflow();
      const result = await runProgram(
        'metrics',
        input({
          credentials,
          config: {
            run,
            appliesTo: undefined,
            binding: anthropicBinding,
            runSteps: { prep: { onRunPrep: vi.fn() } },
          },
        }),
        { workflow: host },
      );

      expect(preflightClaudeSettings).toHaveBeenCalledExactlyOnceWith(
        '/project',
      );
      expect(restoreClaudeSettings).toHaveBeenCalledWith('/project');
      expect(result.outcome).toBe(RunOutcome.Success);
      expect(runAgent).toHaveBeenCalledTimes(1);
    });
  });

  const closed = () => Promise.reject(new Error('caller closed'));
  it.each<[string, () => ProgramOptions, RunOutcome, string]>([
    [
      'no credentials',
      () => ({}),
      RunOutcome.Failed,
      'Credentials are required to run metrics.',
    ],
    [
      'a rejecting credential provider',
      () => ({ credentials: { resolve: closed } }),
      RunOutcome.Failed,
      'caller closed',
    ],
    [
      'no org AI approval and no host to ask',
      () => ({ credentials: login(null) }),
      RunOutcome.Failed,
      'AI processing approval is required before this program can run.',
    ],
    [
      'an AI approval the host declines',
      () => ({
        credentials: login(null),
        workflow: workflow((step) => step.kind !== 'ai-approval'),
      }),
      RunOutcome.Aborted,
      'AI processing approval declined.',
    ],
  ])(
    '%s is a decided result before the agent it guards',
    async (_case, options, outcome, message) => {
      const result = await runProgram('metrics', input(), options());

      expect(result).toMatchObject({ outcome, failure: { message } });
      expect(result.runResults).toHaveLength(0);
      expect(runAgent).not.toHaveBeenCalled();
    },
  );

  it('skips the AI approval for a CI session', async () => {
    const result = await runProgram(
      'metrics',
      input({ store: store({ ci: true }) }),
      { credentials: login(null) },
    );

    expect(result.outcome).toBe(RunOutcome.Success);
    expect(runAgent).toHaveBeenCalledTimes(1);
  });

  it.each<[RunOutcome, RunResult['failure']]>([
    [
      RunOutcome.Failed,
      { code: ErrorCodes.AgentApiError, message: 'API Error' },
    ],
    [
      RunOutcome.Aborted,
      { code: ErrorCodes.AgentAbort, message: 'Agent run cancelled' },
    ],
    [
      RunOutcome.Crashed,
      {
        code: ErrorCodes.InternalUnhandled,
        message: 'mint refused',
        error: new Error('mint refused'),
      },
    ],
  ])(
    'a %s agent run settles with its failure and its run, recorded in the store',
    async (outcome, failure) => {
      const result = { outcome, failure, snapshot } as RunResult;
      vi.mocked(runAgent).mockResolvedValueOnce(result);
      const s = store();

      const settled = await runProgram(
        'metrics',
        input({ store: s, runId: 'run-1', credentials }),
      );

      expect(settled).toMatchObject({ outcome, failure });
      expect(settled.runResults).toEqual([result]);
      expect(s.session.runPhase).toBe(RunPhase.Error);
      expect(s.session.outroData).toMatchObject({
        kind: OutroKind.Error,
        message: failure?.message,
        errorCode: failure?.code,
      });
    },
  );

  it.each(['credential resolution', 'AI approval', 'the run step'] as const)(
    'a caller abort during %s reaches the capability, returns Aborted and starts nothing else',
    async (gate) => {
      const controller = new AbortController();
      // Each capability takes the invocation signal last and rejects when it aborts.
      const park = vi.fn(
        (...args: unknown[]) =>
          new Promise<never>((_resolve, reject) => {
            const { signal } = args.at(-1) as { signal: AbortSignal };
            signal.addEventListener('abort', () =>
              reject(new Error('screen closed')),
            );
          }),
      );
      const parkOn =
        (kind: ProgramStep['kind']) =>
        (step: ProgramStep, context: { signal: AbortSignal }) =>
          step.kind === kind ? park(step, context) : Promise.resolve(true);
      const options: ProgramOptions = {
        'credential resolution': { credentials: { resolve: park } },
        'AI approval': {
          credentials: login(null),
          workflow: { confirmStep: parkOn('ai-approval') },
        },
        'the run step': {
          credentials: login(),
          workflow: { confirmStep: parkOn('run') },
        },
      }[gate];

      const s = store();
      const pending = runProgram('metrics', input({ store: s }), {
        ...options,
        signal: controller.signal,
      });
      await vi.waitFor(() => expect(park).toHaveBeenCalledOnce());
      controller.abort();

      expect(await pending).toMatchObject({
        outcome: RunOutcome.Aborted,
        failure: {
          code: ErrorCodes.AgentAbort,
          message: 'Run cancelled by the caller.',
        },
      });
      // A cancel is no run failure: no error outro for a host to show a failure screen on.
      expect(s.session.outroData).toEqual({
        kind: OutroKind.Cancel,
        message: 'Run cancelled by the caller.',
      });
      expect(runAgent).not.toHaveBeenCalled();
    },
  );

  it('a caller abort during the agent run settles with a cancel outro, not an error one', async () => {
    const controller = new AbortController();
    vi.mocked(runAgent).mockImplementationOnce(() => {
      controller.abort();
      return Promise.resolve({
        outcome: RunOutcome.Aborted,
        failure: {
          code: ErrorCodes.AgentAbort,
          message: 'Agent run cancelled',
        },
        snapshot,
      } as RunResult);
    });
    const s = store();

    const settled = await runProgram(
      'metrics',
      input({ store: s, runId: 'run-1', credentials }),
      { signal: controller.signal },
    );

    expect(settled.outcome).toBe(RunOutcome.Aborted);
    expect(s.session.runPhase).toBe(RunPhase.Error);
    expect(s.session.outroData).toEqual({
      kind: OutroKind.Cancel,
      message: 'Agent run cancelled',
    });
  });

  it('a caller abort during the token refresh keeps the rotated refresh token', async () => {
    const controller = new AbortController();
    vi.mocked(refreshAccessToken).mockImplementationOnce(() => {
      controller.abort();
      return Promise.resolve(refreshedToken);
    });
    const s = store();

    const result = await runProgram(
      'metrics',
      input({ store: s, credentials: { ...credentials, posthog: aging() } }),
      { signal: controller.signal },
    );

    expect(result.outcome).toBe(RunOutcome.Aborted);
    const rotated = {
      accessToken: 'pha_refreshed',
      refreshToken: 'phr_rotated',
    };
    expect(s.session.credentials).toMatchObject(rotated);
    expect(await oauthCredentials()).toMatchObject(rotated);
    expect(runAgent).not.toHaveBeenCalled();
  });

  it('runs in order: readiness, agent started, settings, credentials, approval, flags, the run step, refresh, agent', async () => {
    const order: string[] = [];
    const answer = <T>(name: string, value: T) =>
      vi.fn(() => {
        order.push(name);
        return Promise.resolve(value);
      });
    vi.mocked(evaluateWizardReadiness).mockImplementationOnce(
      answer('readiness', readiness(WizardReadiness.Yes)),
    );
    vi.mocked(preflightClaudeSettings).mockImplementationOnce(() => {
      order.push('settings');
      return preflight();
    });
    vi.mocked(analytics.wizardCapture).mockImplementationOnce((event) => {
      order.push(event);
    });
    vi.mocked(refreshAccessToken).mockImplementationOnce(
      answer('refresh', refreshedToken),
    );
    vi.mocked(runAgent).mockImplementationOnce(
      answer('runAgent', { outcome: RunOutcome.Success, snapshot }),
    );
    const flags = {
      flags: { 'wizard-test-flag': 'on' },
      payloads: { 'wizard-test-flag': { variant: 'b' } },
    };
    const host = workflow((step) => {
      order.push(step.kind === 'run' ? `run step ${step.stepId}` : step.kind);
      return true;
    });

    const result = await runProgram(
      'metrics',
      input({
        config: {
          binding: { sequence: Sequence.linear, harness: Harness.anthropic },
          run: {
            ...run,
            integrationLabel: 'custom-label',
            skillId: 'skill-x',
            analyticsTags: { example: 'program-tag' },
          },
        },
      }),
      {
        credentials: {
          resolve: answer('credentials', {
            ...credentials,
            posthog: aging(),
            apiUser: null,
          }),
        },
        workflow: host,
        featureFlags: answer('flags', flags),
      },
    );

    expect(result.outcome).toBe(RunOutcome.Success);
    expect(order).toEqual([
      'readiness',
      'agent started',
      'settings',
      'credentials',
      'ai-approval',
      'flags',
      'run step run',
      'refresh',
      'runAgent',
    ]);
    expect(analytics.setProgramTags).toHaveBeenCalledWith();
    expect(analytics.setProgramTags).toHaveBeenLastCalledWith({
      example: 'program-tag',
    });
    expect(analytics.wizardCapture).toHaveBeenCalledWith('agent started', {
      integration: 'custom-label',
      program_id: 'metrics',
      skill_id: 'skill-x',
    });
    expect(agentConfig()).toMatchObject({
      wizardFlags: flags.flags,
      wizardFlagPayloads: flags.payloads,
    });
  });

  it("each agent run uses this run's login even when another is held", async () => {
    let parked = false;
    let release: (go: boolean) => void = () => undefined;
    const host = {
      confirmStep: (step: ProgramStep) =>
        step.kind === 'run'
          ? new Promise<boolean>((resolve) => {
              parked = true;
              release = resolve;
            })
          : Promise.resolve(true),
    };

    const pending = runProgram('metrics', input({ credentials }), {
      workflow: host,
    });
    await vi.waitFor(() => expect(parked).toBe(true));
    configureOAuthSession(
      { ...credentials.posthog, accessToken: 'phx_other', projectId: 99 },
      { rotate: (held) => Promise.resolve(held) },
    );
    release(true);
    await pending;

    expect(agentInput().credentials.projectId).toBe(42);
  });

  it('a caller mutation after the call does not reach the run', async () => {
    const wizardFlags = { 'wizard-test-flag': 'on' };

    const pending = runProgram('metrics', input({ wizardFlags }), {
      credentials: login(),
    });
    wizardFlags['wizard-test-flag'] = 'off';
    await pending;

    expect(agentConfig().wizardFlags).toEqual({ 'wizard-test-flag': 'on' });
  });

  it('a provider is resolved once, then identified, and refreshed before the agent starts', async () => {
    vi.mocked(refreshAccessToken).mockResolvedValueOnce(refreshedToken);
    const apiUser = {
      distinct_id: 'user-1',
      organization: { id: 'org-1', is_ai_data_processing_approved: true },
    } as ApiUser;
    const resolve = vi
      .fn()
      .mockResolvedValue({ posthog: aging(), project: null, apiUser });
    const s = store({ baseUrl: 'https://posthog.example' });

    await runProgram('metrics', input({ store: s }), {
      credentials: { resolve },
    });

    expect(resolve).toHaveBeenCalledOnce();
    expect(analytics.identifyUser).toHaveBeenCalledExactlyOnceWith(apiUser);
    expect(refreshAccessToken).toHaveBeenCalledExactlyOnceWith(
      'phr_aging',
      'https://posthog.example',
    );
    expect(agentInput().credentials.accessToken).toBe('pha_refreshed');
    expect(s.session).toMatchObject({
      credentials: { refreshToken: 'phr_rotated' },
    });
  });

  it("reuses the store's login and records a refreshed token on it, keeping its host", async () => {
    vi.mocked(refreshAccessToken).mockResolvedValueOnce(refreshedToken);
    const resolve = vi.fn();
    const s = store({ credentials: aging(), apiUser: credentials.apiUser });

    await runProgram('metrics', input({ store: s }), {
      credentials: { resolve },
    });

    expect(resolve).not.toHaveBeenCalled();
    expect(agentInput().credentials.accessToken).toBe('pha_refreshed');
    expect(s.session.credentials?.accessToken).toBe('pha_refreshed');
    expect(s.session.credentials?.refreshToken).toBe('phr_rotated');
    expect(s.session.credentials?.host).toBeInstanceOf(HostResolution);
  });

  it('keeps a throwing observer as a diagnostic, not a failure, and ignores a late event', async () => {
    let late: ((event: AgentProgress) => void) | undefined;
    vi.mocked(runAgent).mockImplementationOnce((_config, _input, options) => {
      late = options?.onProgress;
      options?.onProgress?.({ kind: 'status', message: 'Installing' });
      return Promise.resolve({ outcome: RunOutcome.Success, snapshot });
    });
    const s = store();
    const result = await runProgram(
      'metrics',
      input({ store: s, runId: 'run-1', credentials }),
      {
        onProgress: () => {
          throw new Error('observer broke');
        },
      },
    );
    late?.({ kind: 'status', message: 'After' });

    expect(result.outcome).toBe(RunOutcome.Success);
    expect(result.diagnostics).toEqual([
      { runId: 'run-1', eventKind: 'status', message: 'observer broke' },
    ]);
    // The store still has the event the observer threw on, and not the late one.
    expect(s.statusMessages).toEqual(['Installing']);
  });

  it("pre-installs error-tracking's posthog-cli for the project the host picks before its run step", async () => {
    // Detection found the framework of the project the run works in.
    const s = store({
      detectionComplete: true,
      integration: Integration.swift,
    });

    await runProgram(
      'error-tracking',
      { store: s, credentials },
      { workflow: workflow() },
    );

    expect(preinstallPostHogCliOnce).toHaveBeenCalledWith(
      'error tracking posthog-cli preinstall failed',
      { integration: Integration.swift },
      expect.anything(),
    );
    expect(runAgent).toHaveBeenCalledOnce();
  });

  describe('composed runs', () => {
    const composed = (prep = vi.fn()) => ({
      run,
      runSteps: {
        'integrate-run': {
          runProgramId: 'metrics',
          onRunPrep: prep,
        },
      },
    });

    it('with a workflow, runs each run step it confirms, then its own run, each reported', async () => {
      const prep = vi.fn((session: ProgramSession) => {
        session.frameworkContext.picked = 'web';
        return Promise.resolve();
      });
      const host = workflow();
      // The host ran self-driving's detection before the run.
      const s = store({ detectionComplete: true });

      const result = await runProgram(
        'self-driving',
        { store: s, config: composed(prep), credentials },
        { workflow: host },
      );

      expect(result.outcome).toBe(RunOutcome.Success);
      expect(result.runResults).toHaveLength(2);
      expect(agentConfig(0)).toMatchObject({
        programId: 'metrics',
        composed: true,
      });
      // Every run works in the project the run works in.
      expect(agentInput(0).installDir).toBe('/project');
      expect(agentConfig(1)).toMatchObject({
        programId: 'self-driving',
        composed: false,
      });
      expect(agentInput(1).installDir).toBe('/project');
      expect(host.steps.filter((step) => step.kind === 'run')).toEqual([
        expect.objectContaining({
          stepId: 'integrate-run',
          programId: 'metrics',
        }),
        expect.objectContaining({ stepId: 'run', programId: 'self-driving' }),
      ]);
      expect(host.finishStep).toHaveBeenCalledTimes(2);
      // A scoped run's prep writes stay in its own copy of the session.
      expect(prep).toHaveBeenCalledOnce();
      expect(s.session.frameworkContext.picked).toBeUndefined();
    });

    it('copies a framework a run step detects back to the store', async () => {
      const prep = vi.fn((session: ProgramSession) => {
        session.detectedFrameworkLabel = 'Django';
        return Promise.resolve();
      });
      const s = store({ detectionComplete: true });

      await runProgram(
        'self-driving',
        { store: s, config: composed(prep), credentials },
        { workflow: workflow() },
      );

      expect(s.session.detectedFrameworkLabel).toBe('Django');
    });

    it('skips a run step the host declines', async () => {
      const host = workflow(
        (step) => step.kind !== 'run' || step.stepId !== 'integrate-run',
      );

      await runProgram(
        'self-driving',
        input({
          store: store({ detectionComplete: true }),
          config: composed(),
          credentials,
        }),
        { workflow: host },
      );

      expect(runAgent).toHaveBeenCalledOnce();
      expect(agentConfig().programId).toBe('self-driving');
    });

    it('with no workflow, runs only its own run', async () => {
      await runProgram(
        'self-driving',
        input({
          store: store({ detectionComplete: true }),
          config: composed(),
          credentials,
        }),
      );

      expect(runAgent).toHaveBeenCalledOnce();
      expect(agentConfig().programId).toBe('self-driving');
    });
  });

  describe('the audit ledger', () => {
    let installDir: string;
    const ledgerFile = '.posthog-audit-checks.json';
    const ledgerPath = () => path.join(installDir, ledgerFile);
    const audit = (s = new SessionStore(buildSession({ installDir }))) => ({
      store: s,
      config: { run, auditLedgerFile: ledgerFile },
      credentials,
    });
    /** The agent seeds the ledger and, like a real run, never runs the `rm`. */
    const seedThen =
      (finish: typeof runAgent): typeof runAgent =>
      (...args) => {
        fs.writeFileSync(ledgerPath(), '[]');
        return finish(...args);
      };
    const succeed: typeof runAgent = () =>
      Promise.resolve({ outcome: RunOutcome.Success, snapshot });

    beforeEach(() => {
      installDir = fs.mkdtempSync(path.join(os.tmpdir(), 'audit-ledger-'));
    });
    afterEach(() => fs.rmSync(installDir, { recursive: true, force: true }));

    it('is removed from the project once the run settles', async () => {
      vi.mocked(runAgent).mockImplementation(seedThen(succeed));
      await runProgram('audit', audit());
      expect(fs.existsSync(ledgerPath())).toBe(false);
    });

    it('is removed when the run throws', async () => {
      const error = new Error('agent crashed');
      vi.mocked(runAgent).mockImplementation(
        seedThen(() => Promise.reject(error)),
      );
      await expect(runProgram('audit', audit())).rejects.toBe(error);
      expect(fs.existsSync(ledgerPath())).toBe(false);
    });

    it('is removed by the abort cleanup', async () => {
      const onAbort: Array<() => void> = [];
      vi.mocked(registerCleanup).mockImplementation((fn) => {
        onAbort.push(fn);
        return () => undefined;
      });
      let leftAfterAbort = true;
      vi.mocked(runAgent).mockImplementation(
        seedThen((...args) => {
          onAbort.forEach((fn) => fn());
          leftAfterAbort = fs.existsSync(ledgerPath());
          return succeed(...args);
        }),
      );
      await runProgram('audit', audit());
      expect(leftAfterAbort).toBe(false);
    });

    it('keeps a finished run a success when the ledger cannot be removed', async () => {
      vi.mocked(runAgent).mockImplementation((...args) => {
        fs.mkdirSync(ledgerPath());
        return succeed(...args);
      });
      const result = await runProgram('audit', audit());
      expect(result.outcome).toBe(RunOutcome.Success);
      expect(logToFile).toHaveBeenCalledWith(
        expect.stringContaining('[audit-ledger] could not remove'),
      );
    });

    it('mirrors a last write the watcher has not read yet into the store', async () => {
      const checks = [
        { id: 'sdk', area: 'SDK', label: 'Install the SDK', status: 'pass' },
      ];
      vi.mocked(runAgent).mockImplementation((...args) => {
        fs.writeFileSync(ledgerPath(), JSON.stringify(checks));
        return succeed(...args);
      });
      const s = new SessionStore(buildSession({ installDir }));
      await runProgram('audit', audit(s));
      expect(s.session.frameworkContext[AUDIT_CHECKS_KEY]).toEqual(checks);
    });
  });

  describe('a (program, project) pair', () => {
    let repo: string;
    const write = (file: string, content: string, dir = repo) => {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), content);
    };

    beforeEach(() => {
      repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'pair-')));
      write('package.json', '{}');
      write('pnpm-workspace.yaml', 'packages:\n  - apps/*\n');
      write(
        'apps/web/package.json',
        JSON.stringify({ dependencies: { 'posthog-js': '^1.0.0' } }),
      );
      write('apps/api/package.json', '{}');
    });

    afterEach(() => fs.rmSync(repo, { recursive: true, force: true }));

    const pairStore = () =>
      new SessionStore(buildSession({ installDir: repo }));

    describe('the picker and the program agree', () => {
      it('finds the MCP server of a workspace member from the workspace root', async () => {
        write(
          'apps/mcp-server/package.json',
          JSON.stringify({
            dependencies: { '@modelcontextprotocol/sdk': '^1' },
          }),
        );
        write(
          'apps/mcp-server/src/index.ts',
          "import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';\nnew McpServer({ name: 'demo', version: '1.0.0' });\n",
        );

        const result = await runProgram(
          'mcp-analytics',
          { store: pairStore(), config: {} },
          { credentials: login(), workflow: workflow() },
        );

        expect(result.failure).toBeUndefined();
        expect(agentInput().installDir).toBe(
          path.join(repo, 'apps/mcp-server'),
        );
      });

      it('finds an MCP server the scan names by its app folder, not by a file', async () => {
        // The entry point starts a server another file builds, so the scan suggests the app, not one file.
        write(
          'apps/mcp/package.json',
          JSON.stringify({
            name: '@acme/mcp',
            bin: { 'acme-mcp': 'dist/index.js' },
            dependencies: { '@modelcontextprotocol/server': '^1' },
          }),
        );
        write(
          'apps/mcp/src/index.ts',
          "import { serveStdio } from '@modelcontextprotocol/server/stdio';\nimport { createMcpServer } from './shared';\nserveStdio(createMcpServer);\n",
        );
        write(
          'apps/mcp/src/shared.ts',
          "import { McpServer } from '@modelcontextprotocol/server';\nexport function createMcpServer() {\n  return new McpServer({ name: 'acme', version: '1.0.0' });\n}\n",
        );
        const { scanMcpAnalyticsProject } = await import(
          '../../mcp-analytics/setup'
        );
        expect((await scanMcpAnalyticsProject(repo)).candidates).toEqual([
          'apps/mcp',
        ]);

        const result = await runProgram(
          'mcp-analytics',
          { store: pairStore(), config: {} },
          { credentials: login(), workflow: workflow() },
        );

        expect(result.failure).toBeUndefined();
        expect(agentInput().installDir).toBe(path.join(repo, 'apps/mcp'));
      });

      /** A host that picks `project` on the project selection, and keeps every step it was asked. */
      const picking = (project: string) => {
        const host = workflow();
        host.confirmStep.mockImplementation((step: ProgramStep) => {
          host.steps.push(step);
          if (step.kind === 'project-selection') step.selectProject(project);
          return Promise.resolve(true);
        });
        return host;
      };

      it('runs revenue analytics in a Django API the picker lists as eligible', async () => {
        write(
          'apps/shop/package.json',
          JSON.stringify({
            dependencies: { 'posthog-js': '^1', stripe: '^14' },
          }),
        );
        write('apps/billing/manage.py', '');
        write(
          'apps/billing/requirements.txt',
          'django==5.0\nposthog==3.5.0\nstripe==9.0.0\n',
        );

        const result = await runProgram(
          'revenue-analytics-setup',
          { store: pairStore(), config: {} },
          { credentials: login(), workflow: picking('apps/billing') },
        );

        expect(result.failure).toBeUndefined();
        expect(agentInput().installDir).toBe(path.join(repo, 'apps/billing'));
      });

      it('runs the web analytics doctor in a Nuxt app the picker lists as eligible', async () => {
        write(
          'apps/web/package.json',
          JSON.stringify({ dependencies: { next: '^15', 'posthog-js': '^1' } }),
        );
        write(
          'apps/site/package.json',
          JSON.stringify({
            dependencies: { nuxt: '^3', '@posthog/nuxt': '^1' },
          }),
        );

        const result = await runProgram(
          'web-analytics-doctor',
          { store: pairStore(), config: {} },
          { credentials: login(), workflow: picking('apps/site') },
        );

        expect(result.failure).toBeUndefined();
        expect(agentInput().installDir).toBe(path.join(repo, 'apps/site'));
      });

      it('runs the audit in a root app that keeps a library in a workspace', async () => {
        const app = fs.realpathSync(
          fs.mkdtempSync(path.join(os.tmpdir(), 'app-')),
        );
        write(
          'package.json',
          JSON.stringify({
            workspaces: ['packages/*'],
            dependencies: { next: '^15', react: '^19', 'posthog-js': '^1' },
          }),
          app,
        );
        write(
          'packages/ui/package.json',
          JSON.stringify({ name: '@acme/ui', dependencies: { react: '^19' } }),
          app,
        );

        const result = await runProgram(
          'audit',
          {
            store: new SessionStore(buildSession({ installDir: app })),
            config: {},
          },
          { credentials: login(), workflow: workflow() },
        );

        expect(result.failure).toBeUndefined();
        expect(agentInput().installDir).toBe(app);
        fs.rmSync(app, { recursive: true, force: true });
      });
    });

    it("runs in the pair's project and reads its traits", async () => {
      const s = pairStore();
      const result = await runProgram(
        'metrics',
        input({ store: s, project: 'apps/web' }),
        { credentials: login() },
      );

      expect(result.outcome).toBe(RunOutcome.Success);
      expect(agentInput().installDir).toBe(path.join(repo, 'apps/web'));
      expect(s.session.runProject).toBe('apps/web');
      expect(agentConfig().traitKeys?.()).toMatchObject({
        posthogInstalled: ['yes'],
        workspaceRoot: ['.'],
      });
    });

    it('runs in the project the run started in when the caller names none', async () => {
      const s = pairStore();
      await runProgram('metrics', input({ store: s }), {
        credentials: login(),
      });

      expect(agentInput().installDir).toBe(repo);
      expect(s.session.runProject).toBe('.');
    });

    const everyProject = { run, appliesTo: () => true };

    it('asks the host which project to work in, and works in the pick', async () => {
      const s = pairStore();
      const host = workflow();
      host.confirmStep.mockImplementation((step: ProgramStep) => {
        host.steps.push(step);
        if (step.kind === 'project-selection') step.selectProject('apps/web');
        return Promise.resolve(true);
      });

      const result = await runProgram(
        'metrics',
        input({ store: s, config: everyProject }),
        { credentials: login(), workflow: host },
      );

      expect(result.outcome).toBe(RunOutcome.Success);
      const selectionStep = host.steps.find(
        (step) => step.kind === 'project-selection',
      );
      // The root only holds the apps, so the selection starts on the first one.
      expect(selectionStep).toMatchObject({
        projectSelection: {
          repoType: 'monorepo',
          selectedProjectPath: 'apps/api',
        },
      });
      expect(agentInput().installDir).toBe(path.join(repo, 'apps/web'));
      expect(s.session.runProject).toBe('apps/web');
    });

    it('stays in the folder the run started in when the person picks it, though it only holds the apps', async () => {
      const s = pairStore();
      const host = workflow();
      host.confirmStep.mockImplementation((step: ProgramStep) => {
        if (step.kind === 'project-selection') step.selectProject('.');
        return Promise.resolve(true);
      });

      const result = await runProgram(
        'metrics',
        input({ store: s, config: everyProject }),
        { credentials: login(), workflow: host },
      );

      expect(result.outcome).toBe(RunOutcome.Success);
      expect(agentInput().installDir).toBe(repo);
      expect(s.session.runProject).toBe('.');
    });

    describe('discovery only', () => {
      const discovered = (over: Partial<ProgramInput> = {}) =>
        runProgram(
          'metrics',
          input({ store: pairStore(), config: everyProject, ...over }),
          { credentials: login() },
        );

      it('stops at the project selection: no agent runs and no report is sent', async () => {
        const s = new SessionStore(
          buildSession({ installDir: repo, ci: true }),
        );

        const result = await discovered({ store: s, discoveryOnly: true });

        expect(result.outcome).toBe(RunOutcome.Success);
        expect(result.discovery?.nothingToSetUp).toBeNull();
        expect(result.discovery?.projectSelection).toMatchObject({
          repoType: 'monorepo',
          selectedProjectPath: 'apps/api',
        });
        expect(runAgent).not.toHaveBeenCalled();
        // The run that follows sends the report and its events.
        expect(s.session.discoveryReport).toBeFalsy();
        expect(s.session.runProject).toBe('.');
      });

      it('says Decisions ranked the projects, and fails when it could not', async () => {
        const ranked = { ...everyProject, rankWith: ['decisions' as const] };
        const flags = { 'wizard-decisions-detection': 'traits' };
        vi.mocked(runDecisionsSource).mockImplementationOnce((_keys, ctx) => {
          if (ctx.sink) {
            setTrait(ctx.sink, 'apps/web', 'mainApp', 'yes', 'decisions', 0.9);
          }
          ctx.onRanked?.('ranked');
          return Promise.resolve(null);
        });

        const answered = await discovered({
          config: ranked,
          wizardFlags: flags,
          discoveryOnly: true,
        });

        expect(answered.discovery?.rankedBy).toBe('decisions');
        expect(answered.discovery?.projectSelection?.selectedProjectPath).toBe(
          'apps/web',
        );

        // No gateway token, or the call failed: a selection built without the ranking would pass for the real one.
        vi.mocked(runDecisionsSource).mockImplementationOnce((_keys, ctx) => {
          ctx.onRanked?.('unanswered');
          return Promise.resolve(null);
        });

        const refused = await discovered({
          config: ranked,
          wizardFlags: flags,
          discoveryOnly: true,
        });

        expect(refused.outcome).toBe(RunOutcome.Failed);
        expect(refused.failure?.code).toBe(ErrorCodes.DetectIncomplete);
        expect(refused.discovery).toBeUndefined();
      });

      it("fails with the refusal's code when the mint refused the ranking", async () => {
        const ranked = { ...everyProject, rankWith: ['decisions' as const] };
        vi.mocked(runDecisionsSource).mockImplementationOnce((_keys, ctx) => {
          ctx.onRanked?.({ mintRefused: ErrorCodes.GatewayRunLimit });
          return Promise.resolve(null);
        });

        const result = await discovered({
          config: ranked,
          wizardFlags: { 'wizard-decisions-detection': 'traits' },
          discoveryOnly: true,
        });

        expect(result.outcome).toBe(RunOutcome.Failed);
        expect(result.failure?.code).toBe(ErrorCodes.GatewayRunLimit);
        expect(result.discovery).toBeUndefined();
      });

      it('has no selection for a program that picks no project', async () => {
        const result = await discovered({
          config: { run, appliesTo: undefined },
          discoveryOnly: true,
        });

        expect(result.outcome).toBe(RunOutcome.Success);
        expect(result.discovery).toEqual({
          projectSelection: null,
          rankedBy: null,
          nothingToSetUp: null,
        });
      });

      it('says why there is nothing to set up, beside the selection that shows it', async () => {
        const result = await discovered({
          config: {
            run,
            appliesTo: () => false,
            exclusion: () => ({
              reason: 'has-posthog',
              label: 'already has PostHog',
            }),
          },
          discoveryOnly: true,
        });

        expect(result.outcome).toBe(RunOutcome.Success);
        expect(result.discovery?.nothingToSetUp?.reason).toBe('has-posthog');
        expect(result.discovery?.nothingToSetUp?.message).toContain(
          'Nothing to set up',
        );
        expect(
          result.discovery?.projectSelection?.projects.length,
        ).toBeGreaterThan(0);
        expect(runAgent).not.toHaveBeenCalled();
      });

      it('keeps the selection when the program stops before it with nothing to set up', async () => {
        // One project with neither SDK: revenue analytics stops in its own detection.
        const single = fs.realpathSync(
          fs.mkdtempSync(path.join(os.tmpdir(), 'discovery-only-')),
        );
        write('package.json', JSON.stringify({ dependencies: {} }), single);

        const result = await runProgram(
          'revenue-analytics-setup',
          {
            store: new SessionStore(buildSession({ installDir: single })),
            config: {},
            discoveryOnly: true,
          },
          { credentials: login() },
        );

        expect(result.failure?.code).toBe(ErrorCodes.DetectNothingToSetUp);
        expect(result.discovery?.nothingToSetUp?.reason).toBe('no-sdks');
        expect(result.discovery?.projectSelection?.projects).toHaveLength(1);
        expect(runAgent).not.toHaveBeenCalled();
        fs.rmSync(single, { recursive: true, force: true });
      });
    });

    it('works in the default when the person keeps it', async () => {
      const s = pairStore();
      const host = workflow();
      host.confirmStep.mockImplementation((step: ProgramStep) => {
        if (step.kind === 'project-selection')
          step.selectProject(step.projectSelection.selectedProjectPath);
        return Promise.resolve(true);
      });

      await runProgram('metrics', input({ store: s, config: everyProject }), {
        credentials: login(),
        workflow: host,
      });

      expect(agentInput().installDir).toBe(path.join(repo, 'apps/api'));
    });

    it('builds the discovery report once the project is picked, with the pick in it', async () => {
      // A CI session starts with sharing granted.
      const s = new SessionStore(buildSession({ installDir: repo, ci: true }));
      const seen: (string | undefined)[] = [];
      vi.mocked(runAgent).mockImplementationOnce(() => {
        // By the time an agent runs, the report holds the project it runs in.
        seen.push(
          s.session.discoveryReport?.discovery?.selection?.selected_app,
        );
        return Promise.resolve({ outcome: RunOutcome.Success, snapshot });
      });

      await runProgram(
        'metrics',
        input({ store: s, config: everyProject, project: 'apps/api' }),
        { credentials: login() },
      );

      expect(seen).toEqual(['apps/api']);
      expect(s.session.discoveryReport?.discovery).toMatchObject({
        repo_type: 'monorepo',
        app_count: 3,
        selection: {
          program_id: 'metrics',
          selected_app: 'apps/api',
          picked_by: 'caller',
        },
      });
    });

    it('reports no selection for a program that picks no project', async () => {
      const s = new SessionStore(buildSession({ installDir: repo, ci: true }));
      await runProgram('metrics', input({ store: s }), {
        credentials: login(),
      });
      expect(s.session.discoveryReport?.discovery?.selection).toBeNull();
    });

    describe('nothing to set up', () => {
      const captured = () =>
        vi
          .mocked(analytics.wizardCapture)
          .mock.calls.filter(([event]) => event === 'nothing to set up');
      /** Every app already has what the program sets up. */
      const allDone = {
        run,
        appliesTo: () => false,
        exclusion: (traits: { posthogInstalled?: string }) =>
          traits.posthogInstalled === 'yes'
            ? { reason: 'has-posthog', label: 'already has PostHog' }
            : { reason: 'needs-stripe', label: 'no Stripe SDK found' },
      };

      it('ends the run before login when no project is eligible, with the reason the apps share', async () => {
        const provider = { resolve: vi.fn(login().resolve) };
        const s = pairStore();
        const result = await runProgram(
          'metrics',
          input({ store: s, config: allDone }),
          { credentials: provider },
        );

        // An ending, not a failure: aborted, with the code and the reason.
        expect(result.outcome).toBe(RunOutcome.Aborted);
        expect(result.failure).toMatchObject({
          code: ErrorCodes.DetectNothingToSetUp,
          detail: { reason: expect.stringMatching(/^[a-z0-9]+(-[a-z0-9]+)*$/) },
        });
        expect(s.session.outroData).toMatchObject({
          kind: OutroKind.NothingToSetUp,
          errorDetail: result.failure?.detail,
        });
        expect(provider.resolve).not.toHaveBeenCalled();
        expect(runAgent).not.toHaveBeenCalled();
        expect(captured()).toEqual([
          [
            'nothing to set up',
            { program_id: 'metrics', ...result.failure?.detail },
          ],
        ]);
      });

      it('waits for login and the sources when a model source ranks the projects', async () => {
        const provider = { resolve: vi.fn(login().resolve) };
        const result = await runProgram(
          'metrics',
          input({
            store: pairStore(),
            config: { ...allDone, rankWith: ['decisions' as const] },
          }),
          { credentials: provider },
        );

        expect(provider.resolve).toHaveBeenCalled();
        expect(result.failure?.code).toBe(ErrorCodes.DetectNothingToSetUp);
        expect(runAgent).not.toHaveBeenCalled();
      });

      it('fails as incomplete when discovery could not check the whole repo', async () => {
        const s = pairStore();
        await runDiscovery({ id: 'metrics' }, s.readyContext());
        const discovery = getDiscovery(s.session);
        if (!discovery) throw new Error('discovery ran');
        // Framework detection ran out of budget before it reached every project.
        s.setFrameworkContext(DISCOVERY_KEY, {
          ...discovery,
          detectComplete: false,
        });

        const result = await runProgram(
          'metrics',
          input({ store: s, config: allDone }),
          { credentials: login() },
        );

        expect(result.outcome).toBe(RunOutcome.Failed);
        expect(result.failure?.code).toBe(ErrorCodes.DetectIncomplete);
        expect(captured()).toEqual([]);
      });

      it("ends the run with the program's own reason when it stops in the one project there is", async () => {
        fs.rmSync(path.join(repo, 'pnpm-workspace.yaml'));
        fs.rmSync(path.join(repo, 'apps'), { recursive: true });
        const result = await runProgram(
          'metrics',
          input({
            store: pairStore(),
            config: {
              appliesTo: () => true,
              run: () =>
                Promise.reject(
                  nothingToSetUp({
                    reason: 'unsupported-platform',
                    label: 'not supported on this platform yet',
                    detected: 'kmp',
                  }),
                ),
            },
          }),
          { credentials: login() },
        );

        expect(result.outcome).toBe(RunOutcome.Aborted);
        expect(result.failure).toMatchObject({
          code: ErrorCodes.DetectNothingToSetUp,
          detail: { reason: 'unsupported-platform', detected: 'kmp' },
        });
      });

      it.each([
        ['missing-stripe', 'needs-stripe'],
        ['no-posthog-sdk', 'needs-posthog'],
        ['no-sdks', 'no-sdks'],
        ['unsupported-platform', 'unsupported-platform'],
      ])(
        'turns the %s prerequisite into the %s reason, not a failure',
        async (kind, reason) => {
          const result = await runProgram(
            'metrics',
            input({
              config: {
                run,
                appliesTo: undefined,
                onReady: (ctx) => {
                  ctx.setFrameworkContext('detectError', { kind });
                  return Promise.resolve();
                },
              },
            }),
            { credentials: login() },
          );

          expect(result.outcome).toBe(RunOutcome.Aborted);
          expect(result.failure).toMatchObject({
            code: ErrorCodes.DetectNothingToSetUp,
            detail: { reason },
          });
          expect(runAgent).not.toHaveBeenCalled();
        },
      );
    });

    describe('at a workspace root with no framework of its own', () => {
      /** A program that cannot run in the root, as posthog-integration cannot with no framework there. */
      const noFrameworkAtRoot = {
        appliesTo: () => true,
        run: (session: ProgramSession) =>
          session.installDir === repo
            ? Promise.reject(
                new ProgramAbort({
                  message: 'No framework detected',
                  code: ErrorCodes.DetectNoFramework,
                }),
              )
            : Promise.resolve(run),
      };
      const picking = (projectPath: string | undefined) => {
        const host = workflow();
        host.confirmStep.mockImplementation((step: ProgramStep) => {
          host.steps.push(step);
          if (step.kind === 'project-selection')
            step.selectProject(
              projectPath ?? step.projectSelection.selectedProjectPath,
            );
          return Promise.resolve(true);
        });
        return host;
      };
      const started = () =>
        vi
          .mocked(analytics.wizardCapture)
          .mock.calls.filter(([event]) => event === 'agent started');

      it('reaches the project picker, and runs in the app the person picks', async () => {
        const host = picking('apps/api');
        const s = pairStore();
        const result = await runProgram(
          'metrics',
          input({
            store: s,
            config: noFrameworkAtRoot,
          }),
          { credentials: login(), workflow: host },
        );

        expect(
          host.steps.some((step) => step.kind === 'project-selection'),
        ).toBe(true);
        expect(result.outcome).toBe(RunOutcome.Success);
        expect(agentInput().installDir).toBe(path.join(repo, 'apps/api'));
        expect(s.session.runProject).toBe('apps/api');
        // The start is reported once, for the project the run works in.
        expect(started()).toHaveLength(1);
      });

      it('stops with the root\u2019s own failure when the caller keeps the run there', async () => {
        const result = await runProgram(
          'metrics',
          input({
            store: pairStore(),
            config: noFrameworkAtRoot,
            project: '.',
          }),
          { credentials: login(), workflow: picking(undefined) },
        );

        expect(result.outcome).toBe(RunOutcome.Failed);
        expect(result.failure?.code).toBe(ErrorCodes.DetectNoFramework);
        expect(runAgent).not.toHaveBeenCalled();
      });
    });

    it('takes the main app Decisions named when there is nobody to ask', async () => {
      vi.mocked(runDecisionsSource).mockImplementationOnce((_keys, ctx) => {
        // What the Decisions ranking writes: the main app, as a trait.
        if (ctx.sink) {
          setTrait(ctx.sink, 'apps/api', 'mainApp', 'yes', 'decisions', 0.9);
        }
        return Promise.resolve(null);
      });
      const s = pairStore();

      const result = await runProgram(
        'metrics',
        input({
          store: s,
          config: { ...everyProject, rankWith: ['decisions'] },
          wizardFlags: { 'wizard-decisions-detection': 'traits' },
        }),
        { credentials: login() },
      );

      expect(result.outcome).toBe(RunOutcome.Success);
      expect(s.session.runProject).toBe('apps/api');
      expect(agentInput().installDir).toBe(path.join(repo, 'apps/api'));
    });

    it('asks nobody without a host, and never for a program that picks no project', async () => {
      await runProgram(
        'metrics',
        input({
          store: pairStore(),
          config: everyProject,
        }),
        { credentials: login() },
      );
      // Nobody to ask: the run ends on the first app, not on the root that only holds them.
      expect(agentInput().installDir).toBe(path.join(repo, 'apps/api'));

      const host = workflow();
      await runProgram('metrics', input({ store: pairStore() }), {
        credentials: login(),
        workflow: host,
      });
      expect(host.steps.some((step) => step.kind === 'project-selection')).toBe(
        false,
      );
    });

    it('stops when the host declines the project selection', async () => {
      const result = await runProgram(
        'metrics',
        input({
          store: pairStore(),
          config: everyProject,
        }),
        {
          credentials: login(),
          workflow: workflow((step) => step.kind !== 'project-selection'),
        },
      );
      expect(result.outcome).toBe(RunOutcome.Aborted);
      expect(runAgent).not.toHaveBeenCalled();
    });

    it('works in the project a launch below it started in', async () => {
      fs.mkdirSync(path.join(repo, 'apps/web/src'));
      const s = new SessionStore(
        buildSession({ installDir: path.join(repo, 'apps/web/src') }),
      );
      await runProgram('metrics', input({ store: s }), {
        credentials: login(),
      });

      expect(s.session.runProject).toBe('apps/web');
      expect(agentInput().installDir).toBe(path.join(repo, 'apps/web'));
    });

    it('runs a composed step in the project the run works in, on its own copy of the session', async () => {
      const s = pairStore();
      const prepped: string[] = [];
      const composed = {
        run,
        runSteps: {
          'integrate-run': {
            runProgramId: 'metrics' as const,
            onRunPrep: (session: ProgramSession) => {
              prepped.push(session.installDir);
              session.frameworkContext.prepped = true;
              return Promise.resolve();
            },
          },
        },
      };

      const result = await runProgram(
        'self-driving',
        input({ store: s, config: composed, project: 'apps/web' }),
        { credentials: login(), workflow: workflow() },
      );

      expect(result.outcome).toBe(RunOutcome.Success);
      expect(prepped).toEqual([path.join(repo, 'apps/web')]);
      expect(agentInput(0).installDir).toBe(path.join(repo, 'apps/web'));
      // apps/web holds posthog-js; the root project does not.
      expect(agentConfig(0).traitKeys?.()).toMatchObject({
        posthogInstalled: ['yes'],
      });
      // The prep's writes stay on the step's copy.
      expect(s.session.frameworkContext.prepped).toBeUndefined();
    });

    it('propagates wizard-versioned-sdk-skills into traits, matchKeys, and scopeToProject only when true', async () => {
      fs.writeFileSync(
        path.join(repo, 'apps/api/package.json'),
        JSON.stringify({ dependencies: { 'posthog-node': '^5.4.0' } }),
      );
      vi.mocked(analytics.getCachedWizardFlags).mockReturnValue({
        [WIZARD_VERSIONED_SDK_SKILLS_FLAG_KEY]: 'true',
      });

      const offStore = new SessionStore(
        buildSession({ installDir: path.join(repo, 'apps/api') }),
      );
      await runProgram(
        'metrics',
        input({
          store: offStore,
          wizardFlags: { [WIZARD_VERSIONED_SDK_SKILLS_FLAG_KEY]: 'false' },
        }),
        { credentials: login() },
      );
      expect(agentConfig(0).matchKeys?.()).not.toHaveProperty('posthogSdks');

      vi.mocked(runAgent).mockClear();
      const onStore = new SessionStore(
        buildSession({ installDir: path.join(repo, 'apps/api') }),
      );
      await runProgram(
        'metrics',
        input({
          store: onStore,
          wizardFlags: { [WIZARD_VERSIONED_SDK_SKILLS_FLAG_KEY]: 'true' },
        }),
        { credentials: login() },
      );
      expect(agentConfig(0).matchKeys?.()).toMatchObject({
        posthogSdks: ['npm:posthog-node@5'],
      });

      const scopedStore = pairStore();
      await runDiscovery({ id: 'metrics' }, scopedStore.readyContext());
      scopedStore.setFrameworkContext(VERSIONED_SDK_SKILLS_ENABLED_KEY, true);
      scopeToProject(scopedStore, 'apps/api');
      expect(getTraits(scopedStore.session, 'apps/api').posthogSdks).toEqual([
        'npm:posthog-node@5',
      ]);
    });

    it("checks SDK minimums against the pair's project", async () => {
      fs.writeFileSync(
        path.join(repo, 'apps/api/package.json'),
        JSON.stringify({ dependencies: { 'posthog-node': '4.3.0' } }),
      );
      const s = pairStore();
      await runDiscovery({ id: 'metrics' }, s.readyContext());
      s.setDetectionComplete();
      const result = await runProgram(
        'metrics',
        input({
          store: s,
          project: 'apps/api',
          config: { run, sdkFeature: 'errorTracking' },
          wizardFlags: { [WIZARD_VERSIONED_SDK_SKILLS_FLAG_KEY]: 'true' },
        }),
        { credentials: login(), workflow: workflow() },
      );
      expect(result).toMatchObject({
        outcome: RunOutcome.Failed,
        failure: { code: ErrorCodes.DetectSdkTooOld },
      });
      expect(runAgent).not.toHaveBeenCalled();
    });

    it('stops on a project whose real directory is outside the workspace', async () => {
      const outside = fs.realpathSync(
        fs.mkdtempSync(path.join(os.tmpdir(), 'outside-')),
      );
      fs.writeFileSync(path.join(outside, 'package.json'), '{}');
      fs.rmSync(path.join(repo, 'apps/api'), { recursive: true });
      const s = pairStore();
      await runDiscovery({ id: 'metrics' }, s.readyContext());
      // Discovery never follows a link, so it lists none; a project list from elsewhere could.
      fs.symlinkSync(outside, path.join(repo, 'apps/api'));
      s.setProjects([...s.session.projects, { path: 'apps/api', traits: {} }]);

      const result = await runProgram(
        'metrics',
        input({ store: s, project: 'apps/api' }),
        { credentials: login() },
      );

      expect(result.outcome).toBe(RunOutcome.Aborted);
      expect(result.failure?.code).toBe(ErrorCodes.DetectBadDirectory);
      expect(runAgent).not.toHaveBeenCalled();
      fs.rmSync(outside, { recursive: true, force: true });
    });

    it('stops on a project discovery did not find', async () => {
      const result = await runProgram(
        'metrics',
        input({ store: pairStore(), project: 'apps/missing' }),
        { credentials: login() },
      );

      expect(result.outcome).toBe(RunOutcome.Aborted);
      expect(result.failure?.code).toBe(ErrorCodes.DetectBadDirectory);
      expect(runAgent).not.toHaveBeenCalled();
    });
  });

  describe('Decisions as a source', () => {
    const asks = {
      run,
      rankWith: ['decisions' as const],
      appliesTo: undefined,
    };

    it('asks nothing for a program that does not rank with Decisions', async () => {
      await runProgram('metrics', input(), { credentials: login() });
      expect(runDecisionsSource).not.toHaveBeenCalled();
    });

    const COMPARE = { 'wizard-decisions-detection': 'compare' };
    const TRAITS = { 'wizard-decisions-detection': 'traits' };

    it('asks nothing while its flag is off, absent or unreadable', async () => {
      const s = store();
      await runProgram('metrics', input({ store: s, config: asks }), {
        credentials: login(),
      });
      await runProgram(
        'metrics',
        input({
          config: asks,
          wizardFlags: { 'wizard-decisions-detection': 'false' },
        }),
        { credentials: login() },
      );
      expect(runDecisionsSource).not.toHaveBeenCalled();
      // Every Decisions request reads this, so nothing else asks either.
      expect(s.session.frameworkContext.decisionsUse).toBe('off');
    });

    it('only compares, with nowhere to write traits, when the flag says compare', async () => {
      for (const wizardFlags of [
        COMPARE,
        { 'wizard-decisions-detection': 'true' },
      ]) {
        vi.mocked(runDecisionsSource).mockClear();
        await runProgram('metrics', input({ config: asks, wizardFlags }), {
          credentials: login(),
        });
        expect(runDecisionsSource).toHaveBeenCalledOnce();
        expect(
          vi.mocked(runDecisionsSource).mock.calls[0][1].sink,
        ).toBeUndefined();
      }
    });

    it('writes its answers as traits when the flag says traits', async () => {
      await runProgram(
        'metrics',
        input({ config: asks, wizardFlags: TRAITS }),
        { credentials: login() },
      );
      const asked = vi.mocked(runDecisionsSource).mock.calls[0][1];
      expect(asked.sink).toBeDefined();
      // A program with no project to pick reads no ranking of them.
      expect(asked.rankProjects).toBe(false);
    });

    it("asks the questions again for the pair's project when the pick moves the run", async () => {
      const repo = fs.realpathSync(
        fs.mkdtempSync(path.join(os.tmpdir(), 'decisions-pair-')),
      );
      try {
        fs.writeFileSync(path.join(repo, 'package.json'), '{}');
        fs.writeFileSync(
          path.join(repo, 'pnpm-workspace.yaml'),
          'packages:\n  - apps/*\n',
        );
        for (const app of ['web', 'api']) {
          fs.mkdirSync(path.join(repo, 'apps', app), { recursive: true });
          fs.writeFileSync(path.join(repo, 'apps', app, 'package.json'), '{}');
        }
        const host = workflow();
        host.confirmStep.mockImplementation((step: ProgramStep) => {
          if (step.kind === 'project-selection') step.selectProject('apps/api');
          return Promise.resolve(true);
        });

        await runProgram(
          'metrics',
          input({
            store: new SessionStore(buildSession({ installDir: repo })),
            config: { ...asks, appliesTo: () => true },
            wizardFlags: TRAITS,
          }),
          { credentials: login(), workflow: host },
        );

        const calls = vi.mocked(runDecisionsSource).mock.calls;
        expect(calls).toHaveLength(2);
        // The repo is ranked once; the picked project only answers the questions.
        expect(calls[0][1].rankProjects).toBe(true);
        expect(calls[1][1]).toMatchObject({ rankProjects: false });
        expect(calls[1][1].session.runProject).toBe('apps/api');

        // A comparison asks once, after the pick, about the project the run works in.
        vi.mocked(runDecisionsSource).mockClear();
        await runProgram(
          'metrics',
          input({
            store: new SessionStore(buildSession({ installDir: repo })),
            config: { ...asks, appliesTo: () => true },
            wizardFlags: COMPARE,
          }),
          { credentials: login(), workflow: host },
        );
        const compared = vi.mocked(runDecisionsSource).mock.calls;
        expect(compared).toHaveLength(1);
        expect(compared[0][1].session.runProject).toBe('apps/api');
      } finally {
        fs.rmSync(repo, { recursive: true, force: true });
      }
    });
  });
});
