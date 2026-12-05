/**
 * The files hog, the PostHog command line, reads in a project, written after
 * a successful run so the project is set up the way `hog setup` leaves it.
 */

import type { ProgramSession, RunnerContext } from '@programs/program-contract';
import {
  POSTHOG_JSON_FILE,
  writePostHogJson,
} from '@shared/hog-project/posthog-json';

/** A program's `afterSuccess`: records the run's PostHog host and project in `posthog.json`. */
export function writeHogProjectFiles(
  session: ProgramSession,
  runner: RunnerContext,
): Promise<void> {
  const credentials = session.credentials;
  if (!credentials) return Promise.resolve();

  const written = writePostHogJson(session.installDir, {
    host: credentials.host.appHost,
    projectId: credentials.projectId,
  });

  if (written.status === 'skipped') {
    runner.log.warn(
      `Did not update ${written.path}: ${written.reason}. Add "host" and "projectId" to it by hand.`,
    );
  } else if (written.status !== 'unchanged') {
    runner.log.info(
      `Saved project ${credentials.projectId} in ${POSTHOG_JSON_FILE}`,
    );
  }
  return Promise.resolve();
}
