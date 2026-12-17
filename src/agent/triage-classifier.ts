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
  'This repo has more to review than the wizard can safely handle in one run, so we stopped here. ' +
  'To finish setting up PostHog, use your own coding agent with the hog CLI. ' +
  'Run `hog setup` and follow its instructions.';

/** The gateway's 402 code once a run token's decision spend passes its cap. */
const DECISION_CAP_CODE = 'token_decision_cap_exceeded';

/** The `code` of a gateway error body, or undefined when the body isn't one. */
async function gatewayErrorCode(
  response: Response,
): Promise<string | undefined> {
  try {
    const body: unknown = await response.json();
    if (typeof body !== 'object' || body === null || !('code' in body)) {
      return undefined;
    }
    return typeof body.code === 'string' ? body.code : undefined;
  } catch {
    return undefined;
  }
}

/** True when the gateway refused the call because the token's decision cap is spent. */
async function isDecisionCapRefusal(response: Response): Promise<boolean> {
  return (
    response.status === 402 &&
    (await gatewayErrorCode(response.clone())) === DECISION_CAP_CODE
  );
}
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
  return (
    typeof provider === 'object' &&
    provider !== null &&
    typeof provider.exhausted === 'function' &&
    typeof provider.usage === 'function'
  );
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

const MAX_CONCURRENT_CLASSIFY = 2;

const EXHAUSTED_RESULT = {
  stopReason: 'error',
  errorMessage: 'decision budget spent',
  answers: {},
} as const;

function createSlotQueue(limit: number): {
  acquire(): Promise<void>;
  release(): void;
} {
  let active = 0;
  const waiters: Array<() => void> = [];
  return {
    acquire: () =>
      active < limit
        ? ((active += 1), Promise.resolve())
        : new Promise<void>((resolve) => waiters.push(resolve)),
    release: () => {
      const next = waiters.shift();
      if (next) next();
      else active = Math.max(0, active - 1);
    },
  };
}

/**
 * The decision classifier for a run. A resolver is re-read on every call, so a
 * run that re-mints mid-way asks with the current bearer. Bounds concurrent
 * gateway calls across the run so admission holds settle before more stack.
 */
export function createTriageClassifier(
  auth: TriageGatewayAuth | (() => Promise<TriageGatewayAuth>),
): DecisionTriage {
  const resolveAuth =
    typeof auth === 'function' ? auth : () => Promise.resolve(auth);
  let budget: TriageBudget = 'open';
  const isExhausted = (): boolean => budget === 'exhausted';
  const slots = createSlotQueue(MAX_CONCURRENT_CLASSIFY);
  const usage: DecisionTriageUsage = {
    questions: 0,
    requests: 0,
    inputTokens: 0,
  };

  return {
    async classify(context) {
      if (isExhausted()) {
        return { ...EXHAUSTED_RESULT };
      }
      await slots.acquire();
      try {
        if (isExhausted()) {
          return { ...EXHAUSTED_RESULT };
        }
        try {
          // Lazy, like the prompt provider's pi-ai import: this module is in every command's static graph.
          const { classifyContext } = await import('@shared/decisions');
          const current = await resolveAuth();
          usage.requests += 1;
          usage.questions += Object.keys(context.questions).length;
          let capRefused = false;
          const result = await classifyContext(context, {
            // Reads the cap refusal off the response itself, before pi-ai turns it into a message.
            fetch: async (input, init) => {
              const response = await fetch(input, init);
              if (await isDecisionCapRefusal(response)) capRefused = true;
              return response;
            },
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
            budget = nextBudget(budget, capRefused);
            logToFile(
              `[YARA] triage classifier call failed: ${failure} — every flagged match in it will be acted on`,
            );
          }
          return result;
        } catch (err) {
          const errorMessage = err instanceof Error ? err.message : String(err);
          logToFile(
            `[YARA] triage classifier call failed: ${errorMessage} — every flagged match in it will be acted on`,
          );
          return {
            stopReason: 'error',
            errorMessage,
            answers: {},
          };
        }
      } finally {
        slots.release();
      }
    },
    exhausted: isExhausted,
    usage: () => ({ ...usage }),
  };
}
