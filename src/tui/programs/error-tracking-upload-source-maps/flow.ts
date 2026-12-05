/**
 * Error tracking source maps upload program step list.
 *
 * Flow: a static intro → login → the shared project picker, when the repo
 * offers several projects → agent run → outro. The run's prep classifies the
 * picked project after login, because that scan needs credentials. After a
 * successful run, the hog install offer.
 */

import type { FlowStep } from '@tui/flow';
import { RunPhase } from '@shared/run-state';
import { PROJECT_SELECTION_STEP } from '@tui/programs/shared/project-selection-step';
import { HOG_INSTALL_STEP } from '@tui/programs/shared/hog-install-step';

export const ERROR_TRACKING_UPLOAD_SOURCE_MAPS_FLOW: FlowStep[] = [
  {
    id: 'intro',
    label: 'Welcome',
    screenId: 'source-maps-intro',
    gate: (tui) => tui.setupConfirmed,
  },
  {
    id: 'auth',
    label: 'Authentication',
    screenId: 'auth',
    isComplete: ({ session }) => session.credentials !== null,
  },
  PROJECT_SELECTION_STEP,
  {
    id: 'run',
    label: 'Upload source maps',
    screenId: 'run',
    isComplete: ({ session }) =>
      session.runPhase === RunPhase.Completed ||
      session.runPhase === RunPhase.Error,
  },
  {
    id: 'outro',
    label: 'Done',
    screenId: 'source-maps-outro',
    isComplete: (tui) => tui.outroDismissed,
  },
  HOG_INSTALL_STEP,
];
