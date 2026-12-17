/**
 * Decision-model triage for warlock: answers the questions triageMatches() asks
 * through `/v1/systemone` on the run's gateway token, and owns the run's triage
 * flag routing and budget state.
 */

import type {
  LLMProvider,
  TriageClassifier,
  TriageClassifierResult,
} from '@posthog/warlock';
import {
  WIZARD_WARLOCK_DECISION_TRIAGE_FLAG_KEY,
  type Harness,
} from '@shared/constants';
import type { ErrorCode } from '@shared/errors';
import { logToFile } from '@utils/debug';
import { AGENT_ERROR_CODE } from './error-map';
import { buildWizardPropertiesBlob } from './gateway-session';
import { AgentErrorType } from './signals';
import {
  createTriageLLMProvider,
  type TriageGatewayAuth,
} from './triage-provider';

export const TRIAGE_CAP_MESSAGE =
  'This repo has more to review than the wizard can safely handle in one run, so we stopped here. ' +
  'To finish setting up PostHog, use your own coding agent with the hog CLI. ' +
  'Run `hog setup` and follow its instructions.';

export type DecisionTriageUsage = {
  questions: number;
  requests: number;
  inputTokens: number;
};

export type DecisionTriage = TriageClassifier & {
  exhausted(): boolean;
  usage(): DecisionTriageUsage;
};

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

export function triageBudgetSpent(
  provider: TriageProvider | undefined,
): boolean {
  return isDecisionTriage(provider) && provider.exhausted();
}

export const DECISION_BUDGET_SPENT_REASON = 'decision budget spent';

export function triageCapFailure(
  provider: TriageProvider | undefined,
): { code: ErrorCode; message: string } | undefined {
  return triageBudgetSpent(provider)
    ? {
        code: AGENT_ERROR_CODE[AgentErrorType.DECISION_CAP],
        message: TRIAGE_CAP_MESSAGE,
      }
    : undefined;
}

/** The run's scan-triage provider: the decision classifier only when its flag is exactly 'true'. */
export function triageProviderFor(
  wizardFlags: Record<string, string>,
  auth: () => Promise<TriageGatewayAuth>,
  harness: Harness,
): TriageProvider {
  return wizardFlags[WIZARD_WARLOCK_DECISION_TRIAGE_FLAG_KEY] === 'true'
    ? createTriageClassifier(auth)
    : createTriageLLMProvider(auth, harness);
}

const DECISION_CAP_CODE = 'token_decision_cap_exceeded';
const TRIAGE_CLASSIFY_TIMEOUT_MS = 8_000;
const TRIAGE_CLASSIFY_MAX_RETRY_DELAY_MS = 2_000;
const MAX_CONCURRENT_CLASSIFY = 2;

const EXHAUSTED_RESULT: TriageClassifierResult = {
  stopReason: 'error',
  errorMessage: DECISION_BUDGET_SPENT_REASON,
  answers: {},
};

/** Decision-model triage for a run: re-reads auth per call and caps concurrent gateway requests so admission holds settle. */
export function createTriageClassifier(
  auth: TriageGatewayAuth | (() => Promise<TriageGatewayAuth>),
): DecisionTriage {
  const resolveAuth =
    typeof auth === 'function' ? auth : () => Promise.resolve(auth);
  let exhausted = false;
  const slots = createSlotQueue(MAX_CONCURRENT_CLASSIFY);
  const usage: DecisionTriageUsage = {
    questions: 0,
    requests: 0,
    inputTokens: 0,
  };
  const logFailure = (reason: string): void =>
    logToFile(
      `[YARA] triage classifier call failed: ${reason} — every flagged match in it will be acted on`,
    );

  return {
    async classify(context) {
      if (exhausted) return EXHAUSTED_RESULT;
      await slots.acquire();
      try {
        if (exhausted) return EXHAUSTED_RESULT;
        // Lazy: this module sits in every command's static graph.
        const { classifyContext } = await import('@shared/decisions');
        const current = await resolveAuth();
        usage.requests += 1;
        usage.questions += Object.keys(context.questions).length;
        let capRefused = false;
        const result = await classifyContext(context, {
          fetch: async (input, init) => {
            const response = await fetch(input, init);
            if (await isDecisionCapRefusal(response)) capRefused = true;
            return response;
          },
          transport: {
            gateway: { url: current.baseURL, token: current.authToken },
          },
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
          logFailure(result.errorMessage ?? result.stopReason);
          if (capRefused) {
            exhausted = true;
            return EXHAUSTED_RESULT;
          }
        }
        return result;
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        logFailure(errorMessage);
        return { stopReason: 'error', errorMessage, answers: {} };
      } finally {
        slots.release();
      }
    },
    exhausted: () => exhausted,
    usage: () => ({ ...usage }),
  };
}

async function isDecisionCapRefusal(response: Response): Promise<boolean> {
  if (response.status !== 402) return false;
  try {
    const body: unknown = await response.clone().json();
    return (
      typeof body === 'object' &&
      body !== null &&
      'code' in body &&
      body.code === DECISION_CAP_CODE
    );
  } catch {
    return false;
  }
}

function createSlotQueue(limit: number): {
  acquire(): Promise<void>;
  release(): void;
} {
  let active = 0;
  const waiters: Array<() => void> = [];
  return {
    acquire: () =>
      active < limit
        ? (active++, Promise.resolve())
        : new Promise<void>((resolve) => {
            waiters.push(resolve);
          }),
    release: () => {
      const next = waiters.shift();
      if (next) next();
      else active = Math.max(0, active - 1);
    },
  };
}
