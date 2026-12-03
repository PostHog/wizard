/**
 * `wizard-model-overrides`: one multivariate flag, and the one place a run's
 * models and efforts change without a release.
 *
 * Each variant's payload is one setup, and every key is optional:
 *
 *   {
 *     "default":  { "model": "openai/gpt-6.2-sol" },
 *     "programs": {
 *       "posthog-integration": {
 *         "model": "claude-sonnet-5-5",
 *         "tasks": { "review": { "effort": "high" } }
 *       }
 *     }
 *   }
 *
 * Programs are keyed by program ID, and tasks by the `type` in their prompt's
 * frontmatter. Models are gateway ids, accepted by family (`isValidModel`).
 * A bad entry is dropped on its own and reported; the rest of the payload
 * stands. `../model-resolution.ts` decides where an entry ranks against the
 * code.
 */
import { WIZARD_MODEL_OVERRIDES_FLAG_KEY } from '@shared/constants';
import { analytics } from '@utils/analytics';
import { logToFile } from '@utils/debug';
import { isValidModel, type EffortLevel } from '../models';
import { coerceJson, EFFORT_FLAG_VARIANTS } from './schemes';

/** A model, an effort, or both, for one scope. */
export interface OverrideEntry {
  model?: string;
  effort?: EffortLevel;
}

export interface ProgramOverrides extends OverrideEntry {
  tasks: Record<string, OverrideEntry>;
}

/** One dropped entry: where it sat in the payload, and why. */
export interface RejectedOverride {
  scope: string;
  reason: string;
}

/** The parsed flag for one run. */
export interface ModelOverrides {
  /** The run's variant; undefined when the flag is off or unread. */
  variant?: string;
  default?: OverrideEntry;
  programs: Record<string, ProgramOverrides>;
  rejected: RejectedOverride[];
}

const ID = /^[a-z0-9][a-z0-9_-]*$/;
const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isEffort = (v: unknown): v is EffortLevel =>
  (EFFORT_FLAG_VARIANTS as readonly unknown[]).includes(v);

/** Parse one entry, keeping its valid fields and reporting the rest. */
function parseEntry(
  raw: unknown,
  scope: string,
  rejected: RejectedOverride[],
  extraKeys: readonly string[] = [],
): OverrideEntry | undefined {
  if (!isRecord(raw)) {
    rejected.push({ scope, reason: 'not an object' });
    return undefined;
  }
  const entry: OverrideEntry = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'model') {
      if (isValidModel(value)) entry.model = value;
      else rejected.push({ scope: `${scope}.model`, reason: 'unknown model' });
    } else if (key === 'effort') {
      if (isEffort(value)) entry.effort = value;
      else
        rejected.push({ scope: `${scope}.effort`, reason: 'unknown effort' });
    } else if (!extraKeys.includes(key)) {
      rejected.push({ scope: `${scope}.${key}`, reason: 'unknown key' });
    }
  }
  return entry;
}

/** Parse a variant's payload (object or JSON string). Never throws. */
export function parseModelOverrides(
  raw: unknown,
): Omit<ModelOverrides, 'variant'> {
  const rejected: RejectedOverride[] = [];
  const out: Omit<ModelOverrides, 'variant'> = { programs: {}, rejected };
  if (raw === undefined || raw === null) return out;
  const doc = coerceJson(raw);
  if (!isRecord(doc)) {
    rejected.push({ scope: 'payload', reason: 'not an object' });
    return out;
  }
  for (const [key, value] of Object.entries(doc)) {
    if (key === 'default') {
      out.default = parseEntry(value, 'default', rejected);
    } else if (key === 'programs' && isRecord(value)) {
      for (const [program, rawProgram] of Object.entries(value)) {
        const scope = `programs.${program}`;
        if (!ID.test(program)) {
          rejected.push({ scope, reason: 'bad program id' });
          continue;
        }
        const entry = parseEntry(rawProgram, scope, rejected, ['tasks']);
        if (!entry) continue;
        const tasks: Record<string, OverrideEntry> = {};
        const rawTasks = (rawProgram as Record<string, unknown>).tasks;
        if (rawTasks !== undefined && !isRecord(rawTasks)) {
          rejected.push({ scope: `${scope}.tasks`, reason: 'not an object' });
        }
        for (const [task, rawTask] of Object.entries(
          isRecord(rawTasks) ? rawTasks : {},
        )) {
          const taskScope = `${scope}.tasks.${task}`;
          if (!ID.test(task)) {
            rejected.push({ scope: taskScope, reason: 'bad task type' });
            continue;
          }
          const taskEntry = parseEntry(rawTask, taskScope, rejected);
          if (taskEntry) tasks[task] = taskEntry;
        }
        out.programs[program] = { ...entry, tasks };
      }
    } else {
      rejected.push({
        scope: key,
        reason: key === 'programs' ? 'not an object' : 'unknown key',
      });
    }
  }
  return out;
}

/** The run's overrides from the flag snapshot. An absent or `false` flag sets nothing. */
export function readModelOverrides(
  flags: Record<string, string>,
  flagPayloads?: Record<string, unknown>,
): ModelOverrides {
  const variant = flags[WIZARD_MODEL_OVERRIDES_FLAG_KEY];
  if (!variant || variant === 'false') return { programs: {}, rejected: [] };
  return {
    variant,
    ...parseModelOverrides(flagPayloads?.[WIZARD_MODEL_OVERRIDES_FLAG_KEY]),
  };
}

/** Task entries for this program that name no task in its flow. */
export function unknownTaskOverrides(
  overrides: ModelOverrides,
  program: string,
  knownTypes: Iterable<string>,
): RejectedOverride[] {
  const known = new Set(knownTypes);
  return Object.keys(overrides.programs[program]?.tasks ?? {})
    .filter((type) => !known.has(type))
    .map((type) => ({
      scope: `programs.${program}.tasks.${type}`,
      reason: 'unknown task',
    }));
}

/** One `model override rejected` event and log line per dropped entry. */
export function reportRejectedOverrides(
  variant: string | undefined,
  rejected: readonly RejectedOverride[],
): void {
  for (const { scope, reason } of rejected) {
    logToFile(
      `[switchboard] ${WIZARD_MODEL_OVERRIDES_FLAG_KEY}=${String(
        variant,
      )}: dropped ${scope} (${reason})`,
    );
    analytics.wizardCapture('model override rejected', {
      variant,
      scope,
      reason,
    });
  }
}
