import type { FlowStep } from '@tui/flow';
import { AGENT_SKILL_STEPS } from '@tui/programs/shared/skill-flow';
import {
  CI_TRUST_STEP,
  HOG_INSTALL_BEFORE_RUN_STEP,
} from '@tui/programs/shared/hog-install-step';

/**
 * The skill flow behind error tracking's own intro, with the hog install offer
 * before the run and the CI trust request after it. The shared project picker
 * follows login.
 */
export const ERROR_TRACKING_FLOW: FlowStep[] = [
  ...AGENT_SKILL_STEPS.flatMap((step) => {
    if (step.id === 'intro')
      return [{ ...step, screenId: 'error-tracking-intro' }];
    if (step.id === 'run') return [HOG_INSTALL_BEFORE_RUN_STEP, step];
    return [step];
  }),
  CI_TRUST_STEP,
];
