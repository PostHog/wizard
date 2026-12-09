/**
 * `typescript` tagging in the core integration's run() callback.
 *
 * `run()` resolves before `runProgram()` authenticates, so this tags ahead of
 * `setGroups()`. Order doesn't matter: the tag bag is independent of group
 * state, so the value rides on every later capture either way.
 */

import { config as posthogIntegration } from '@programs/posthog-integration';
import { buildSession } from '@services/session';
import type { WizardSession } from '@services/session';
import { analytics } from '@utils/analytics';
import { isUsingTypeScript } from '@utils/setup-utils';
import { testRunnerContext } from '@programs/shared/__tests__/runner-context.no-jest';

vi.mock('@utils/analytics', () => ({
  analytics: {
    wizardCapture: vi.fn(),
    setTag: vi.fn(),
    capture: vi.fn(),
    // Empty map = flags unreadable = the shipped default (AIO + Logs on).
    getAllFlagsForWizard: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('@utils/setup-utils', () => ({
  isUsingTypeScript: vi.fn(),
  tryGetPackageJson: vi.fn().mockResolvedValue(null),
}));

const FRAMEWORK_CONFIG = {
  metadata: { name: 'Next.js', docsUrl: 'https://posthog.com/docs' },
  environment: { getEnvVars: () => ({ POSTHOG_KEY: 'phc_test' }) },
  ui: { getOutroChanges: () => [] },
  detection: {
    usesPackageJson: false,
    getVersion: () => '15.0.0',
    packageName: 'next',
    packageDisplayName: 'Next.js',
  },
  analytics: { getTags: () => ({}) },
  prompts: { projectTypeDetection: 'app router' },
};

function sessionWithFramework(): WizardSession {
  const s = buildSession({ installDir: '/tmp/app' });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  s.frameworkConfig = FRAMEWORK_CONFIG as any;
  return s;
}

async function resolveRun(session: WizardSession) {
  const { run } = posthogIntegration;
  if (typeof run !== 'function') throw new Error('expected a run function');
  return run(session, testRunnerContext(session));
}

describe('posthog-integration run() — typescript tag', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('tags typescript: true when a tsconfig is detected', async () => {
    (isUsingTypeScript as Mock).mockReturnValue(true);
    const session = sessionWithFramework();

    await resolveRun(session);

    expect(session.typescript).toBe(true);
    expect(analytics.setTag).toHaveBeenCalledWith('typescript', true);
  });

  it('tags typescript: false when none is detected', async () => {
    (isUsingTypeScript as Mock).mockReturnValue(false);
    const session = sessionWithFramework();

    await resolveRun(session);

    expect(session.typescript).toBe(false);
    expect(analytics.setTag).toHaveBeenCalledWith('typescript', false);
  });
});

describe('posthog-integration run() — version warning', () => {
  it("shows the framework's version warning and continues", async () => {
    (isUsingTypeScript as Mock).mockReturnValue(false);
    const session = sessionWithFramework();
    const getVersionWarning = vi.fn().mockReturnValue('Old Python allowed.');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (session.frameworkConfig as any).detection = {
      ...FRAMEWORK_CONFIG.detection,
      getVersionWarning,
    };
    const runner = testRunnerContext(session);
    const warn = vi.spyOn(runner.log, 'warn');
    const { run } = posthogIntegration;
    if (typeof run !== 'function') throw new Error('expected a run function');

    await expect(run(session, runner)).resolves.toBeDefined();

    expect(getVersionWarning).toHaveBeenCalledWith({ installDir: '/tmp/app' });
    expect(warn).toHaveBeenCalledWith('Old Python allowed.');
  });
});
