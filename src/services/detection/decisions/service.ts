/**
 * The Decisions judgment service. A run collects the question keys its programs
 * declare in `ProgramConfig.decisions`, asks them in one call over the repo
 * walk, and stores the answers. It runs for a program whose `rankWith` names
 * `decisions`, once the AI opt-in gate has cleared.
 */

import { gatewayAuth, isTrustedGatewayUrl } from '@agent';
import { WIZARD_DECISIONS_DETECTION_FLAG_KEY } from '@shared/constants';
import { type ErrorCode, ErrorCodes, WizardError } from '@shared/errors';
import { analytics } from '@utils/analytics';
import { logToFile } from '@utils/debug';
import type { ProgramSession } from '@programs/program-contract';
import { getRepoFiles } from '../../project-discovery/discover';
import { maySendDiscovery } from '../../project-discovery/tags';
import { askDecisions } from './ask';
import { renderDecisionState } from './input';
import type {
  DecisionAnswer,
  DecisionQuestionSpec,
  DecisionsResult,
  DecisionsTransport,
} from './types';
import { QUESTIONS, type QuestionKey } from './questions';

/** frameworkContext key holding the run's `DecisionsResult`. */
export const DECISIONS_KEY = 'decisions';

/** frameworkContext key: true once the runner clears the run to ask Decisions, after login and the AI opt-in gate, for a program that ranks with it. */
export const DECISIONS_USE_KEY = 'decisionsUse';

/** Whether the run may ask Decisions: false until the runner sets it, so nothing asks before login. */
export function getDecisionsUse(
  session: Pick<ProgramSession, 'frameworkContext'>,
): boolean {
  return session.frameworkContext[DECISIONS_USE_KEY] === true;
}

/** The `wizard-decisions-detection` kill switch: only an explicit `false` or `off` stops Decisions, so a failed flag read leaves it on. */
export function decisionsSwitchedOff(
  flags: Readonly<Record<string, string>>,
): boolean {
  const value = flags[WIZARD_DECISIONS_DETECTION_FLAG_KEY];
  return value === 'false' || value === 'off';
}

/**
 * The gateway a run's Decisions call goes through: the run's pre-issued
 * gateway key (`--ci` runs), else the token `gatewayAuth` mints for the
 * program, as the agents use, so the spend lands on `wizard:<program>`. Null
 * before the runner clears the run to ask, with no login, when a pre-issued
 * gateway is no trusted origin, or when the mint fails. Every Decisions
 * request takes its gateway from here, so a null stops the request.
 */
export async function decisionsTransport(
  session: ProgramSession,
  programId: string,
): Promise<DecisionsTransport | null> {
  return (await resolveTransport(session, programId)).transport;
}

/** The codes a refusal from the gateway mint carries. */
const MINT_REFUSALS: ReadonlySet<ErrorCode> = new Set([
  ErrorCodes.GatewayMintRefused,
  ErrorCodes.GatewayRunLimit,
]);

/** {@link decisionsTransport}, and the refusal's code when the mint refused the run's gateway token. */
export async function resolveTransport(
  session: ProgramSession,
  programId: string,
): Promise<{ transport: DecisionsTransport | null; mintRefused?: ErrorCode }> {
  if (!getDecisionsUse(session)) return { transport: null };
  const { credentials } = session;
  if (!credentials) return { transport: null };
  if (credentials.gateway?.token.trim()) {
    // The agent run checks this origin later. The repo summary must not reach an origin it would refuse.
    const { url } = credentials.gateway;
    // The same check the agent run applies to a pre-issued gateway.
    if (!/^https?:\/\//.test(url) || !isTrustedGatewayUrl(url, '')) {
      logToFile('[decisions] the pre-issued gateway is no trusted origin');
      return { transport: null };
    }
    return { transport: { gateway: credentials.gateway } };
  }
  try {
    const auth = await gatewayAuth(
      credentials.host,
      credentials.accessToken,
      programId,
    );
    return {
      transport: auth.token.trim()
        ? { gateway: { token: auth.token, url: auth.gatewayUrl } }
        : null,
    };
  } catch (error) {
    logToFile(`[decisions] no gateway token: ${String(error)}`);
    const code = error instanceof WizardError ? error.code : undefined;
    return {
      transport: null,
      ...(code && MINT_REFUSALS.has(code) && { mintRefused: code }),
    };
  }
}

export type RunDecisionsContext = {
  session: ProgramSession;
  setFrameworkContext: (key: string, value: unknown) => void;
  /** The program the call bills to. */
  programId: string;
  fetchImpl?: typeof fetch;
};

/**
 * Ask the declared questions once, before the first agent run. Never throws;
 * returns null when nothing was declared.
 */
export function runProgramDecisions(
  keys: readonly QuestionKey[],
  ctx: RunDecisionsContext,
): Promise<DecisionsResult | null> {
  return runDecisionSpecs(
    [...new Set(keys)].map((key) => QUESTIONS[key]),
    ctx,
  );
}

/** {@link runProgramDecisions} for question specs, so tests can ask questions outside the catalog. */
export async function runDecisionSpecs(
  questions: readonly DecisionQuestionSpec[],
  ctx: RunDecisionsContext,
): Promise<DecisionsResult | null> {
  // The run isn't cleared to ask: nothing is asked and nothing is stored.
  if (!getDecisionsUse(ctx.session)) return null;
  const sharing = maySendDiscovery(ctx.session);
  const specs = questions.filter((spec) => sharing || !spec.shared);
  if (specs.length === 0) return null;

  const transport = await decisionsTransport(ctx.session, ctx.programId);
  let result: DecisionsResult;
  if (!transport) {
    result = {
      answers: {},
      unanswered: specs.map((s) => s.name),
      model: '',
      durationMs: 0,
      inputTokens: 0,
      redactedLines: 0,
      error: 'no gateway token for this run',
    };
  } else {
    const input = renderDecisionState(
      getRepoFiles(ctx.session, ctx.setFrameworkContext),
    );
    result = await askDecisions(input, specs, {
      transport,
      fetchImpl: ctx.fetchImpl,
    });
  }
  ctx.setFrameworkContext(DECISIONS_KEY, result);

  const compared = specs.some((s) => s.name === QUESTIONS.framework.name)
    ? compareFramework(ctx.session, result.answers)
    : {};
  logToFile(
    `[decisions] answered=${Object.keys(result.answers).length}/${
      specs.length
    } ms=${result.durationMs} tokens=${result.inputTokens} redacted=${
      result.redactedLines
    }${result.error ? ` error=${result.error}` : ''} ${JSON.stringify({
      answers: summarizeAnswers(result.answers),
      compared,
    })}`,
  );
  if (sharing) {
    analytics.wizardCapture('decisions detection completed', {
      // Every run writes the answers as traits; dashboards split on this property.
      mode: 'traits',
      model: result.model,
      duration_ms: result.durationMs,
      input_tokens: result.inputTokens,
      answered: Object.keys(result.answers).length,
      unanswered: result.unanswered.length,
      failed: Boolean(result.error),
      answers: summarizeAnswers(result.answers),
      ...compared,
    });
  }
  return result;
}

/** The framework answer beside static detection's. Agree is null with no answer, so a skipped call never reads as a disagreement. */
function compareFramework(
  session: ProgramSession,
  answers: Readonly<Record<string, DecisionAnswer>>,
): Record<string, string | boolean | null> {
  const answer = answers[QUESTIONS.framework.name];
  const judged = answer?.kind === 'choice' ? answer.choice : null;
  const staticIntegration = session.integration ?? null;
  return {
    framework_static: staticIntegration,
    framework_decisions: judged,
    framework_agree:
      judged === null ? null : judged === (staticIntegration ?? 'none'),
  };
}

/** Each answer as one flat value: a predicate's probability, or a choice and its probability. */
export function summarizeAnswers(
  answers: Readonly<Record<string, DecisionAnswer>>,
): Record<string, string | number> {
  const round = (n: number) => Math.round(n * 100) / 100;
  return Object.fromEntries(
    Object.entries(answers).map(([name, answer]) => [
      name,
      answer.kind === 'predicate'
        ? round(answer.probability)
        : `${answer.choice}@${round(answer.probability)}`,
    ]),
  );
}

export function getDecisions(
  session: ProgramSession,
): DecisionsResult | undefined {
  return session.frameworkContext[DECISIONS_KEY] as DecisionsResult | undefined;
}

/** A predicate reads as yes at or above this probability. */
const LIKELY = 0.6;
/** A predicate reads as no at or below this probability. */
const UNLIKELY = 0.1;

/** What a predicate's probability says, as a trait reads it. */
export function readPredicate(probability: number): 'yes' | 'no' | 'unsure' {
  if (probability >= LIKELY) return 'yes';
  return probability <= UNLIKELY ? 'no' : 'unsure';
}
