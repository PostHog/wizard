import type { FlowStep } from '@tui/flow';
import { PROJECT_SELECTION_STEP } from '@tui/programs/shared/project-selection-step';
import { RunPhase } from '@shared/run-state';
import { HEALTH_CHECK_STEP } from '@tui/programs/shared/health-check-step';

export const MIGRATION_FLOW: FlowStep[] = [
  {
    id: 'intro',
    label: 'Welcome',
    screenId: 'migration-intro',
    gate: (tui) => tui.setupConfirmed,
  },
  HEALTH_CHECK_STEP,
  {
    id: 'auth',
    label: 'Authentication',
    screenId: 'auth',
    isComplete: ({ session }) => session.credentials !== null,
  },
  PROJECT_SELECTION_STEP,
  {
    id: 'run',
    label: 'Migration',
    screenId: 'run',
    isComplete: ({ session }) =>
      session.runPhase === RunPhase.Completed ||
      session.runPhase === RunPhase.Error,
  },
  {
    id: 'outro',
    label: 'Done',
    screenId: 'outro',
    isComplete: (tui) => tui.outroDismissed,
  },
];
