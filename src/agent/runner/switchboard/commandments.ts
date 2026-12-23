/**
 * System-prompt commandments, keyed by the axes the switchboard resolves.
 *
 * A run is a resolved (program, sequence, harness, model). Guidance belongs to
 * whichever axis makes it true, declared here beside the tables that resolve
 * them, and assembled once by `assembleCommandments`. A rule that is true for
 * every run stays in `@agent/commandments`; anything narrower lives here so
 * the call sites never re-derive it.
 *
 * Leaf module by design — it imports the axis enums and the per-axis text, never
 * a runner or a harness backend, so the harnesses can call the assembler without
 * an import cycle.
 */

import { Harness, Sequence } from '@shared/constants';
import { WIZARD_COMMANDMENTS } from '../../commandments';
import { piRuntimeNotes, type RuntimeCaps } from '../harness/pi/runtime-notes';
import { LINEAR_COMMANDMENTS } from './linear-commandments';

// ── Sequence axis ───────────────────────────────────────────────────────

const SEQUENCE_COMMANDMENTS: Record<Sequence, readonly string[]> = {
  [Sequence.linear]: LINEAR_COMMANDMENTS,
  [Sequence.orchestrator]: [],
};

// ── Program axis ────────────────────────────────────────────────────────

/** Per-program guidance. Empty — no program needs its own steering yet. */
const PROGRAM_COMMANDMENTS: Record<string, readonly string[]> = {};

// ── Harness axis ────────────────────────────────────────────────────────

/**
 * A harness contributes the guidance its own tools make true, so it needs the
 * sequence and the session's caps.
 */
const HARNESS_NOTES: Partial<
  Record<Harness, (sequence: Sequence, caps: RuntimeCaps) => string>
> = {
  [Harness.pi]: piRuntimeNotes,
};

// ── Model axis ──────────────────────────────────────────────────────────

/** Per-model guidance. Empty — no model needs its own steering yet. */
const MODEL_COMMANDMENTS: Record<string, readonly string[]> = {};

// ── Assembly ────────────────────────────────────────────────────────────

export interface CommandmentAxes {
  /** The run's program id. */
  program?: string;
  sequence: Sequence;
  harness: Harness;
  /** Gateway model id. */
  model?: string;
  /** Which tools this session actually mounted. Harness notes only; finer than the axes. */
  caps?: RuntimeCaps;
}

/** Every commandment this run's axes call for, broad to narrow. */
export function assembleCommandments(axes: CommandmentAxes): string {
  const { program, sequence, harness, model, caps } = axes;
  const harnessNotes = HARNESS_NOTES[harness]?.(
    sequence,
    caps ?? { bash: true, posthogMcp: true },
  );
  return [
    ...WIZARD_COMMANDMENTS,
    ...(program ? PROGRAM_COMMANDMENTS[program] ?? [] : []),
    ...SEQUENCE_COMMANDMENTS[sequence],
    ...(model ? MODEL_COMMANDMENTS[model] ?? [] : []),
    // Blank line first: the notes open their own `## This runtime` section.
    harnessNotes && `\n${harnessNotes}`,
  ]
    .filter(Boolean)
    .join('\n');
}
