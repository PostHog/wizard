import type { FlowStep } from '@tui/flow';
import { HEALTH_CHECK_STEP } from '@tui/programs/shared/health-check-step';
import { SelfDrivingScreenId } from './screen-ids.js';

export const SELF_DRIVING_FLOW: FlowStep[] = [
  {
    id: 'intro',
    label: 'Welcome',
    screenId: SelfDrivingScreenId.Intro,
    gate: (tui) => tui.setupConfirmed,
  },
  HEALTH_CHECK_STEP,
  {
    id: 'auth',
    label: 'Authentication',
    screenId: 'auth',
    isComplete: ({ session }) => session.credentials !== null,
  },
  {
    id: 'setup',
    label: 'Self-driving',
    screenId: SelfDrivingScreenId.Setup,
    isComplete: ({ session }) => session.outroData !== null,
  },
  {
    id: 'outro',
    label: 'Done',
    screenId: 'outro',
    isComplete: (tui) => tui.outroDismissed,
  },
];
