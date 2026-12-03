/**
 * Flag config schemes — the shapes a PostHog flag set can take to route a
 * program to the pi harness, plus the shared vocabulary and the per-config
 * resolution. Experiment modules in this folder declare *which* flags they
 * use; this module owns *how* a config resolves to a route.
 */
import { z } from 'zod';
import { Harness, Sequence } from '@shared/constants';
import { logToFile } from '@utils/debug';
import type { EffortLevel } from '../models';

// ── Shared vocabulary ─────────────────────────────────────────────────────

/** Valid effort variants; anything else leaves the model's table default. */
export const EFFORT_FLAG_VARIANTS = [
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
] as const satisfies readonly EffortLevel[];

/** A resolved flag route: the harness and sequence it pins. Models come from `wizard-model-overrides`. */
export interface FlagRoute {
  harness?: Harness;
  sequence?: Sequence;
}

// ── Config schemes ────────────────────────────────────────────────────────

/** Boolean-flag scheme: the useFlag's zod-validated `{harness?, sequence?}` payload picks the route; anything invalid keeps the non-flagged binding default. */
export interface ConfigFlag {
  useFlag: string;
}

/**
 * A harness-axis experiment: ONE program and the flags that route it. The
 * scope is part of the declaration — the flags are inert for every other
 * program.
 */
export interface HarnessExperiment {
  program: string;
  flags: ConfigFlag;
}

/** `{harness?, sequence?}` payload shape; other keys, such as a legacy `model` or `effort`, are ignored. */
const payloadConfigFlagSchema = z.object({
  harness: z.nativeEnum(Harness).optional(),
  sequence: z.nativeEnum(Sequence).optional(),
});

/**
 * PostHog serves a variant's payload as a JSON string, e.g.
 * `'{"default":{"model":"openai/gpt-6.2-sol"}}'`; local CI overrides inject
 * the same payloads as already-parsed objects. Coerce both to the value;
 * anything unparseable is undefined.
 */
export function coerceJson(raw: unknown): unknown {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

// ── Resolution ────────────────────────────────────────────────────────────

/** Validate a payload (object or JSON string) into a route; undefined on any unexpected shape. */
function parseFlagPayload(raw: unknown): FlagRoute | undefined {
  const parsed = payloadConfigFlagSchema.safeParse(coerceJson(raw));
  if (!parsed.success) return undefined;
  return { harness: parsed.data.harness, sequence: parsed.data.sequence };
}

/**
 * Resolve one config against the flag snapshot, or undefined when it doesn't
 * validly route: use flag off, or a payload that fails validation — the
 * caller then keeps the non-flagged binding default.
 */
export function routeFromConfigFlag(
  cfg: ConfigFlag,
  flags: Record<string, string>,
  flagPayloads?: Record<string, unknown>,
): FlagRoute | undefined {
  if (flags[cfg.useFlag] !== 'true') return undefined;
  const route = parseFlagPayload(flagPayloads?.[cfg.useFlag]);
  if (!route) {
    logToFile(
      `[switchboard] ${cfg.useFlag} on but payload missing/invalid — keeping the non-flagged default`,
    );
  }
  return route;
}
