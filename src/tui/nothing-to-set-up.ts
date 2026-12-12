/** A screen's own nothing-to-set-up ending: the run ends there, reported under that name and not as a cancel. */
import type { OutroData } from '@shared/outro';
import { analytics } from '@utils/analytics';
import type { WizardStore } from './store.js';

/** Record the ending and leave: the exit line echoes the outro, and the host reports the status. */
export function leaveWithNothingToSetUp(
  store: WizardStore,
  outro: OutroData,
): void {
  analytics.wizardCapture('nothing to set up', {
    program_id: store.router.activeProgram,
    ...outro.errorDetail,
  });
  store.setOutroData(outro);
  store.requestExit(0);
}
