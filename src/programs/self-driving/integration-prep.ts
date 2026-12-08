/** Prep for self-driving's composed integration run, in the project the project selection picked. */

import { detectFramework } from '@services/detection';
import { gatherFrameworkContext } from '@services/detection';
import { noteDetectedFramework } from '@services/detection';
import { FRAMEWORK_REGISTRY } from '@services/frameworks';
import type { ProgramSession } from '@programs/program-contract';
import type { RunnerContext } from '@programs/program-contract';

/**
 * Detect the picked project's framework and gather its context, as
 * posthog-integration's `ciPreRun` does. Used as the integrate-run step's
 * `onRunPrep`: `session` is the step's own copy, so nothing here reaches the
 * self-driving run. A project with no framework leaves the session as it
 * is, and the integration's run stops on that.
 */
export async function prepSelfDrivingIntegration(
  session: ProgramSession,
  log: RunnerContext['log'],
): Promise<void> {
  const integration =
    session.integration ?? (await detectFramework(session.installDir));
  if (!integration) return;
  const frameworkConfig = FRAMEWORK_REGISTRY[integration];
  session.integration = integration;
  session.frameworkConfig = frameworkConfig;

  const context = await gatherFrameworkContext(frameworkConfig, {
    installDir: session.installDir,
    debug: session.debug,
    ci: session.ci,
    benchmark: session.benchmark,
    yaraReport: session.yaraReport,
  });
  for (const [key, value] of Object.entries(context)) {
    if (!(key in session.frameworkContext)) {
      session.frameworkContext[key] = value;
    }
  }
  noteDetectedFramework(session, frameworkConfig, context, log);
}
