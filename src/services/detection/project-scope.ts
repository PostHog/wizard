/** The agentic scan that ranks the projects a program is offered. */

import {
  detectProjectsWithAgent,
  type AgenticDetectionReport,
  type DetectEvent,
  type DetectProgress,
  type DetectTarget,
} from './agentic';
import { FRAMEWORK_REGISTRY } from '../frameworks/registry';
import type { ProgramSession } from '@programs/program-contract';

/** Integration framework targets for a project scan, agentic or Decisions (id → display name). */
export const INTEGRATION_TARGETS: DetectTarget[] = Object.entries(
  FRAMEWORK_REGISTRY,
).map(([id, config]) => ({ id, name: config.metadata.name }));

/** What every scan for a project to integrate asks about: the one home of its targets and purpose, which key the once-per-run answer. */
export const INTEGRATION_SCAN = {
  targets: INTEGRATION_TARGETS,
  purpose: 'set up a PostHog SDK integration',
};

/** Run the agentic detector for the wizard's integration frameworks. */
export async function detectIntegrationProjects(
  session: ProgramSession,
  options: {
    /** Program the scan bills to. Required so no caller can go unattributed. */
    programId: string;
    recommend?: boolean;
    onEvent?: DetectEvent;
    onProgress?: DetectProgress;
  },
): Promise<AgenticDetectionReport> {
  // Spread first so the targets and purpose this function owns always win.
  return detectProjectsWithAgent(session, {
    ...options,
    ...INTEGRATION_SCAN,
  });
}
