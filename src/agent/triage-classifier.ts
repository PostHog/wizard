/**
 * Decision-model triage for warlock: answers the questions triageMatches() asks
 * through `/v1/systemone` on the run's gateway token, the same call and token
 * Decisions detection uses. It owns the run's triage budget.
 */

import type { LLMProvider, TriageClassifier } from '@posthog/warlock';
import { logToFile } from '@utils/debug';
import type { TriageGatewayAuth } from './triage-provider';
import { buildWizardPropertiesBlob } from './gateway-session';

/** The outro when the run's decision budget ran out, so nothing more can be triaged. */
export const TRIAGE_CAP_MESSAGE =
  "We've triaged several times more potentially dangerous content, like copy or skills in this repo, than a normal run. " +
  "We're stopping because the wizard might do something dangerous here. " +
  'Proceed with caution in this repo with your own agent.';

/** The gateway's 402 code once a run token's decision spend passes its cap. */
const DECISION_CAP_CODE = 'token_decision_cap_exceeded';
/** Per-attempt timeout; a transient failure is retried once, as Decisions detection does. */
const TRIAGE_CLASSIFY_TIMEOUT_MS = 8_000;
const TRIAGE_CLASSIFY_MAX_RETRY_DELAY_MS = 2_000;

/** What the run's triage sent to the decision model. */
export type DecisionTriageUsage = {
  questions: number;
  requests: number;
  inputTokens: number;
};

/** A warlock classifier that also reports the run's triage budget and usage. */
export type DecisionTriage = TriageClassifier & {
  /** True once the gateway refused a call for the decision cap. It never goes back. */
  exhausted(): boolean;
  usage(): DecisionTriageUsage;
};

/** What a run triages scan matches with: the prompt provider, or the decision classifier. */
export type TriageProvider = LLMProvider | DecisionTriage;

export function isDecisionTriage(
  provider: TriageProvider | undefined,
): provider is DecisionTriage {
  return provider !== undefined && typeof provider !== 'function';
}

/** True once the run's decision budget is spent, so nothing more can be triaged. */
export function triageBudgetSpent(
  provider: TriageProvider | undefined,
): boolean {
  return isDecisionTriage(provider) && provider.exhausted();
}

type TriageBudget = 'open' | 'exhausted';

/** The budget's one move: a cap refusal exhausts it, and exhausted is final. */
function nextBudget(budget: TriageBudget, capRefused: boolean): TriageBudget {
  return budget === 'exhausted' || capRefused ? 'exhausted' : 'open';
}

/**
 * The decision classifier for a run. A resolver is re-read on every call, so a
 * run that re-mints mid-way asks with the current bearer. A failed call comes
 * back as an error result, which warlock turns into true_positive.
 */
export function createTriageClassifier(
  auth: TriageGatewayAuth | (() => Promise<TriageGatewayAuth>),
): DecisionTriage {
  const resolveAuth =
    typeof auth === 'function' ? auth : () => Promise.resolve(auth);
  let budget: TriageBudget = 'open';
  const usage: DecisionTriageUsage = {
    questions: 0,
    requests: 0,
    inputTokens: 0,
  };

  return {
    async classify(context) {
      if (budget === 'exhausted') {
        return {
          stopReason: 'error',
          errorMessage: DECISION_CAP_CODE,
          answers: {},
        };
      }
      // Lazy, like the prompt provider's pi-ai import: this module is in every command's static graph.
      const { classifyContext } = await import('@shared/decisions');
      const current = await resolveAuth();
      usage.requests += 1;
      usage.questions += Object.keys(context.questions).length;
      const result = await classifyContext(context, {
        transport: {
          gateway: { url: current.baseURL, token: current.authToken },
        },
        // The same trace properties as prompt triage, so scan spend stays separable from Decisions detection.
        headers: {
          'X-PostHog-Properties': buildWizardPropertiesBlob(
            current.wizardMetadata ?? {},
            current.wizardFlags ?? {},
            current.teamId,
          ),
        },
        timeoutMs: TRIAGE_CLASSIFY_TIMEOUT_MS,
        maxRetries: 1,
        maxRetryDelayMs: TRIAGE_CLASSIFY_MAX_RETRY_DELAY_MS,
      });
      usage.inputTokens += result.usage?.input ?? 0;
      if (result.stopReason !== 'stop') {
        const failure = result.errorMessage ?? result.stopReason;
        budget = nextBudget(budget, failure.includes(DECISION_CAP_CODE));
        logToFile(
          `[YARA] triage classifier call failed: ${failure} — every flagged match in it will be acted on`,
        );
      }
      return result;
    },
    exhausted: () => budget === 'exhausted',
    usage: () => ({ ...usage }),
  };
}
