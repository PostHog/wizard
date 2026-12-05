// Turns a caller's routing into the resolved config the sequences read.

import { Sequence } from '@shared/constants';
import { getLauncher } from '@shared/launcher';
import { analytics } from '@utils/analytics';
import { logToFile } from '@utils/debug';
import { buildRunTags } from '../../agent-interface';
import type {
  ResolvedBinding,
  ResolvedRunConfig,
  RunConfig,
} from '../shared/types';
import {
  readModelOverrides,
  reportRejectedOverrides,
  unknownTaskOverrides,
} from './flags';
import { resolveBinding, resolveScanBinding, type SwitchboardCtx } from '.';

/** Resolve the run's binding from its routing, and build its trace tags. */
export function resolveRunConfig(config: RunConfig): ResolvedRunConfig {
  const { routing, tags, ...rest } = config;
  const switchboard: SwitchboardCtx = {
    program: config.programId,
    binding: routing.binding,
    composed: config.composed,
    flags: config.wizardFlags,
    flagPayloads: config.wizardFlagPayloads,
    piOnly: getLauncher() !== undefined,
    cliHarness: routing.overrides?.harness,
    cliSequence: routing.overrides?.sequence,
    cliModel: routing.overrides?.model,
    modelOverrides: readModelOverrides(
      config.wizardFlags,
      config.wizardFlagPayloads,
    ),
  };
  const binding = routing.scan
    ? resolveScanBinding(switchboard)
    : resolveBinding(switchboard);
  const record = routing.record ?? true;
  if (record) {
    analytics.setTag('sequence', binding.sequence);
    analytics.setTag('harness', binding.harness);
    captureSwitchboardDecision(switchboard, binding);
    // A composed sub-run reads the same payload as its parent.
    if (!config.composed) {
      const overrides = switchboard.modelOverrides;
      // A linear run has no tasks, so its task entries can never apply; the orchestrator reports its own.
      const linearTasks =
        overrides && binding.sequence !== Sequence.orchestrator
          ? unknownTaskOverrides(overrides, config.programId, [])
          : [];
      reportRejectedOverrides(overrides?.variant, [
        ...(overrides?.rejected ?? []),
        ...linearTasks,
      ]);
    }
  }
  const wizardMetadata = {
    ...buildRunTags({
      programId: config.programId,
      integration: config.run.integrationLabel,
      runId: analytics.runId,
      build: analytics.build,
      skillId: config.run.skillId,
    }),
    ...(record ? { SEQUENCE: binding.sequence, HARNESS: binding.harness } : {}),
    ...tags,
  };
  return { ...rest, binding, switchboard, wizardMetadata };
}

/**
 * One event + one log line per run: what entered the switchboard, which
 * precedence rung decided each axis, and the final pick.
 */
function captureSwitchboardDecision(
  ctx: SwitchboardCtx,
  binding: ResolvedBinding,
): void {
  const trace = ctx.trace ?? {};
  // An orchestrator run resolves each task's model with its prompt; `orchestrator task models` records them.
  const perTaskModel =
    binding.sequence === Sequence.orchestrator && trace.model !== 'cli';
  const model = perTaskModel ? 'chosen-per-task' : binding.model;
  const modelSource = perTaskModel ? 'per-task' : trace.model;
  const effortSource = perTaskModel ? 'per-task' : trace.effort;
  analytics.wizardCapture('switchboard resolved', {
    program: ctx.program,
    cli_harness: ctx.cliHarness,
    cli_sequence: ctx.cliSequence,
    cli_model: ctx.cliModel,
    harness_source: trace.harness,
    model_source: modelSource,
    effort_source: effortSource,
    model_overrides_variant: ctx.modelOverrides?.variant,
    sequence_source: trace.sequence,
    harness: binding.harness,
    model,
    thinking_level: binding.thinkingLevel,
    sequence: binding.sequence,
  });
  logToFile(
    `[switchboard] decision: program=${ctx.program}` +
      ` in(cli=${ctx.cliHarness ?? '-'}/${ctx.cliSequence ?? '-'}/${
        ctx.cliModel ?? '-'
      })` +
      ` → harness=${binding.harness} (${trace.harness ?? '?'})` +
      ` model=${model} (${modelSource ?? '?'})` +
      ` sequence=${binding.sequence} (${trace.sequence ?? '?'})`,
  );
}
