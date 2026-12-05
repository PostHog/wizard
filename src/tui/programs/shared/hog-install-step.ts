/**
 * Shared hog install step: after a successful setup, the offer to install
 * hog, the PostHog command line. It never shows in a CI run, and its screen
 * completes at once when hog is installed already.
 */

import type { FlowStep } from '../../flow.js';
import { OutroKind } from '@shared/outro';
import { RunPhase } from '@shared/run-state';
import { ScreenId } from '../../screen-ids.js';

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
