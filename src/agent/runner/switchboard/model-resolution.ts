/**
 * Where a run's model and effort come from.
 *
 * Scopes run from most specific to least: one task, one program, everything.
 * At each scope the flag (`wizard-model-overrides`) beats the code. Model and
 * effort resolve separately, each taking its first match:
 *
 *   1. the flag's `programs.<id>.tasks.<type>` entry
 *   2. the DAG node: the task prompt's `model_pi` / `effort_pi` frontmatter
 *   3. the flag's `programs.<id>` entry
 *   4. the program's binding
 *   5. the flag's `default` entry
 *   6. a planner's `enqueue_task` model (model only)
 *   7. `DEFAULT_RUN_MODEL` and `DEFAULT_RUN_EFFORT`
 *
 * A linear run has no task, so it starts at step 3. `--model` on dev builds
 * beats every step for the model. A coded model the wizard doesn't accept is
 * skipped, so the next step decides.
 */
import { IS_PRODUCTION_BUILD } from '@env';
import {
  DEFAULT_AGENT_MODEL,
  DEFAULT_RUN_EFFORT,
  DEFAULT_RUN_MODEL,
  Harness,
} from '@shared/constants';
import { readModelOverrides, type ModelOverrides } from './flags';
import { isValidModel, type ThinkingLevel } from './models';
import type { SwitchboardCtx } from '.';

/** Which step decided a value. */
export type ValueSource =
  | 'cli'
  | 'flag'
  | 'dag'
  | 'binding'
  | 'planner'
  | 'builtin';

/** A model, an effort, or both, set in code. */
export interface CodedChoice {
  model?: string;
  effort?: ThinkingLevel;
}

export interface ModelInputs {
  /** The task type; undefined for a linear run. */
  task?: string;
  /** The DAG node's own model and effort, for the harness that runs it. */
  node?: CodedChoice;
  /** A planner's `enqueue_task` model. */
  planner?: string;
  /** The harness the work runs on. */
  harness: Harness;
}

export interface ResolvedModel {
  model: string;
  effort: ThinkingLevel;
  modelSource: ValueSource;
  effortSource: ValueSource;
}

type Step = [CodedChoice | undefined, ValueSource];

/** The pure resolution over parsed overrides and the code's choices. */
export function resolveModel(
  overrides: ModelOverrides,
  program: string,
  binding: CodedChoice | undefined,
  inputs: ModelInputs,
  cliModel?: string,
): ResolvedModel {
  const forProgram = overrides.programs[program];
  const steps: Step[] = [
    [inputs.task ? forProgram?.tasks[inputs.task] : undefined, 'flag'],
    [inputs.node, 'dag'],
    [forProgram, 'flag'],
    [binding, 'binding'],
    [overrides.default, 'flag'],
    [inputs.planner ? { model: inputs.planner } : undefined, 'planner'],
    [{ model: DEFAULT_RUN_MODEL, effort: DEFAULT_RUN_EFFORT }, 'builtin'],
  ];
  const model = steps.find(([c]) => isValidModel(c?.model)) as Step;
  const effort = steps.find(([c]) => c?.effort !== undefined) as Step;
  const resolved: ResolvedModel = {
    model: model[0]?.model as string,
    modelSource: model[1],
    effort: effort[0]?.effort as ThinkingLevel,
    effortSource: effort[1],
  };
  if (cliModel)
    Object.assign(resolved, { model: cliModel, modelSource: 'cli' });
  // The deprecated Anthropic harness runs Claude models only.
  if (
    inputs.harness === Harness.anthropic &&
    !resolved.model.startsWith('claude-')
  ) {
    Object.assign(resolved, {
      model: DEFAULT_AGENT_MODEL,
      modelSource: 'builtin',
    });
  }
  return resolved;
}

/** Resolve against a run's switchboard context, parsing its flag once. */
export function resolveModelFor(
  ctx: SwitchboardCtx,
  inputs: ModelInputs,
): ResolvedModel {
  ctx.modelOverrides ??= readModelOverrides(ctx.flags, ctx.flagPayloads);
  const { binding } = ctx;
  const role = binding.contextMillOverride?.[inputs.task ?? 'default'];
  return resolveModel(
    ctx.modelOverrides,
    ctx.program,
    {
      model: role?.model ?? binding.model,
      effort: role?.thinkingLevel ?? binding.thinkingLevel,
    },
    inputs,
    // Production builds drop `--model`.
    IS_PRODUCTION_BUILD ? undefined : ctx.cliModel,
  );
}
