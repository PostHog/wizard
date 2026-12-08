// Local capabilities inform transport parameters; gateway policy independently admits models and efforts.
import {
  SONNET_5_MODEL,
  HAIKU_MODEL,
  GPT5_6_LUNA_MODEL,
  GPT5_6_SOL_MODEL,
  GPT5_6_TERRA_MODEL,
  GPT6_SOL_MODEL,
  GPT6_1_TERRA_MODEL,
  GPT6_2_SOL_MODEL,
  SONNET_5_5_MODEL,
  HAIKU_TRIAGE_MODEL,
  Harness,
} from '@shared/constants';

/** Reasoning effort, mapped by each harness to its provider transport. */
const THINKING_LEVELS = [
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];

/** Whether a value (e.g. remote prompt frontmatter) names a valid effort. */
export function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return (THINKING_LEVELS as readonly unknown[]).includes(value);
}

/** Whether Pi sends this effort unchanged: the wizard's gateway model declares no `xhigh`, so Pi lowers it to `high`. */
export function isSendableEffort(value: unknown): value is ThinkingLevel {
  return isThinkingLevel(value) && value !== 'xhigh';
}

/**
 * An effort *override* is always a positive level — `'off'` is a model trait
 * (`reasoning: false`), not something a flag may force onto a reasoning model.
 */
export type EffortLevel = Exclude<ThinkingLevel, 'off'>;

export interface ModelCapabilities {
  /** Model supports reasoning; safe to request reasoning effort. */
  reasoning: boolean;
  /** Effort to request when reasoning. Omit for the harness/provider default. */
  thinkingLevel?: ThinkingLevel;
}

/**
 * Explicit per-model traits. Anything absent falls back to `defaultCaps`.
 *
 * A reasoning model without a `thinkingLevel` leaves the effort to the harness,
 * which the gateway refuses with no tool calls, so every reasoning model here
 * names a level the gateway allowlist admits.
 */
export const MODEL_CAPABILITIES: Record<string, ModelCapabilities> = {
  [SONNET_5_MODEL]: { reasoning: true, thinkingLevel: 'high' },
  // Haiku runs with no effort parameter at all, which is `off`.
  [HAIKU_MODEL]: { reasoning: true, thinkingLevel: 'off' },
  // The openai 5.6 line; all reasoning models, so they must opt in past the
  // openai-completions default (reasoning off). Luna stays low for cheap,
  // short-context mechanical work; terra runs medium as the sonnet-tier parallel
  // — enough reasoning depth for the judgment tasks without high's latency blowup.
  [GPT5_6_LUNA_MODEL]: { reasoning: true, thinkingLevel: 'low' },
  [GPT5_6_TERRA_MODEL]: { reasoning: true, thinkingLevel: 'medium' },
  [GPT5_6_SOL_MODEL]: { reasoning: true, thinkingLevel: 'medium' },
  [GPT6_SOL_MODEL]: { reasoning: true, thinkingLevel: 'medium' },
  // The models the first override test compares. Sonnet 5.5 is the default, at high.
  [GPT6_1_TERRA_MODEL]: { reasoning: true, thinkingLevel: 'medium' },
  [GPT6_2_SOL_MODEL]: { reasoning: true, thinkingLevel: 'medium' },
  [SONNET_5_5_MODEL]: { reasoning: true, thinkingLevel: 'high' },
};

// Local model choices; gateway admission also requires allowed models, efforts, and prompt compatibility.
export const VALID_MODELS: ReadonlySet<string> = new Set(
  Object.keys(MODEL_CAPABILITIES),
);

/** OpenAI reasoning models from GPT 5 on, which Pi reaches through the Responses transport. */
const OPENAI_REASONING_FAMILY =
  /^openai\/gpt-(?:[5-9]|[1-9]\d)(?:\.\d+)?(?:-[a-z0-9]+)*$/;
/** Anthropic models, which Pi reaches through the Messages transport. */
const CLAUDE_FAMILY = /^claude-[a-z]+(?:-\d+)+$/;

/** Whether the value is a registered model: the only kind a prompt or binding may set. */
export function isRegisteredModel(model: unknown): model is string {
  return typeof model === 'string' && VALID_MODELS.has(model);
}

/** Whether the value names a model the wizard can dispatch on: a registered one, or one of a known family. The gateway still decides admission. */
export function isValidModel(model: unknown): model is string {
  return (
    typeof model === 'string' &&
    (VALID_MODELS.has(model) ||
      OPENAI_REASONING_FAMILY.test(model) ||
      CLAUDE_FAMILY.test(model))
  );
}

/** First allow-listed candidate, else throw so a bad id fails loud. */
export function requireKnownModel(
  ...candidates: (string | undefined)[]
): string {
  for (const c of candidates) if (isValidModel(c)) return c;
  throw new Error(
    `No valid model to dispatch on (tried ${JSON.stringify(candidates)}). ` +
      `Allowed: ${[...VALID_MODELS].join(', ')}.`,
  );
}

// Unregistered models: the OpenAI reasoning family and Anthropic models reason; other OpenAI models don't.
function defaultCaps(modelId: string): ModelCapabilities {
  if (OPENAI_REASONING_FAMILY.test(modelId)) {
    return { reasoning: true, thinkingLevel: 'medium' };
  }
  return { reasoning: !modelId.startsWith('openai/') };
}

// Triage requests must satisfy gateway safety policy and preserve Warlock’s classifier format.
export const TRIAGE_MODELS: Record<Harness, string> = {
  [Harness.anthropic]: HAIKU_TRIAGE_MODEL,
  [Harness.pi]: GPT5_6_LUNA_MODEL,
};

export function triageModelFor(harness: Harness): string {
  return TRIAGE_MODELS[harness];
}

/**
 * Capabilities for a gateway model id, table override then transport default.
 * `effortOverride` is a switchboard-resolved effort (e.g. from a pi effort
 * flag); it applies only when the model reasons at all — a non-reasoning model
 * rejects reasoning effort, so the override is dropped.
 */
export function modelCapabilities(
  modelId: string,
  effortOverride?: EffortLevel,
): ModelCapabilities {
  const caps = MODEL_CAPABILITIES[modelId] ?? defaultCaps(modelId);
  if (caps.reasoning && effortOverride) {
    return { ...caps, thinkingLevel: effortOverride };
  }
  return caps;
}
