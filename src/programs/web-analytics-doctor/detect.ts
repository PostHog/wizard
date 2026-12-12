import { existsSync, statSync } from 'fs';
import type { ProgramSession } from '@programs/program-contract';
import type { AbortCase } from '@agent/types';
import { ErrorCodes } from '@shared/errors';
import { findPackageJsons } from '@services/detection';
import { getTraits } from '@services/project-discovery';
import { hasPostHog } from '../shared/project-exclusions';
import { wizardCommand } from '@shared/launcher';

export type WebAnalyticsDetectError =
  | {
      kind: 'bad-directory';
      path: string;
      reason: 'missing' | 'not-dir' | 'unreadable';
    }
  | { kind: 'no-posthog'; scannedCount: number };

export const WEB_ANALYTICS_ABORT_CASES: AbortCase[] = [
  {
    match: /^no web analytics events$/i,
    message: 'No web analytics events',
    body:
      'The doctor found no $pageview events in the last 30 days, so there is ' +
      'nothing to audit yet. Make sure PostHog is initialized and capturing ' +
      'pageviews, then run the doctor again.',
    docsUrl: 'https://posthog.com/docs/web-analytics/getting-started',
  },
  {
    match: /^insufficient permissions$/i,
    errorCode: ErrorCodes.AuthMissingScope,
    message: 'Insufficient permissions',
    body:
      'The doctor could not query your project — the authenticated token is ' +
      'missing query access. Re-run the wizard to sign in again, or use a key ' +
      'with read access to your events.',
    docsUrl: 'https://posthog.com/docs/web-analytics',
  },
  {
    match: /^posthog sdk not installed$/i,
    errorCode: ErrorCodes.DetectNoPosthogSdk,
    message: 'PostHog SDK not installed',
    body:
      'The doctor could not find a PostHog SDK in this project. Install and ' +
      `configure PostHog first (run \`${wizardCommand()}\`), then run the ` +
      'doctor to check your web analytics setup.',
    docsUrl: 'https://posthog.com/docs/libraries/js',
  },
];

export function detectWebAnalyticsPrerequisites(
  session: ProgramSession,
  setFrameworkContext: (key: string, value: unknown) => void,
): void {
  const fail = (error: WebAnalyticsDetectError) =>
    setFrameworkContext('detectError', error);

  const installDir = session.installDir;

  if (!existsSync(installDir)) {
    fail({ kind: 'bad-directory', path: installDir, reason: 'missing' });
    return;
  }
  try {
    if (!statSync(installDir).isDirectory()) {
      fail({ kind: 'bad-directory', path: installDir, reason: 'not-dir' });
      return;
    }
  } catch {
    fail({ kind: 'bad-directory', path: installDir, reason: 'unreadable' });
    return;
  }

  const matches = findPackageJsons(installDir);
  const sdks = [...new Set(matches.flatMap((m) => m.posthogSdks))];
  // The project selection's own fact, so a project it offers is never refused here.
  if (sdks.length === 0 && hasPostHog(getTraits(session, session.runProject))) {
    sdks.push('posthog');
  }

  if (sdks.length === 0) {
    fail({ kind: 'no-posthog', scannedCount: matches.length });
    return;
  }

  setFrameworkContext('detectedPosthogSdks', sdks);
}
