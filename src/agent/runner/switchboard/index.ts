// Resolves routing; model additions also require mint allowlists and gateway prompt/transport support.

import { Harness, Sequence } from '@shared/constants';
import type { ModelOverrides } from './flags';
import { resolveHarness } from './harness';
import type { ValueSource } from './model-resolution';
import { triageModelFor, type EffortLevel } from './models';
import { resolveSequence } from './sequence';

// ── Shared machinery ────────────────────────────────────────────────────

/** Which precedence rung decided each axis. Stamped by middlewares as they assert. */
export interface SwitchboardTrace {
  harness?: 'pi-only' | 'cli' | 'binding';
  model?: ValueSource;
  effort?: ValueSource;
  sequence?: 'cli' | 'composed' | 'runtask-clamp' | 'binding';
}

/** Everything a resolver middleware may branch on. Built once per run. */
export interface SwitchboardCtx {
  program: string;
  /** The program's own binding: the base every override and flag lands on. */
  binding: ProgramBinding;
  /** Composed sub-run (a dependency inside a parent program). Structurally linear — no override can orchestrate it. */
  composed?: boolean;
  flags: Record<string, string>;
  /** Flag payloads from the same snapshot (payload-carrying flags, e.g. self-driving pi). */
  flagPayloads?: Record<string, unknown>;
  /**
   * Run every role on pi, over any override or binding. Set for a run with no
   * Claude Code (`withoutClaudeCode()`), such as one from the hog archive,
   * which leaves out the Claude Agent SDK that the Anthropic harness needs.
   */
  piOnly?: boolean;
  /** CLI override (`--harness`). Wins over `flags`. */
  cliHarness?: Harness;
  /** CLI override (`--sequence`). Wins over `flags`. */
  cliSequence?: Sequence;
  /** CLI override (`--model`, gateway id). Wins over every other model source. */
  cliModel?: string;
  /** `wizard-model-overrides`, parsed once per run from `flags`. */
  modelOverrides?: ModelOverrides;
  /** Filled during resolution; read by the caller for telemetry. */
  trace?: SwitchboardTrace;
}

/** A resolver middleware: defer via `next()`, or assert by returning a value. */
export type Middleware<D> = (ctx: SwitchboardCtx, next: () => D) => D;

/**
 * Run a middleware chain over `ctx`. Each middleware receives `next` (which
 * runs the rest of the chain) and can either:
 *   - defer: call `next()` and optionally modify its result (overlay pattern)
 *   - short-circuit: return a value without calling `next()` (skip the rest)
 *
 * **Earlier in the array = higher precedence.** Index 0 runs first and can
 * short-circuit the rest; index 1 only runs if index 0 deferred. So
 * `[cliSequenceMw, flagRouteSequenceMw]` means CLI takes precedence over the
 * flag, not the other way around.
 *
 * `fallback` runs at the end — reached only when every middleware deferred.
 * Typically the map read for the base value.
 */
export function runChain<D>(
  chain: Middleware<D>[],
  ctx: SwitchboardCtx,
  fallback: () => D,
): D {
  function step(index: number): D {
    if (index >= chain.length) return fallback();
    const middleware = chain[index];
    const next = () => step(index + 1);
    return middleware(ctx, next);
  }
  return step(0);
}

// ── Data model ──────────────────────────────────────────────────────────

/** Harness + model for one leaf of agent work. */
export interface HarnessPick {
  harness: Harness;
  /** Gateway model id (string). */
  model: string;
  /** Reasoning-effort override. Absent → the model's table default. */
  thinkingLevel?: EffortLevel;
}

export interface ProgramBinding {
  sequence: Sequence;
  harness: Harness;
  /** A deliberate model for this program. Absent → `DEFAULT_RUN_MODEL`, unless a flag entry or a task's prompt sets one. */
  model?: string;
  /** A deliberate effort for this program. Absent → `DEFAULT_RUN_EFFORT`, unless a flag entry or a task's prompt sets one. */
  thinkingLevel?: EffortLevel;
  /**
   * Per-role overrides applied only in orchestrator mode — keys are
   * agent-prompt `type` values published by context-mill (`'seed'`,
   * `'install'`, `'capture'`, etc.). Linear runs use role `'default'` and
   * skip this map.
   */
  contextMillOverride?: Record<string, Partial<HarnessPick>>;
}

// The route of a program that declares no binding; new programs should bind Pi explicitly and prefer orchestration.
export const DEFAULT_BINDING: ProgramBinding = {
  sequence: Sequence.linear,
  harness: Harness.pi,
};

// ── Unified resolver ────────────────────────────────────────────────────

/** A binding with every axis decided, the model included. */
export type ResolvedProgramBinding = Omit<ProgramBinding, 'model'> & {
  model: string;
};

/** Compose both axes. Callers needing only one axis use the per-axis resolver. */
export function resolveBinding(
  ctx: SwitchboardCtx,
  role = 'default',
): ResolvedProgramBinding {
  ctx.trace ??= {};
  const sequence = resolveSequence(ctx);
  const { harness, model, thinkingLevel } = resolveHarness(ctx, role);
  return { sequence, harness, model, thinkingLevel };
}

/** A scan's binding: linear, on the triage model of the harness the run resolves to. */
export function resolveScanBinding(
  ctx: SwitchboardCtx,
): ResolvedProgramBinding {
  const { harness } = resolveBinding(ctx);
  return { sequence: Sequence.linear, harness, model: triageModelFor(harness) };
}

// ── Unified re-export surface ───────────────────────────────────────────
export {
  HARNESS_OPTIONS,
  getHarness,
  resolveHarness,
  usesAnthropicHarness,
} from './harness';
export {
  SEQUENCE_OPTIONS,
  getSequence,
  resolveSequence,
  type SequenceRunner,
} from './sequence';
export {
  resolveModelFor,
  type ModelInputs,
  type ResolvedModel,
  type ValueSource,
} from './model-resolution';
