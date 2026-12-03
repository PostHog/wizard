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
 * When `wizard-gateway-allowlist`'s payload is readable, a program, model or
 * effort it doesn't list is rejected too, so an arm can't name something the
 * gateway refuses. A bad entry is dropped on its own and reported, and a
 * scope's model and effort stand or fall together; the rest of the payload
 * stands. `../model-resolution.ts` decides where an entry ranks against the
 * code.
 */
import {
  WIZARD_GATEWAY_ALLOWLIST_FLAG_KEY,
  WIZARD_MODEL_OVERRIDES_FLAG_KEY,
} from '@shared/constants';
import { analytics } from '@utils/analytics';
import { logToFile } from '@utils/debug';
import { isThinkingLevel, isValidModel, type EffortLevel } from '../models';
import { coerceJson } from './schemes';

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
/** The efforts a flag may set: the levels Pi sends on the wizard's gateway model, which declares no `xhigh`. */
const FLAG_EFFORTS: readonly EffortLevel[] = [
  'minimal',
  'low',
  'medium',
  'high',
];
const isEffort = (v: unknown): v is EffortLevel =>
  (FLAG_EFFORTS as readonly unknown[]).includes(v);

/** What the gateway admits, from `wizard-gateway-allowlist`; models in the mint's spelling. */
export interface GatewayAllowlist {
  models: ReadonlySet<string>;
  efforts: ReadonlySet<string>;
  programs: ReadonlySet<string>;
}

/** A model id as the mint pins it: trimmed, lowercased, with no `openai/` prefix. */
const mintModelId = (model: string): string =>
  model
    .trim()
    .toLowerCase()
    .replace(/^openai\//, '');

const stringList = (
  doc: Record<string, unknown>,
  key: string,
): string[] | undefined => {
  const value: unknown = doc[key];
  return Array.isArray(value) &&
    value.every((v): v is string => typeof v === 'string')
    ? value
    : undefined;
};

/** The allowlist payload; undefined when missing or out of shape, which skips its checks. Like the mint, all three lists or none. */
export function readGatewayAllowlist(
  flagPayloads?: Record<string, unknown>,
): GatewayAllowlist | undefined {
  const doc = coerceJson(flagPayloads?.[WIZARD_GATEWAY_ALLOWLIST_FLAG_KEY]);
  if (!isRecord(doc)) return undefined;
  const models = stringList(doc, 'models');
  const efforts = stringList(doc, 'efforts');
  const programs = stringList(doc, 'programs');
  if (!models || !efforts || !programs) return undefined;
  return {
    models: new Set(models.map(mintModelId)),
    efforts: new Set(efforts),
    programs: new Set(programs),
  };
}

/** Parse one entry. Any rejected field drops the entry's model and effort, so the code decides both. */
function parseEntry(
  raw: unknown,
  scope: string,
  rejected: RejectedOverride[],
  allowlist: GatewayAllowlist | undefined,
  extraKeys: readonly string[] = [],
): OverrideEntry | undefined {
  if (!isRecord(raw)) {
    rejected.push({ scope, reason: 'not an object' });
    return undefined;
  }
  const entry: OverrideEntry = {};
  const problems: RejectedOverride[] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (key === 'model') {
      if (!isValidModel(value))
        problems.push({ scope: `${scope}.model`, reason: 'unknown model' });
      else if (allowlist && !allowlist.models.has(mintModelId(value)))
        problems.push({
          scope: `${scope}.model`,
          reason: 'not in gateway allowlist',
        });
      else entry.model = value;
    } else if (key === 'effort') {
      if (!isEffort(value))
        problems.push({
          scope: `${scope}.effort`,
          reason: isThinkingLevel(value)
            ? 'unsupported effort'
            : 'unknown effort',
        });
      else if (allowlist && !allowlist.efforts.has(value))
        problems.push({
          scope: `${scope}.effort`,
          reason: 'not in gateway allowlist',
        });
      else entry.effort = value;
    } else if (!extraKeys.includes(key)) {
      problems.push({ scope: `${scope}.${key}`, reason: 'unknown key' });
    }
  }
  rejected.push(...problems);
  return problems.length > 0 ? {} : entry;
}

/** Parse a variant's payload (object or JSON string), checked against the allowlist when there is one. Never throws. */
export function parseModelOverrides(
  raw: unknown,
  allowlist?: GatewayAllowlist,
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
      out.default = parseEntry(value, 'default', rejected, allowlist);
    } else if (key === 'programs' && isRecord(value)) {
      for (const [program, rawProgram] of Object.entries(value)) {
        const scope = `programs.${program}`;
        if (!ID.test(program)) {
          rejected.push({ scope, reason: 'bad program id' });
          continue;
        }
        if (allowlist && !allowlist.programs.has(program)) {
          rejected.push({ scope, reason: 'unknown program' });
          continue;
        }
        const entry = parseEntry(rawProgram, scope, rejected, allowlist, [
          'tasks',
        ]);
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
          const taskEntry = parseEntry(rawTask, taskScope, rejected, allowlist);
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
    ...parseModelOverrides(
      flagPayloads?.[WIZARD_MODEL_OVERRIDES_FLAG_KEY],
      readGatewayAllowlist(flagPayloads),
    ),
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

const REJECTED_SAMPLE = 10;
const SCOPE_CHARS = 80;

/** One `model override rejected` event and log line per run: the count, the reasons and a capped sample. */
export function reportRejectedOverrides(
  variant: string | undefined,
  rejected: readonly RejectedOverride[],
): void {
  if (rejected.length === 0) return;
  const reasons: Record<string, number> = {};
  for (const { reason } of rejected)
    reasons[reason] = (reasons[reason] ?? 0) + 1;
  const sample = rejected
    .slice(0, REJECTED_SAMPLE)
    .map(({ scope, reason }) => ({
      scope: scope.slice(0, SCOPE_CHARS),
      reason,
    }));
  logToFile(
    `[switchboard] ${WIZARD_MODEL_OVERRIDES_FLAG_KEY}=${String(
      variant,
    )}: dropped ${rejected.length} ${JSON.stringify(sample)}`,
  );
  analytics.wizardCapture('model override rejected', {
    variant,
    rejected_count: rejected.length,
    reasons,
    sample,
  });
}
