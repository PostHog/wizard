import { POSTHOG_INSTALL_DOCS_URL } from '@shared/constants';
import { OutroKind, type OutroData } from '@shared/outro';
import {
  nothingToSetUp,
  type NothingToSetUpHelp,
} from '@programs/program-contract';

export type NoFrameworkGuidance = Pick<
  NothingToSetUpHelp,
  'message' | 'docsLabel' | 'docsUrl'
>;

/** What a person reads when no supported framework was found: where to run the wizard, and the manual setup link. */
export function noFrameworkHelp(
  overrides: NoFrameworkGuidance = {},
): NothingToSetUpHelp {
  return {
    message: 'Nothing to set up: no supported framework was found',
    instruction: 'Run the wizard from an app root directory.',
    body: "That's the folder containing package.json or an equivalent project file.",
    docsLabel: 'Supported frameworks and manual setup:',
    docsUrl: POSTHOG_INSTALL_DOCS_URL,
    ...overrides,
  };
}

/** The outro of a run that ends with no supported framework, for a screen that ends the run itself. */
export function noFrameworkOutro(
  overrides: NoFrameworkGuidance = {},
): OutroData {
  const stop = nothingToSetUp({
    reason: 'unsupported-framework',
    help: noFrameworkHelp(overrides),
  });
  return stop.outroData ?? { kind: OutroKind.NothingToSetUp };
}

/** Stop a run in a project with no supported framework: nothing to set up, not a failure. */
export function abortNoFrameworkDetected(
  overrides: NoFrameworkGuidance = {},
): never {
  throw nothingToSetUp({
    reason: 'unsupported-framework',
    help: noFrameworkHelp(overrides),
  });
}
