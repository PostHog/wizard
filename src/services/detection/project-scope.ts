/** What a scan for a project to integrate asks about. */

import type { DetectTarget } from './agentic';
import { FRAMEWORK_REGISTRY } from '../frameworks/registry';

/** Integration framework targets for a project scan, agentic or Decisions (id → display name). */
export const INTEGRATION_TARGETS: DetectTarget[] = Object.entries(
  FRAMEWORK_REGISTRY,
).map(([id, config]) => ({ id, name: config.metadata.name }));

/** What every scan for a project to integrate asks about: the one home of its targets and purpose, which key the once-per-run answer. */
export const INTEGRATION_SCAN = {
  targets: INTEGRATION_TARGETS,
  purpose: 'set up a PostHog SDK integration',
};
