import type { FlowStep } from '@tui/flow';
import { AGENT_SKILL_STEPS } from '@tui/programs/shared/skill-flow';

/** The skill flow behind error tracking's own intro. The shared project picker follows login. */
export const ERROR_TRACKING_FLOW: FlowStep[] = AGENT_SKILL_STEPS.map((step) =>
  step.id === 'intro' ? { ...step, screenId: 'error-tracking-intro' } : step,
);
