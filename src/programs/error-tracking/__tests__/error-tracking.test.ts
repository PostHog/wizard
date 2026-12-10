import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { ProgramRun } from '@programs/program-contract';
import { Integration } from '@shared/constants';
import { detectFramework } from '@services/detection/framework';
import { ErrorCodes } from '@shared/errors';
import { config as errorTracking } from '@programs/error-tracking';
import { AGENT_PROMPTS } from '@programs/error-tracking/agent-prompts';
import { warnWithoutHog } from '@programs/shared/hog-check';
import {
  testCiRunnerContext,
  testRunnerContext,
} from '@programs/shared/__tests__/runner-context.no-jest';
import type { WizardSession } from '@services/session';
import {
  HOG_OFFER_CONTEXT_KEY,
  HogOfferAnswer,
  hogMachine,
} from '@shared/hog-install';
import { HostResolution } from '@shared/host-resolution';
import { analytics } from '@utils/analytics';
import { ProgramAbort } from '@programs/program-contract';

vi.mock(import('@services/detection/framework'), async (importOriginal) => ({
  ...(await importOriginal()),
  detectFramework: vi.fn(),
}));
vi.mock('@programs/shared/hog-check', () => ({
  warnWithoutHog: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(analytics, 'wizardCapture').mockImplementation(() => undefined);
});

/** The run definition for a session whose framework detection found `integration`. */
const runFor = (integration?: Integration) =>
  (
    errorTracking.run as (
      session: WizardSession,
      runner: ReturnType<typeof testRunnerContext>,
    ) => Promise<ProgramRun>
  )({ integration } as unknown as WizardSession, testRunnerContext());

describe('error-tracking program', () => {
  test('pre-installs no skill — the flow resolves variants per framework', async () => {
    // There is no bare `error-tracking` menu entry; a seeded skillId would
    // send the linear path to a skill-not-found abort and mislead the intro.
    expect(errorTracking.skillId).toBeUndefined();
    expect((await runFor(Integration.nextjs)).skillId).toBeUndefined();
  });

  test('resolves no run in a project with no framework, or one it does not support', () => {
    expect(() => runFor()).toThrow(ProgramAbort);
    expect(() => runFor(Integration.kmp)).toThrow(ProgramAbort);
  });
});

describe('error-tracking project selection', () => {
  const app = { projectRole: 'app' } as const;

  test('applies to an app with a supported framework, with or without PostHog', () => {
    expect(
      errorTracking.appliesTo?.({
        ...app,
        framework: Integration.nextjs,
        posthogInstalled: 'yes',
      }),
    ).toBe(true);
    expect(
      errorTracking.appliesTo?.({
        ...app,
        framework: Integration.javascriptNode,
      }),
    ).toBe(true);
  });

  test('leaves out KMP and a project with no framework, each with its reason', () => {
    // KMP skill variants have no framework tag, so preflight would abort the run.
    const kmp = { ...app, framework: Integration.kmp };
    expect(errorTracking.appliesTo?.(kmp)).toBe(false);
    expect(errorTracking.exclusion?.(kmp)?.reason).toBe('unsupported-platform');
    expect(errorTracking.appliesTo?.({})).toBe(false);
    expect(errorTracking.exclusion?.({})?.reason).toBe('unsupported-framework');
    // A library gets the shared reason.
    expect(
      errorTracking.exclusion?.({ projectRole: 'library' }),
    ).toBeUndefined();
  });
});

describe('error-tracking ciPreRun', () => {
  test('stops when no framework is detected', async () => {
    vi.mocked(detectFramework).mockResolvedValue(undefined);
    const session = {
      installDir: '/tmp/error-tracking-ci',
      frameworkContext: {},
    } as unknown as WizardSession;

    const stopped = errorTracking.ciPreRun?.(session, testCiRunnerContext());

    await expect(stopped).rejects.toBeInstanceOf(ProgramAbort);
    // Nothing to set up, not a failure: the reason says why.
    await expect(stopped).rejects.toMatchObject({
      code: ErrorCodes.DetectNothingToSetUp,
      detail: { reason: 'unsupported-framework' },
    });
    expect(session.integration).toBeUndefined();
    expect(session.frameworkConfig).toBeUndefined();
    expect(session.skillId).toBeUndefined();
  });

  test('stops KMP before it sets the framework', async () => {
    vi.mocked(detectFramework).mockResolvedValue(Integration.kmp);
    const session = {
      installDir: '/tmp/error-tracking-ci',
      frameworkContext: {},
    } as unknown as WizardSession;

    const stopped = errorTracking.ciPreRun?.(session, testCiRunnerContext());

    await expect(stopped).rejects.toBeInstanceOf(ProgramAbort);
    await expect(stopped).rejects.toMatchObject({
      code: ErrorCodes.DetectNothingToSetUp,
      detail: { reason: 'unsupported-platform', detected: Integration.kmp },
    });
    expect(session.integration).toBeUndefined();
  });
});

describe('error-tracking hog check', () => {
  test('headless, ciPreRun detects the framework and checks nothing', async () => {
    vi.mocked(detectFramework).mockResolvedValue(Integration.swift);
    const session = {
      installDir: '/tmp/error-tracking-ci',
      frameworkContext: {},
    } as unknown as WizardSession;

    await errorTracking.ciPreRun?.(session, testCiRunnerContext());

    // A `--discovery-only` run stops after ciPreRun, so it must not warn about hog.
    expect(session.integration).toBe(Integration.swift);
    expect(warnWithoutHog).not.toHaveBeenCalled();
  });

  test('checks for hog in the run prep, after the pick', async () => {
    const log = { info: vi.fn(), warn: vi.fn() };

    await errorTracking.runSteps?.run?.onRunPrep?.(
      {
        integration: Integration.swift,
        installDir: '/app',
        frameworkContext: {},
      } as unknown as WizardSession,
      log,
    );

    expect(warnWithoutHog).toHaveBeenCalledWith(
      expect.objectContaining({ installDir: '/app' }),
      'error tracking hog missing',
      { integration: Integration.swift },
      log,
    );
  });

  test('skips the hog check for platforms without symbol upload', async () => {
    await errorTracking.runSteps?.run?.onRunPrep?.(
      {
        integration: Integration.nextjs,
        frameworkContext: {},
      } as unknown as WizardSession,
      testRunnerContext().log,
    );

    expect(warnWithoutHog).not.toHaveBeenCalled();
  });
});

describe('error-tracking CI trust request', () => {
  const session = (fields: Partial<WizardSession> = {}) =>
    ({
      ci: false,
      e2eAsk: false,
      installDir: '/app',
      frameworkContext: {},
      ...fields,
    } as unknown as WizardSession);

  test('leaves it out of a run with nobody to answer, or after the person turned hog down', () => {
    const excluded = (fields: Partial<WizardSession>) =>
      errorTracking.excludedTaskTypes?.({}, session(fields));

    expect(excluded({ ci: true })).toContain('trust-ci');
    expect(excluded({})).not.toContain('trust-ci');
    for (const answer of [HogOfferAnswer.Declined, HogOfferAnswer.Failed]) {
      expect(
        excluded({ frameworkContext: { [HOG_OFFER_CONTEXT_KEY]: answer } }),
      ).toContain('trust-ci');
    }
  });

  test("queues it for a framework whose upload runs hog, with the run's hog and login command", () => {
    vi.spyOn(hogMachine, 'check').mockReturnValue({ hog: null, plan: null });
    const credentials = {
      host: HostResolution.fromApiHost('https://eu.posthog.com'),
    };
    const seeds = (integration: Integration) =>
      errorTracking.seedTasks?.(
        session({ integration, credentials } as Partial<WizardSession>),
      );

    expect(seeds(Integration.swift)).toEqual([
      {
        type: 'trust-ci',
        inputs: {
          hog: expect.stringContaining(
            "hog, the PostHog command line, isn't installed",
          ),
          loginCommand: 'hog auth login --region eu -o json',
        },
      },
    ]);
    expect(seeds(Integration.nextjs)).toEqual([]);
  });

  test('may install hog through install_hog, which asks the person itself, never through its own shell', async () => {
    const prompts = (await errorTracking.agentPrompts?.()) ?? {};
    const trustCi = prompts['trust-ci'];

    expect(trustCi).toMatch(/^allowedTools: \[.*\binstall_hog\b.*\]$/m);
    expect(trustCi).toContain("so don't ask first");
    expect(trustCi).not.toContain('| sh');
    expect(trustCi).toContain(
      '`posthog.json` follows the rule about recording the project for hog',
    );
    expect(trustCi).toMatch(
      /When the file names a different `host` or `projectId` than this run's,\s+don't log in: go to the follow-up/,
    );
  });
});

describe('error-tracking task prompts about hog', () => {
  const INSTALL_PHRASE =
    'Set up PostHog with\\s+https://posthog\\.com/install\\.sh';

  test('give a machine without hog the install phrase, never a command to pipe into sh', () => {
    const prompts = [AGENT_PROMPTS.configure, AGENT_PROMPTS.report];

    for (const prompt of prompts) {
      expect(prompt).toMatch(new RegExp(INSTALL_PHRASE));
      expect(prompt).not.toContain('| sh');
    }
  });

  test("send uploads only to this run's project: configure writes a missing posthog.json first, and both hold uploads otherwise", () => {
    const { configure, verify } = AGENT_PROMPTS;

    expect(configure).toMatch(/allowedTools: \[[^\]]*wizard_ask/);
    expect(configure).toMatch(
      /When no `posthog.json` exists yet, write it with this run's host and\s+project ID/,
    );
    expect(configure).toMatch(/run no build that uploads/);
    expect(verify).toMatch(
      /When there is none, or it names a different `host` or\s+`projectId` than this run's/,
    );
    expect(verify).toMatch(/run no build that uploads/);
  });
});
