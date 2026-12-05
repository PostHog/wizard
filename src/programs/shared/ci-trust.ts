/**
 * After an error tracking run that wired a GitHub Actions upload through hog,
 * the PostHog command line: ask PostHog to trust the repository's jobs, so
 * they upload without a stored key once an organization admin approves.
 */

import type { ProgramSession, RunnerContext } from '@programs/program-contract';
import {
  CI_TRUST_CONTEXT_KEY,
  findCiTrustTarget,
  requestCiTrust,
} from '@shared/hog-project/ci-trust-policy';
import { normalizeHost } from '@shared/hog-project/posthog-json';
import { analytics } from '@utils/analytics';

/** A program's `afterSuccess` step: leaves the request for the TUI under `CI_TRUST_CONTEXT_KEY`. */
export async function requestCiTrustAfterSetup(
  session: ProgramSession,
  runner: RunnerContext,
): Promise<void> {
  const credentials = session.credentials;
  // Nobody would see the approval link in a CI run.
  if (session.ci || !credentials) return;

  const target = findCiTrustTarget(session.installDir);
  if (!target) return;

  runner.log.info(
    `Asking PostHog to trust GitHub Actions jobs in ${target.repository}`,
  );
  const request = await requestCiTrust(target, {
    accessToken: credentials.accessToken,
    projectId: credentials.projectId,
    host: normalizeHost(credentials.host.appHost),
    apiHost: credentials.host.apiHost,
  });

  runner.setFrameworkContext(CI_TRUST_CONTEXT_KEY, request);
  analytics.wizardCapture('ci trust policy requested', {
    status: request.status,
    can_approve: request.status === 'pending' ? request.canApprove : undefined,
  });
  if (request.status === 'failed') {
    runner.log.warn(
      `Could not ask PostHog to trust ${target.repository}: ${request.reason}. Run ${request.command} to ask yourself.`,
    );
  }
}
