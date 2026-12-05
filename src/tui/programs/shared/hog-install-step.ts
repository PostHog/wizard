/**
 * Shared hog steps: the offer to install hog, the PostHog command line, and
 * the request for PostHog to trust a repository's CI jobs. None shows in a CI
 * run, and the install screen completes at once when hog is installed already.
 */

import type { FlowStep } from '../../flow.js';
import { OutroKind } from '@shared/outro';
import { RunPhase } from '@shared/run-state';
import { CI_TRUST_CONTEXT_KEY } from '@shared/hog-project/ci-trust-policy';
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

/** After an error tracking run that asked PostHog to trust the repository's CI jobs: who approves it. */
export const CI_TRUST_STEP: FlowStep = {
  id: 'ci-trust',
  label: 'CI',
  screenId: ScreenId.CiTrust,
  show: ({ session }) =>
    !session.ci && session.frameworkContext[CI_TRUST_CONTEXT_KEY] !== undefined,
  isComplete: (tui) => tui.ciTrustDismissed,
};
