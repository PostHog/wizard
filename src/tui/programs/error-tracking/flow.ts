import type { FlowStep } from '@tui/flow';
import { AGENT_SKILL_STEPS } from '@tui/programs/shared/skill-flow';
import { HOG_INSTALL_STEP } from '@tui/programs/shared/hog-install-step';

/** The skill flow behind error tracking's own intro, then the hog install offer. The shared project picker follows login. */
export const ERROR_TRACKING_FLOW: FlowStep[] = [
  ...AGENT_SKILL_STEPS.map((step) =>
    step.id === 'intro' ? { ...step, screenId: 'error-tracking-intro' } : step,
  ),
  HOG_INSTALL_STEP,
];
