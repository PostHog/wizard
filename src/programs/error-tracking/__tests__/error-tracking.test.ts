import { beforeEach, describe, expect, test, vi } from 'vitest';

import type { ProgramRun } from '@programs/program-contract';
import { Integration } from '@shared/constants';
import { detectFramework } from '@services/detection/framework';
import { ErrorCodes } from '@shared/errors';
import { config as errorTracking } from '@programs/error-tracking';
import { preinstallPostHogCliOnce } from '@programs/shared/posthog-cli-preinstall';
import {
  testCiRunnerContext,
  testRunnerContext,
} from '@programs/shared/__tests__/runner-context.no-jest';
import type { WizardSession } from '@services/session';
import { analytics } from '@utils/analytics';
import { ProgramAbort } from '@programs/program-contract';

vi.mock(import('@services/detection/framework'), async (importOriginal) => ({
  ...(await importOriginal()),
  detectFramework: vi.fn(),
}));
vi.mock('@programs/shared/posthog-cli-preinstall', () => ({
  preinstallPostHogCliOnce: vi.fn(),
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

describe('error-tracking posthog-cli pre-install', () => {
  test('headless, ciPreRun detects the framework and installs nothing', async () => {
    vi.mocked(detectFramework).mockResolvedValue(Integration.swift);
    const session = {
      installDir: '/tmp/error-tracking-ci',
      frameworkContext: {},
    } as unknown as WizardSession;

    await errorTracking.ciPreRun?.(session, testCiRunnerContext());

    // A `--discovery-only` run stops after ciPreRun, so it must not install a global binary.
    expect(session.integration).toBe(Integration.swift);
    expect(preinstallPostHogCliOnce).not.toHaveBeenCalled();
  });

  test('pre-installs in the run prep, after the pick', async () => {
    const log = { info: vi.fn(), warn: vi.fn() };

    await errorTracking.runSteps?.run?.onRunPrep?.(
      {
        integration: Integration.swift,
        frameworkContext: {},
      } as unknown as WizardSession,
      log,
    );

    expect(preinstallPostHogCliOnce).toHaveBeenCalledWith(
      'error tracking posthog-cli preinstall failed',
      { integration: Integration.swift },
      log,
    );
  });

  test('skips the pre-install for platforms without symbol upload', async () => {
    await errorTracking.runSteps?.run?.onRunPrep?.(
      {
        integration: Integration.nextjs,
        frameworkContext: {},
      } as unknown as WizardSession,
      testRunnerContext().log,
    );

    expect(preinstallPostHogCliOnce).not.toHaveBeenCalled();
  });
});
