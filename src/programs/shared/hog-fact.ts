import type { ProgramSession } from '@programs/program-contract';
import {
  HOG_OFFER_CONTEXT_KEY,
  HogOfferAnswer,
  hogShellCommand,
} from '@shared/hog-project/hog-install';

/**
 * Whether the agent can run hog, the PostHog command line, and how. The
 * person's answer to the install offer before the run keeps the agent from
 * offering it a second time.
 */
export function hogFact(
  session: Pick<ProgramSession, 'installDir' | 'frameworkContext'>,
): string {
  const command = hogShellCommand(session.installDir);
  if (command) {
    return `hog, the PostHog command line, is installed. Run it as \`${command}\`.`;
  }

  switch (session.frameworkContext[HOG_OFFER_CONTEXT_KEY]) {
    case HogOfferAnswer.Declined:
      return "hog, the PostHog command line, isn't installed, and the person declined installing it before this run. Don't offer it again.";
    case HogOfferAnswer.Failed:
      return "hog, the PostHog command line, isn't installed: installing it before this run failed. Don't try again.";
    case HogOfferAnswer.Installed:
      return 'hog, the PostHog command line, was installed before this run, but not where this shell finds it. Call install_hog to put it on the PATH without installing it again.';
    default:
      return "hog, the PostHog command line, isn't installed, and the person hasn't been offered it in this run.";
  }
}
