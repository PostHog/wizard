import type { FlowStep } from '@tui/flow';
import { SelfDrivingScreenId } from './screen-ids.js';

export const SELF_DRIVING_FLOW: FlowStep[] = [
  {
    id: 'intro',
    label: 'Welcome',
    screenId: SelfDrivingScreenId.Intro,
    gate: (tui) => tui.setupConfirmed,
  },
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
