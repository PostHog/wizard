/**
 * The files hog, the PostHog command line, reads in a project, written after
 * a successful run so the project is set up the way `hog setup` leaves it.
 */

import * as path from 'node:path';
import type { ProgramSession, RunnerContext } from '@programs/program-contract';
import {
  POSTHOG_JSON_FILE,
  normalizeHost,
  writePostHogJson,
} from '@shared/hog-project/posthog-json';
import {
  agentsMdSection,
  writeAgentsMdSection,
} from '@shared/hog-project/agents-md';

/**
 * A program's `afterSuccess`: records the run's PostHog host and project in
 * `posthog.json`, and the PostHog section in `AGENTS.md` beside it.
 */
export function writeHogProjectFiles(
  session: ProgramSession,
  runner: RunnerContext,
): Promise<void> {
  const credentials = session.credentials;
  if (!credentials) return Promise.resolve();

  const project = {
    host: normalizeHost(credentials.host.appHost),
    projectId: credentials.projectId,
  };
  const config = writePostHogJson(session.installDir, project);

  if (config.status === 'skipped') {
    runner.log.warn(
      `Did not update ${config.path}: ${config.reason}. Add "host" and "projectId" to it by hand.`,
    );
  } else if (config.status !== 'unchanged') {
    runner.log.info(
      `Saved project ${project.projectId} in ${POSTHOG_JSON_FILE}`,
    );
  }

  const folder = path.dirname(config.path);
  for (const written of writeAgentsMdSection(
    folder,
    agentsMdSection(project),
  )) {
    if (written.status === 'skipped') {
      runner.log.warn(
        `Did not add the PostHog section to ${written.path}: ${written.reason}.`,
      );
    } else if (written.status !== 'unchanged') {
      runner.log.info(
        `Added the PostHog section to ${path.basename(written.path)}`,
      );
    }
  }
  return Promise.resolve();
}
