/**
 * Error tracking source maps upload program step list.
 *
 * Flow: a static intro → login → the shared project picker, when the repo
 * offers several projects → the hog install offer → agent run → outro → the
 * CI trust request, when the run asked for one. The run's prep classifies the
 * picked project after login, because that scan needs credentials. The hog
 * install offer comes before the run, since the upload runs hog.
 */

import type { FlowStep } from '@tui/flow';
import { RunPhase } from '@shared/run-state';
import { PROJECT_SELECTION_STEP } from '@tui/programs/shared/project-selection-step';
import {
  CI_TRUST_STEP,
  HOG_INSTALL_BEFORE_RUN_STEP,
} from '@tui/programs/shared/hog-install-step';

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
  HOG_INSTALL_BEFORE_RUN_STEP,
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
  CI_TRUST_STEP,
];
