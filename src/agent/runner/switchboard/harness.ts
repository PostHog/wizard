/**
 * Harness axis: registry, middleware, resolver. Mirrors `sequence.ts`.
 */

import { IS_PRODUCTION_BUILD } from '@env';
import { Harness } from '@shared/constants';
import { withoutClaudeCode } from '@shared/launcher';
import { logToFile } from '@utils/debug';
import { anthropicBackend } from '../harness/anthropic';
import { piBackend } from '../harness/pi';
import type { AgentHarness } from '../harness/types';
import { resolveModelFor } from './model-resolution';
import {
  runChain,
  type HarnessPick,
  type Middleware,
  type ProgramBinding,
  type SwitchboardCtx,
} from '.';

export const HARNESS_OPTIONS: Partial<Record<Harness, AgentHarness>> = {
  // Deprecated and unused for now; registered so `--harness anthropic` still resolves in dev builds.
  [Harness.anthropic]: anthropicBackend,
  [Harness.pi]: piBackend,
};

export function getHarness(name: Harness): AgentHarness {
  const harness = HARNESS_OPTIONS[name];
  if (!harness) {
    throw new Error(`No harness registered for '${name}'.`);
  }
  return harness;
}

/** `--harness` override. Dev/test only — the option is gated out of published builds. */
const cliHarnessOverride: Middleware<Harness> = (ctx, next) => {
  const harness = next();
  if (!ctx.cliHarness) return harness;
  if (ctx.trace) ctx.trace.harness = 'cli';
  return ctx.cliHarness;
};

/** `ctx.piOnly` pins pi over every other rung, in every build. */
const piOnlyPin: Middleware<Harness> = (ctx, next) => {
  const harness = next();
  if (!ctx.piOnly || harness === Harness.pi) return harness;
  if (ctx.trace) ctx.trace.harness = 'pi-only';
  return Harness.pi;
};

// Order = precedence: pi-only > CLI > binding. The prod spread collapses to [],
// dropping the CLI override from the chain.
const HARNESS_MIDDLEWARE: Middleware<Harness>[] = [
  piOnlyPin,
  ...(IS_PRODUCTION_BUILD ? [] : [cliHarnessOverride]),
];

/** Resolve only the harness axis (pi-only > CLI > binding/role override). */
function pickHarness(
  ctx: Pick<SwitchboardCtx, 'binding' | 'piOnly' | 'cliHarness' | 'trace'>,
  role = 'default',
): Harness {
  return runChain(HARNESS_MIDDLEWARE, ctx as SwitchboardCtx, () => {
    if (ctx.trace) ctx.trace.harness = 'binding';
    return (
      ctx.binding.contextMillOverride?.[role]?.harness ?? ctx.binding.harness
    );
  });
}

/** Whether any role of `binding` resolves to the Anthropic harness. */
export function usesAnthropicHarness(
  binding: ProgramBinding,
  overrides?: { harness?: Harness },
  piOnly: boolean = withoutClaudeCode(),
): boolean {
  const roles = ['default', ...Object.keys(binding.contextMillOverride ?? {})];
  return roles.some(
    (role) =>
      pickHarness({ binding, piOnly, cliHarness: overrides?.harness }, role) ===
      Harness.anthropic,
  );
}

/**
 * Resolve the harness for a role, then its model and effort (see
 * `model-resolution.ts`). Linear callers omit `role`; orchestrator callers
 * pass `'seed'` or `task.type`, and resolve each task's model with its prompt
 * through `resolveModelFor`. `contextMillOverride[role]` overlays the binding.
 */
export function resolveHarness(
  ctx: SwitchboardCtx,
  role = 'default',
): HarnessPick {
  const harness = pickHarness(ctx, role);
  const resolved = resolveModelFor(ctx, {
    task: role === 'default' ? undefined : role,
    harness,
  });
  if (ctx.trace) {
    Object.assign(ctx.trace, {
      model: resolved.modelSource,
      effort: resolved.effortSource,
    });
  }
  logToFile(
    `[switchboard] resolved: program=${ctx.program} harness=${harness}` +
      `${ctx.trace?.harness ? ` (${ctx.trace.harness})` : ''} model=${
        resolved.model
      } (${resolved.modelSource}) effort=${resolved.effort} (${
        resolved.effortSource
      })`,
  );
  return {
    harness,
    model: resolved.model,
    thinkingLevel: resolved.effort === 'off' ? undefined : resolved.effort,
  };
}
