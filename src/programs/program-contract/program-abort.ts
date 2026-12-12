import { ErrorCodes, type ErrorCode } from '@shared/errors';
import { OutroKind, type OutroData } from '@shared/outro';

/**
 * A decided stop, such as an unsupported platform. A program throws it rather
 * than exiting: `runProgram` settles it as an aborted outcome from detection
 * and a failed one from a run definition, and the CLI turns that into its exit.
 * `outroData` is the structured outro for hosts that render one; `message` is
 * the plain text for every other host. `detail` is the code's structured context.
 */
export class ProgramAbort extends Error {
  readonly code: ErrorCode;
  readonly outroData?: OutroData;
  readonly detail?: Record<string, unknown>;

  constructor(failure: {
    code: ErrorCode;
    message: string;
    outroData?: OutroData;
    detail?: Record<string, unknown>;
  }) {
    super(failure.message);
    this.name = 'ProgramAbort';
    this.code = failure.code;
    this.outroData = failure.outroData;
    this.detail = failure.detail;
  }
}

/** What a person reads when a run finds nothing to set up: the headline, then how to go on. */
export type NothingToSetUpHelp = Pick<
  OutroData,
  'message' | 'instruction' | 'body' | 'docsLabel' | 'docsUrl'
>;

/** A reason a run found nothing to set up, in kebab-case, as the run's row and the error line carry it. */
export const NOTHING_TO_SET_UP_REASON = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_REASON_LENGTH = 50;

/** The words for the reasons every program shares. */
const SHARED_HELP: Record<string, NothingToSetUpHelp> = {
  'no-projects': { message: 'Nothing to set up: this repo has no app' },
  'unsupported-framework': {
    message: 'Nothing to set up: no supported framework was found',
  },
  'has-posthog': { message: 'Nothing to set up: PostHog is already installed' },
  library: {
    message: 'Nothing to set up: only libraries or tooling were found, no app',
  },
  tooling: {
    message: 'Nothing to set up: only libraries or tooling were found, no app',
  },
};

/**
 * The stop of a run that found no project it can work in. It is an ending,
 * not a failure: hosts report it under its own status, and `detail.reason`
 * says why. `label` is the reason in a few words, for a reason with no words
 * of its own.
 */
export function nothingToSetUp(stop: {
  reason: string;
  label?: string;
  /** The framework that was found, for a platform the program does not support. */
  detected?: string;
  help?: NothingToSetUpHelp;
}): ProgramAbort {
  const reason =
    NOTHING_TO_SET_UP_REASON.test(stop.reason) &&
    stop.reason.length <= MAX_REASON_LENGTH
      ? stop.reason
      : 'not-applicable';
  const shared = SHARED_HELP[reason];
  const outroData: OutroData = {
    kind: OutroKind.NothingToSetUp,
    message: `Nothing to set up: ${stop.label ?? reason.replace(/-/g, ' ')}`,
    ...shared,
    ...stop.help,
  };
  const detail = {
    reason,
    ...(stop.detected !== undefined && { detected: stop.detected }),
  };
  return new ProgramAbort({
    code: ErrorCodes.DetectNothingToSetUp,
    // Hosts with no outro screen see only the message, so it carries the guidance too.
    message: [
      outroData.message,
      outroData.instruction,
      outroData.body,
      outroData.docsUrl &&
        `${outroData.docsLabel ?? 'Docs:'} ${outroData.docsUrl}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
    outroData: { ...outroData, errorDetail: detail },
    detail,
  });
}
