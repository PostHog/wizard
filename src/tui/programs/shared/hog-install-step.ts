/**
 * Shared hog install steps: the offer to install hog, the PostHog command
 * line. Neither shows in a CI run, and the screen completes at once when hog
 * is installed already.
 */

import type { FlowStep } from '../../flow.js';
import { OutroKind } from '@shared/outro';
import { RunPhase } from '@shared/run-state';
import { ScreenId } from '../../screen-ids.js';

/** After a successful setup. */
export const HOG_INSTALL_STEP: FlowStep = {
  id: 'hog-install',
  label: 'hog',
  screenId: ScreenId.HogInstall,
  show: ({ session }) =>
    !session.ci &&
    session.runPhase === RunPhase.Completed &&
    session.outroData?.kind === OutroKind.Success,
  isComplete: (tui) => tui.hogInstallDone,
};

/** Before an error tracking run, whose symbol upload runs hog: the run waits for the answer. */
export const HOG_INSTALL_BEFORE_RUN_STEP: FlowStep = {
  id: 'hog-install',
  label: 'hog',
  screenId: ScreenId.HogInstall,
  show: ({ session }) => !session.ci,
  isComplete: (tui) => tui.hogInstallDone,
};
