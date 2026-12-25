/**
 * Harness axis: registry and resolver. Mirrors `sequence.ts`.
 */

import { Harness } from '@shared/constants';
import { logToFile } from '@utils/debug';
import { piBackend } from '../harness/pi';
import type { AgentHarness } from '../harness/types';
import { resolveModelFor } from './model-resolution';
import type { HarnessPick, SwitchboardCtx } from '.';

export const HARNESS_OPTIONS: Partial<Record<Harness, AgentHarness>> = {
  [Harness.pi]: piBackend,
};

export function getHarness(name: Harness): AgentHarness {
  const harness = HARNESS_OPTIONS[name];
  if (!harness) {
    throw new Error(`No harness registered for '${name}'.`);
  }
  return harness;
}

/** Resolve only the harness axis (binding / role override). */
function pickHarness(
  ctx: Pick<SwitchboardCtx, 'binding' | 'trace'>,
  role = 'default',
): Harness {
  if (ctx.trace) ctx.trace.harness = 'binding';
  return (
    ctx.binding.contextMillOverride?.[role]?.harness ?? ctx.binding.harness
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
