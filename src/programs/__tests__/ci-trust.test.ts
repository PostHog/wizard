import { describe, expect, test, vi } from 'vitest';

import { requestCiTrustAfterSetup } from '@programs/shared/ci-trust';
import type { ProgramSession } from '@programs/program-contract';
import {
  CI_TRUST_CONTEXT_KEY,
  findCiTrustTarget,
  requestCiTrust,
} from '@shared/hog-project/ci-trust-policy';
import { HostResolution } from '@shared/host-resolution';
import { testRunnerContext } from '@programs/shared/__tests__/runner-context.no-jest';

vi.mock('@utils/analytics');
vi.mock(
  import('@shared/hog-project/ci-trust-policy'),
  async (importOriginal) => ({
    ...(await importOriginal()),
    findCiTrustTarget: vi.fn(),
    requestCiTrust: vi.fn(),
  }),
);

const TARGET = {
  root: '/repo',
  repository: 'example-org/example-app',
  branch: 'main',
};

function session(ci: boolean): ProgramSession {
  return {
    ci,
    installDir: '/repo/apps/ios',
    credentials: {
      accessToken: 'pha_example',
      projectApiKey: 'phc_example',
      host: HostResolution.fromApiHost('https://us.i.posthog.com'),
      projectId: 42,
    },
  } as unknown as ProgramSession;
}

describe('requestCiTrustAfterSetup', () => {
  test('asks for the project the run used and leaves the answer for the TUI, but never in a CI run', async () => {
    vi.mocked(findCiTrustTarget).mockReturnValue(TARGET);
    vi.mocked(requestCiTrust).mockResolvedValue({
      status: 'failed',
      repository: TARGET.repository,
      reason: 'PostHog answered 500',
      command:
        'hog ci setup --scope error_tracking:write --preset branch_push=main',
    });
    const runner = testRunnerContext();
    const setFrameworkContext = vi.spyOn(runner, 'setFrameworkContext');
    const warn = vi.spyOn(runner.log, 'warn');

    await requestCiTrustAfterSetup(session(true), runner);

    expect(requestCiTrust).not.toHaveBeenCalled();

    await requestCiTrustAfterSetup(session(false), runner);

    expect(requestCiTrust).toHaveBeenCalledWith(TARGET, {
      accessToken: 'pha_example',
      projectId: 42,
      host: 'https://us.posthog.com',
      apiHost: 'https://us.i.posthog.com',
    });
    expect(setFrameworkContext).toHaveBeenCalledWith(
      CI_TRUST_CONTEXT_KEY,
      expect.objectContaining({ status: 'failed' }),
    );
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(
        'hog ci setup --scope error_tracking:write --preset branch_push=main',
      ),
    );
  });
});
