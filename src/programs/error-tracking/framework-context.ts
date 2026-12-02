/** What the error-tracking run needs to know about its project's framework. */

import { Integration } from '@shared/constants';
import { gatherFrameworkContext } from '@services/detection';
import { noteDetectedFramework } from '@services/detection';
import type { ProgramSession } from '@programs/program-contract';
import type { RunnerContext } from '@programs/program-contract';

/** KMP skill variants carry no `framework` tag, so orchestrator preflight aborts every KMP run. */
export const ERROR_TRACKING_UNSUPPORTED: ReadonlySet<Integration> = new Set([
  Integration.kmp,
]);

/** Gather framework context for `session.installDir`, keeping keys already set. */
export async function gatherErrorTrackingContext(
  session: ProgramSession,
  log: RunnerContext['log'],
): Promise<void> {
  const frameworkConfig = session.frameworkConfig;
  if (!frameworkConfig) return;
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
