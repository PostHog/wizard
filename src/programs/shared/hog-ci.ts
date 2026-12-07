/**
 * What a CI trust step needs from the run: whether and how the agent can run
 * hog, the PostHog command line, and the command that logs it in. The
 * error-tracking `trust-ci` task takes these as its inputs, and the source
 * maps prompt writes them above the same steps (`hog-ci-steps.md`).
 */

import type { ProgramSession } from '@programs/program-contract';
import {
  foundHog,
  HOG_OFFER_CONTEXT_KEY,
  HogOfferAnswer,
  hogInstallRefused,
} from '@shared/hog-install';

export type HogCiInputs = {
  /** Whether hog is installed and how to run it. */
  hog: string;
  /** The `hog auth login` command for this run's PostHog app. */
  loginCommand: string;
};

/** Null when the person turned the hog install down before the run, or it failed: the step is then a follow-up for the report. */
export function hogCiInputs(
  session: Pick<ProgramSession, 'installDir' | 'frameworkContext'>,
  appHost: string,
): HogCiInputs | null {
  if (hogInstallRefused(session)) return null;
  return { hog: hogFact(session), loginCommand: hogLoginCommand(appHost) };
}

function hogFact(
  session: Pick<ProgramSession, 'installDir' | 'frameworkContext'>,
): string {
  const found = foundHog(session);
  if (found?.shellCommand) {
    return `hog, the PostHog command line, is installed. Run it as \`${found.shellCommand}\`.`;
  }
  if (
    found ||
    session.frameworkContext[HOG_OFFER_CONTEXT_KEY] === HogOfferAnswer.Installed
  ) {
    return 'hog, the PostHog command line, is installed, but not where this shell finds it. Call install_hog to put it on the PATH without installing it again.';
  }
  return "hog, the PostHog command line, isn't installed, and the person hasn't been offered it in this run.";
}

/** The login command for the PostHog app at `appHost`: a cloud region, or the host itself. */
function hogLoginCommand(appHost: string): string {
  const host = appHost.replace(/\/$/, '');
  const { hostname } = new URL(host);
  if (hostname === 'us.posthog.com')
    return 'hog auth login --region us -o json';
  if (hostname === 'eu.posthog.com')
    return 'hog auth login --region eu -o json';
  return `hog auth login --host ${host} -o json`;
}
