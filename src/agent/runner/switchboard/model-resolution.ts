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
 *   6. `DEFAULT_RUN_MODEL` and `DEFAULT_RUN_EFFORT`
 *
 * When no step sets an effort, the run takes the chosen model's own effort from
 * `MODEL_CAPABILITIES`, then `DEFAULT_RUN_EFFORT`. A linear run has no task, so
 * it starts at step 3. `--model` on dev builds beats every step for the model.
 * A flag entry may name any GPT 5+ or Claude model; a prompt or binding only a
 * registered one. A step whose model doesn't qualify is skipped, so the next
 * step decides.
 */
import { IS_PRODUCTION_BUILD } from '@env';
import {
  DEFAULT_AGENT_MODEL,
  DEFAULT_RUN_EFFORT,
  DEFAULT_RUN_MODEL,
  Harness,
} from '@shared/constants';
import { readModelOverrides, type ModelOverrides } from './flags';
import {
  isRegisteredModel,
  isValidModel,
  modelCapabilities,
  type ThinkingLevel,
} from './models';
import type { SwitchboardCtx } from '.';

/** Which step decided a value. */
export type ValueSource = 'cli' | 'flag' | 'dag' | 'binding' | 'builtin';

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
    [{ model: DEFAULT_RUN_MODEL }, 'builtin'],
  ];
  // Flag entries test models a release doesn't know; code ships in a release, so it names registered ones.
  const accepts = (source: ValueSource) =>
    source === 'flag' ? isValidModel : isRegisteredModel;
  const [chosen, modelSource] = steps.find(([c, source]) =>
    accepts(source)(c?.model),
  ) as Step;
  let model = chosen?.model as string;
  let source = modelSource;
  if (cliModel) [model, source] = [cliModel, 'cli'];
  // The deprecated Anthropic harness runs Claude models only.
  if (inputs.harness === Harness.anthropic && !model.startsWith('claude-')) {
    [model, source] = [DEFAULT_AGENT_MODEL, 'builtin'];
  }
  // No step set an effort: the model's own, then the run default.
  const effortStep: Step = steps.find(([c]) => c?.effort !== undefined) ?? [
    { effort: modelCapabilities(model).thinkingLevel ?? DEFAULT_RUN_EFFORT },
    'builtin',
  ];
  const [set, effortSource] = effortStep;
  // Claude's adaptive thinking has no `minimal`, and Pi sends `low`: report what is sent.
  const effort =
    set?.effort === 'minimal' && model.startsWith('claude-')
      ? 'low'
      : (set?.effort as ThinkingLevel);
  return { model, modelSource: source, effort, effortSource };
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
