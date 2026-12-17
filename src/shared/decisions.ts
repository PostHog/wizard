/**
 * Low-level `/v1/systemone` (`typesafe-system-one`) and OpenAI Decisions transport
 * shared by the Decisions service and warlock's decision classifier.
 */

import type {
  ClassifierContext,
  ClassifierModel,
  ClassifierResult,
} from '@earendil-works/pi-ai';
import { classify as classifyViaGateway } from '@earendil-works/pi-ai/api/typesafe-system-one';
import { classify as classifyViaOpenAi } from '@earendil-works/pi-ai/api/openai-decisions';
import type { GatewayCredential } from '@shared/api';

/** The gateway with a gateway key, or OpenAI directly with an API key (dev script only). */
export type DecisionsTransport =
  | { gateway: GatewayCredential }
  | { apiKey: string; baseUrl?: string };

export const DECISIONS_MODEL = 'gpt-6-luna';

const MODEL_BASE = {
  name: DECISIONS_MODEL,
  type: 'classifier' as const,
  input: ['text' as const],
  contextWindow: 262_144,
  // USD per million tokens; decision models bill input only.
  cost: { input: 0.1, output: 0, cacheRead: 0, cacheWrite: 0 },
};

function modelFor(transport: DecisionsTransport): ClassifierModel<string> {
  const trim = (url: string) => url.replace(/\/+$/, '');
  if ('gateway' in transport) {
    return {
      ...MODEL_BASE,
      id: `openai/${DECISIONS_MODEL}`,
      api: 'typesafe-system-one',
      provider: 'posthog-ai-gateway',
      baseUrl: `${trim(transport.gateway.url)}/v1`,
    };
  }
  return {
    ...MODEL_BASE,
    id: DECISIONS_MODEL,
    api: 'openai-decisions',
    provider: 'openai',
    baseUrl: trim(transport.baseUrl ?? 'https://api.openai.com/v1'),
  };
}

export type ClassifyOptions = {
  transport: DecisionsTransport;
  timeoutMs?: number;
  maxRetries?: number;
  maxRetryDelayMs?: number;
  fetch?: typeof fetch;
  onPayload?: (payload: unknown) => unknown;
  /** Extra request headers, such as the gateway's trace properties. */
  headers?: Record<string, string>;
};

/** One classifier call for questions already in pi-ai's shape. Never throws: failures arrive with `stopReason: 'error'`. */
export function classifyContext(
  context: ClassifierContext,
  options: ClassifyOptions,
): Promise<ClassifierResult> {
  const model = modelFor(options.transport);
  const apiKey =
    'gateway' in options.transport
      ? options.transport.gateway.token.trim()
      : options.transport.apiKey;
  const classify =
    model.api === 'typesafe-system-one'
      ? classifyViaGateway
      : classifyViaOpenAi;
  return classify(model, context, {
    apiKey,
    timeoutMs: options.timeoutMs,
    maxRetries: options.maxRetries,
    maxRetryDelayMs: options.maxRetryDelayMs,
    fetch: options.fetch,
    onPayload: options.onPayload,
    headers: options.headers,
  });
}
