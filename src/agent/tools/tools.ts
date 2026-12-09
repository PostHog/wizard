/**
 * Shared wizard-tool behavior — env-file helpers,
 * the wizard_ask cap policy, secret-vault plumbing, and the audit ledger.
 * One implementation consumed by both protocol facades: the MCP server
 * (`./mcp`) and the pi-native tools (`harness/pi/tools.ts`) — tool behavior
 * cannot drift between harnesses.
 */

import { spawnSync } from 'child_process';
import path from 'path';
import fs from 'fs';
import { logToFile } from '@utils/debug';
import { analytics } from '@utils/analytics';
import { NotRegularFileError, writeFileAtomic } from '@utils/atomic-write';
import { NEEDS_ATTENTION_HEADING } from '@utils/needs-attention';
import { readProjectFile, walkProjectFiles } from '@utils/bounded-fs';
import {
  collectProjectEnvKeys,
  isEnvFileName,
  isTemplateEnvFileName,
  parseEnvKeyNames,
  toPromptSafeRelativePath,
  type EnvKeyDefinition,
  type EnvKeyLocations,
} from '@utils/env-scan';
import { writeJsonAtomic, makeMutex } from '@utils/atomic-ledger';
import {
  AUDIT_CHECKS_FILE,
  coerceAuditChecks,
  type AuditCheck,
  type AuditStatus,
} from '@shared/audit-ledger';
import { CANCELLED_SENTINEL } from '../wizard-ask-bridge';
import type { SecretVault } from '@shared/secret-vault';
import { projectRoot } from '@shared/trusted-command';

export const DEFAULT_ASK_MAX_QUESTIONS = 10;

/**
 * Most questions one `wizard_ask` call may carry, enforced by both harness
 * facades' schemas and quoted by the guidance below, so the limit and what the
 * agent is told about it cannot drift apart.
 *
 * Sized against the forms this tool exists to collect: the widest
 * data-warehouse connector advertises nine configuration fields, and a
 * database whose form includes an SSH tunnel expands past that again. At eight
 * the databases the step is mostly offered for did not fit, and an agent that
 * reads "one subject, one call" as the contract treats a form it cannot fit in
 * one call as one it cannot collect at all — and hands over a browser link.
 */
export const ASK_MAX_QUESTIONS_PER_CALL = 12;
/**
 * Consecutive calls about the *same subject* before the one-time
 * batch-your-questions nudge fires. Adjacency is per subject, not per run:
 * the guard exists to stop an agent firing many small prompts about one
 * thing, not to stop a flow that legitimately walks a list — the warehouse
 * task asks one call per detected source, and 5–8 sources need 15–25 fields,
 * far more than {@link ASK_MAX_QUESTIONS_PER_CALL} allows in a single call.
 */
export const ASK_BATCH_THRESHOLD = 3;

/** Subject recorded for a `wizard_ask` call that declares none. */
export const ASK_SUBJECT_UNSPECIFIED = '(unspecified)';

/** Longest subject we keep; anything longer is truncated, never rejected. */
const ASK_SUBJECT_MAX_LENGTH = 60;

/**
 * Fold a caller-supplied subject into the key adjacency is counted by.
 * Case- and whitespace-insensitive so `Postgres`, `postgres ` and ` POSTGRES`
 * are one subject. An absent or blank subject collapses to a single shared
 * key, so an agent that declares nothing keeps the original run-wide guard.
 */
export function normaliseAskSubject(subject?: string): string {
  const trimmed = (subject ?? '').trim().toLowerCase();
  if (trimmed.length === 0) return ASK_SUBJECT_UNSPECIFIED;
  return trimmed.slice(0, ASK_SUBJECT_MAX_LENGTH);
}

/** The question kinds the ask overlay can render. */
export type AskQuestionKind = 'single' | 'multi' | 'text';

/**
 * The `wizard_ask` `kind` field description, shared by both harness facades so
 * the inferred default cannot drift between them.
 */
export const WIZARD_ASK_KIND_DESCRIPTION =
  "'single' = pick one option, 'multi' = pick any, 'text' = free-form " +
  'single-line answer. Optional: omit it and the kind follows the question — ' +
  "'single' when you pass options, 'text' when you do not, which is what a " +
  'credential question wants.';

/**
 * Fill in the `kind` of every question that arrived without one.
 *
 * The field used to be required, and both harnesses validate a call before this
 * handler sees it — pi against the typebox schema, the MCP SDK against the zod
 * one — so a call that omitted it was rejected upstream and the agent spent a
 * turn recovering from a validation error rather than asking its question.
 * Accepting the omission costs nothing, because `options` already says which
 * kind was meant, and a question carrying none is free text — which is what a
 * credential question wants, and the case an agent is most likely to send bare.
 *
 * Options imply `single`, never `multi`: omitting `kind` expresses no intent to
 * accept more than one answer.
 */
export function resolveAskQuestionKinds<
  Q extends { kind?: AskQuestionKind; options?: readonly unknown[] },
>(questions: readonly Q[]): (Q & { kind: AskQuestionKind })[] {
  return questions.map((q) => ({
    ...q,
    kind: q.kind ?? (q.options && q.options.length > 0 ? 'single' : 'text'),
  }));
}

/**
 * The `wizard_ask` `sensitive` field description, shared by both harness facades
 * (the zod schema in `./mcp` and the typebox mirror in `harness/pi/tools.ts`) so
 * the secret-handling guidance cannot drift between them — the same discipline
 * `HANDOFF_FIELDS` applies to the handoff schema.
 *
 * The load-bearing part is the last two sentences: a vaulted `{secretRef}` is
 * resolved only by wizard-tools that accept it, and the PostHog data-warehouse
 * tools reject it. Without that, a pi agent collecting a credential it must hand
 * to `external-data-sources-create` vaults it, gets a ref the create tool
 * rejects, and dead-ends into the browser fallback — the exact loss the wizard's
 * in-cli source setup is meant to avoid.
 */
export const WIZARD_ASK_SENSITIVE_DESCRIPTION =
  "Only valid for kind='text'. When true, the user's answer is stored in the " +
  "wizard's secret vault and returned to you as { secretRef: 'secret:...' } " +
  'instead of the raw string. Use for API keys, tokens, and any other secret ' +
  'the user types in. The secretRef is only resolved by wizard-tools that ' +
  'accept it (e.g. set_env_values) — it is NOT resolved when passed to other ' +
  'MCP tools (e.g. PostHog data-warehouse tools), which will reject it. For a ' +
  'secret that must reach another tool, write it to the env with set_env_values ' +
  "first, or use that tool's own credential-reference flow.";

/**
 * The `wizard_ask` `subject` field description, shared by both harness facades
 * so the batching contract cannot drift between them.
 *
 * `subject` is what lets the runtime tell "three rapid prompts about one thing"
 * (which the guard should stop) from "one prompt per item in a list" (which it
 * must not). Without it the runtime saw only a call count, so a warehouse run
 * with five detected sources tripped the nudge on its third source.
 */
export const WIZARD_ASK_SUBJECT_DESCRIPTION =
  'Short, stable tag naming what this call collects — the data-warehouse ' +
  'source kind (e.g. "Postgres", "Stripe"), the integration step, or the ' +
  'decision at hand. The batching guard counts consecutive calls per subject, ' +
  'so walking a list one call per item is never interrupted as long as each ' +
  'call carries its own subject. Reuse the same subject only when you are ' +
  'still collecting for the same thing (e.g. re-asking after a validation ' +
  'failure). Omit it and every call counts as one shared subject.';

/**
 * The `wizard_ask` tool description, shared by both harness facades (the MCP
 * server in `./mcp` and the pi-native mirror in `harness/pi/tools.ts`) so the
 * batching and cancellation contract reads identically in both harnesses.
 */
export const WIZARD_ASK_TOOL_DESCRIPTION =
  'Ask the user one or more structured questions and wait for their answers. ' +
  'Use this whenever you would otherwise inline a question in your text output. ' +
  `Batch every question about one subject into a single call (up to ${ASK_MAX_QUESTIONS_PER_CALL}) rather ` +
  'than asking one at a time, and tag the call with `subject`. A subject needing ' +
  'more fields than one call carries — a connection form wider than the limit — ' +
  'is collected over consecutive calls reusing the same `subject`: that is ' +
  'expected, and is never a reason to abandon it for a link the user has to ' +
  'follow themselves. Walking a list — ' +
  'one call per data-warehouse source, one call per integration step — is ' +
  'expected and is never blocked, because the batching guard counts consecutive ' +
  'calls per subject. A fully cancelled or timed-out response does NOT count ' +
  'against the per-run cap, so nothing is wasted. When a field is not ' +
  'collected the result carries a `cancelled` object naming those question ' +
  'ids, whether the user dismissed the prompt or it timed out, and what to do ' +
  'next: read that instead of inspecting the answer values, and fall back ' +
  'gracefully (e.g. hand over a deep link) rather than re-asking.';

/**
 * Guidance returned with a `wizard_ask` result when the user dismissed the
 * prompt. Shared by both harness facades, like the descriptions above.
 *
 * Deliberately says nothing about how the caller reports its own outcome:
 * `wizard_ask` serves programs with no task queue as well as the orchestrator's
 * seeded ones, so the note covers the ask and only the ask.
 */
export const ASK_CANCELLED_NOTE =
  'The user dismissed this prompt, so none of these fields were collected. ' +
  'Read it as a decline for this subject: do not re-ask the same questions. ' +
  'Fall back to a route that needs no answer from them (for example, hand ' +
  'them a link to finish it themselves) and carry on with the rest of your ' +
  'work. Asking about a different subject is still fine.';

/**
 * Guidance returned with a `wizard_ask` result when the prompt timed out.
 *
 * A timeout is not one decline: it says nobody is reading the terminal, and
 * every later prompt in the run will end the same way after the same wait.
 * Naming that is the difference between falling back once and stopping the run
 * behind one unattended prompt per remaining item.
 */
export const ASK_TIMED_OUT_NOTE =
  'This prompt timed out with no answer, so the user is most likely away from ' +
  'the terminal. Read it as a decline, and expect any further prompt in this ' +
  'run to time out the same way after the same wait: stop asking and finish ' +
  'without them — hand over links for everything still outstanding — rather ' +
  'than opening another prompt.';

/**
 * The explicit outcome returned alongside `answers` when an ask collected
 * nothing for one or more of its questions.
 *
 * Cancelled fields arrive inside `answers` as the {@link CANCELLED_SENTINEL}
 * string, which an agent can only recognise if it already knows the sentinel,
 * and which says nothing about who ended the prompt. Both facades return this
 * envelope so the outcome is stated rather than encoded in an answer value.
 */
export type AskCancellation = {
  reason: 'user-cancelled' | 'timed-out';
  /** Ids of the questions that came back uncollected. */
  questionIds: string[];
  /** What the agent should do next, given the reason. */
  note: string;
};

/**
 * Describe an ask's cancelled fields, or `undefined` when every question was
 * answered. `timedOut` comes from the ask bridge — it is the only thing that
 * tells a dismissed prompt from an unattended one.
 */
export function describeAskCancellation(
  answers: Record<string, string | string[] | { secretRef: string }>,
  timedOut: boolean,
): AskCancellation | undefined {
  const questionIds = Object.entries(answers)
    .filter(([, value]) => value === CANCELLED_SENTINEL)
    .map(([id]) => id);
  if (questionIds.length === 0) return undefined;
  return timedOut
    ? { reason: 'timed-out', questionIds, note: ASK_TIMED_OUT_NOTE }
    : { reason: 'user-cancelled', questionIds, note: ASK_CANCELLED_NOTE };
}

export type AskCapDecision =
  | { kind: 'ok' }
  | {
      kind: 'capped';
      reason: 'max_questions' | 'adjacency';
      message: string;
      /** Normalised subject of the call that was capped — analytics dimension. */
      subject: string;
      /** Consecutive calls already sent for that subject. */
      subjectRunLength: number;
    };

/** Everything the cap policy needs about the upcoming `wizard_ask` call. */
export type AskCapInput = {
  /** Calls already sent to the user in this run (cancelled ones are refunded). */
  callCount: number;
  /** Hard per-run ceiling on sent calls. */
  maxQuestions: number;
  /** Normalised subject of the upcoming call. */
  subject: string;
  /** Consecutive calls already sent for that same subject. */
  subjectRunLength: number;
  /** Whether the one-time adjacency nudge already fired in this run. */
  adjacencyNudged?: boolean;
};

/**
 * Pure decision function for the wizard_ask caps. Returns whether the
 * upcoming call should proceed and, if not, the message to surface to the
 * agent. Extracted so the policy can be unit-tested without spinning up an
 * MCP server.
 *
 * The two capped reasons are surfaced differently: `max_questions` is a hard
 * stop, but `adjacency` is a one-time nudge the caller must not present as a
 * failure — an agent that reads it as a refusal abandons the source instead
 * of re-asking with batched questions.
 *
 * Adjacency counts consecutive calls that share a `subject`, not calls in the
 * run. A flow that walks a list — the warehouse task's one call per detected
 * source — changes subject on every call, so its run length never grows and
 * the nudge never fires. Only repeated prompting about the same thing trips
 * it, which is what the guard was always for. An agent that declares no
 * subject falls back to one shared key, so the original run-wide guard still
 * applies to it.
 *
 * The adjacency nudge fires exactly once per run (the caller records it
 * via `adjacencyNudged`) — flows that legitimately need several
 * sequential, answer-dependent asks about one subject then proceed up to
 * `maxQuestions`. Without the flag the rejected call would never advance the
 * counter and every later call would be rejected, making caps above the
 * threshold unreachable.
 *
 * `maxQuestions` is checked first and is never per-subject, so subjects can
 * never widen the per-run budget.
 */
export function evaluateAskCap({
  callCount,
  maxQuestions,
  subject,
  subjectRunLength,
  adjacencyNudged = false,
}: AskCapInput): AskCapDecision {
  if (callCount >= maxQuestions) {
    return {
      kind: 'capped',
      reason: 'max_questions',
      subject,
      subjectRunLength,
      message: `Error: wizard_ask cap reached (${maxQuestions} calls in this run). Proceed with sensible defaults using the answers you already have, or emit [ABORT] requirements-incomplete.`,
    };
  }
  if (!adjacencyNudged && subjectRunLength >= ASK_BATCH_THRESHOLD) {
    const subjectNote =
      subject === ASK_SUBJECT_UNSPECIFIED
        ? 'they all declared no `subject`, so they count as one subject'
        : `they all used subject "${subject}"`;
    return {
      kind: 'capped',
      reason: 'adjacency',
      subject,
      subjectRunLength,
      message:
        `Not an error — this ask was not sent (a one-time nudge). ` +
        `You have sent ${subjectRunLength} wizard_ask calls in a row about the same subject (${subjectNote}). ` +
        `Batch every question you still need for that subject into one call (up to ${ASK_MAX_QUESTIONS_PER_CALL} questions) and send wizard_ask again now. ` +
        `If your next questions are about something else — another data-warehouse source, another integration step — ` +
        `set a different \`subject\` on the call. Adjacency is counted per subject, so one call per source is never blocked, ` +
        `and you must not try to squeeze several sources into one ${ASK_MAX_QUESTIONS_PER_CALL}-question call. ` +
        `Either way the next call is sent. Do not abandon the task, and do not fall back to browser setup because of this message.`,
    };
  }
  return { kind: 'ok' };
}

/**
 * Per-run `wizard_ask` call accounting: the total cap plus the per-subject
 * adjacency run. Both harness facades drive one of these instead of holding
 * their own counters, so the cap, the nudge and the cancellation refund
 * cannot drift between the MCP server and the pi-native tools.
 */
export type AskAccounting = {
  /**
   * Decide whether the upcoming call may go through. Records the one-time
   * adjacency nudge as a side effect, so a nudged call is never nudged twice.
   */
  evaluate(subject?: string): AskCapDecision;
  /** Record a call that was sent to the user. */
  record(subject?: string): void;
  /**
   * Refund a call that never produced an answer — cancelled, timed out, or
   * failed in the bridge. Rolls back the total *and* the subject run, so a
   * declined ask costs the agent nothing on either cap.
   */
  refund(subject?: string): void;
  /** Current state, for analytics and tests. */
  snapshot(): {
    callCount: number;
    subject: string;
    subjectRunLength: number;
    adjacencyNudged: boolean;
  };
};

export function createAskAccounting(maxQuestions: number): AskAccounting {
  let callCount = 0;
  let currentSubject = ASK_SUBJECT_UNSPECIFIED;
  let subjectRunLength = 0;
  let adjacencyNudged = false;

  return {
    evaluate(subject) {
      const key = normaliseAskSubject(subject);
      const decision = evaluateAskCap({
        callCount,
        maxQuestions,
        subject: key,
        subjectRunLength: key === currentSubject ? subjectRunLength : 0,
        adjacencyNudged,
      });
      if (decision.kind === 'capped' && decision.reason === 'adjacency') {
        adjacencyNudged = true;
      }
      return decision;
    },
    record(subject) {
      const key = normaliseAskSubject(subject);
      callCount += 1;
      subjectRunLength = key === currentSubject ? subjectRunLength + 1 : 1;
      currentSubject = key;
    },
    refund(subject) {
      const key = normaliseAskSubject(subject);
      callCount = Math.max(0, callCount - 1);
      if (key === currentSubject) {
        subjectRunLength = Math.max(0, subjectRunLength - 1);
      }
    },
    snapshot: () => ({
      callCount,
      subject: currentSubject,
      subjectRunLength,
      adjacencyNudged,
    }),
  };
}

// ---------------------------------------------------------------------------
// Env file helpers
// ---------------------------------------------------------------------------

export const ENV_FILE_PATH_DESCRIPTION =
  'Path to the .env file, relative to the wizard working directory. Pass ".env" for a file in that directory, or include the selected subproject path (for example, "packages/app/.env") for a nested project. Never prefix it with the wizard working directory\'s path inside an ancestor repository.';

/** Shared `check_env_keys` tool description — both facades declare the same contract. */
export const CHECK_ENV_KEYS_DESCRIPTION =
  'Check which environment variable keys the project already sets, and in which file. By default it scans the .env files in the project (including .env.local and nested ones such as apps/api/.env, but not ones inside dependency or hidden directories), so it agrees with the source detection the wizard reports. Returns, per key, { "status": "present" | "missing", "foundIn": [file paths] }. "present" means a real env file sets the key; a key found only in a committed template (.env.example, .env.sample, .env.template, .env.dist) is "missing", because a template documents a key rather than setting it — so "missing" with a non-empty "foundIn" means the project expects this key and you still need to collect it. A template listed in "foundIn" is NEVER a write target: it is committed to the repository, so writing a real credential there would publish it. Write to .env or .env.local instead. Key NAMES and file paths only — it never reads or reveals a value.';

/**
 * `filePath` on `check_env_keys` is optional — omitting it scans the whole
 * project, which is what makes the tool agree with the wizard's own detector.
 */
export const CHECK_ENV_KEYS_FILE_PATH_DESCRIPTION =
  'Optional. Omit it to scan the project\'s .env files (the default, and what you want in a monorepo or when the keys may live in .env.local). Pass a single path, relative to the wizard working directory, only to restrict the check to that one file — for example ".env" or "packages/app/.env". Never prefix it with the wizard working directory\'s path inside an ancestor repository.';

/**
 * Resolve filePath relative to workingDirectory, rejecting path traversal.
 */
export function resolveEnvPath(
  workingDirectory: string,
  filePath: string,
): string {
  // Canonicalize first: a trailing-slash or relative root fails the prefix check for every path.
  const root = path.resolve(workingDirectory);
  const resolved = path.resolve(root, filePath);
  if (!isInsideDirectory(root, resolved)) throw traversalError(filePath, root);
  return resolved;
}

/**
 * `resolveEnvPath` for a write: the file's real location, or undefined when a
 * link takes it outside the project root (workingDirectory outside a repo).
 */
export function resolveEnvWritePath(
  workingDirectory: string,
  filePath: string,
): string | undefined {
  return boundedRealPath(
    workingDirectory,
    resolveEnvPath(workingDirectory, filePath),
  );
}

/** Real location of an absolute path, or undefined when it lies outside the project root. */
function boundedRealPath(
  workingDirectory: string,
  absolutePath: string,
): string | undefined {
  const real = realpathOfLongestExisting(absolutePath);
  return isInsideDirectory(realProjectRoot(workingDirectory), real)
    ? real
    : undefined;
}

/** Real path of the project root: the outermost Git root at or above the working directory, else that directory. */
function realProjectRoot(workingDirectory: string): string {
  return realpathOfLongestExisting(
    projectRoot(workingDirectory) ?? path.resolve(workingDirectory),
  );
}

/** Where `set_env_values` may write, or the agent-facing skip note when the file or its `.gitignore` links out of the project. */
export type EnvWriteTarget =
  | { ok: true; path: string; gitignorePath: string; root: string }
  | { ok: false; message: string };

/** Shared by both facades. The `.gitignore` is the one beside the real file. The skip note names keys only, never values. */
export function resolveEnvWriteTarget(
  workingDirectory: string,
  filePath: string,
  keys: string[],
): EnvWriteTarget {
  const envPath = resolveEnvWritePath(workingDirectory, filePath);
  if (envPath === undefined) return skipEnvWrite(filePath, filePath, keys);
  // A secret in a file the project doesn't ignore gets committed, so a linked-out .gitignore skips the write too.
  const gitignorePath = boundedRealPath(
    workingDirectory,
    path.join(path.dirname(envPath), '.gitignore'),
  );
  if (gitignorePath === undefined) {
    return skipEnvWrite('.gitignore', filePath, keys);
  }
  return {
    ok: true,
    path: envPath,
    gitignorePath,
    root: realProjectRoot(workingDirectory),
  };
}

function skipEnvWrite(
  linkedOut: string,
  filePath: string,
  keys: string[],
): EnvWriteTarget {
  return {
    ok: false,
    message:
      `Skipped: "${linkedOut}" is a link to a file outside the project, so the wizard did not write ${filePath}. ` +
      `This is not an error, so carry on with the run. ` +
      `Tell the user to add these env var names to ${filePath} by hand: ${keys.join(
        ', ',
      )}. ` +
      `List it under the needs-attention block of your report.`,
  };
}

function traversalError(filePath: string, root: string): Error {
  return new Error(
    `Path traversal rejected: "${filePath}" resolves outside working directory "${root}"`,
  );
}

function isInsideDirectory(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(root + path.sep);
}

/** realpath, in its on-disk case, of the longest existing prefix plus the missing rest, following dangling links lexically. */
export function realpathOfLongestExisting(target: string, hops = 0): string {
  const missing: string[] = [];
  let head = target;
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(head), ...missing);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    if (fs.lstatSync(head, { throwIfNoEntry: false })?.isSymbolicLink()) {
      if (hops >= 40) throw new Error(`Too many links: ${target}`);
      const linked = path.resolve(path.dirname(head), fs.readlinkSync(head));
      return realpathOfLongestExisting(path.join(linked, ...missing), hops + 1);
    }
    const parent = path.dirname(head);
    if (parent === head) return target;
    missing.unshift(path.basename(head));
    head = parent;
  }
}

/** Ensure `gitignorePath` lists the env file's basename, creating the file when missing. */
export function ensureGitignoreCoverage(
  gitignorePath: string,
  envFileName: string,
): void {
  if (fs.existsSync(gitignorePath)) {
    const content = fs.readFileSync(gitignorePath, 'utf8');
    // Check if the file (or a glob covering it) is already listed
    if (content.split('\n').some((line) => line.trim() === envFileName)) {
      return;
    }
    const newContent = content.endsWith('\n')
      ? `${content}${envFileName}\n`
      : `${content}\n${envFileName}\n`;
    fs.writeFileSync(gitignorePath, newContent, 'utf8');
  } else {
    fs.writeFileSync(gitignorePath, `${envFileName}\n`, 'utf8');
  }
}

/**
 * Parse a .env file's content and return the set of defined key NAMES.
 * Delegates to the shared parser the warehouse detector uses, so the two
 * cannot disagree about what counts as a key (the `export KEY=` form used to
 * be a key to the detector and not to this tool).
 */
export function parseEnvKeys(content: string): Set<string> {
  return new Set(parseEnvKeyNames(content));
}

// ---------------------------------------------------------------------------
// check_env_keys
// ---------------------------------------------------------------------------

/** Whether a requested key is set, and which env files mention it. */
export interface EnvKeyPresence {
  /**
   * `present` only when a real env file sets the key. A key declared solely in
   * a committed template is `missing` — documented, not set.
   */
  status: 'present' | 'missing';
  /**
   * Project-relative paths of every `.env*` file that declares the key,
   * templates included. `missing` with a non-empty `foundIn` is the useful
   * case: the project expects this key and has not set it.
   *
   * A path here is evidence, not a write target. A template is committed, so
   * writing a credential into one publishes it — `set_env_values` should be
   * pointed at `.env`/`.env.local`.
   */
  foundIn: string[];
}

/**
 * Answer "which of these env keys does the project already define, and where".
 *
 * Shared by both tool facades (MCP and pi) so the answer cannot drift between
 * harnesses. Two modes:
 *  - `filePath` omitted (preferred): scan every `.env*` file in the project,
 *    within the same depth and size bounds the warehouse detector uses. This
 *    is what stops the tool reporting "missing" for a key the detector found
 *    in `apps/api/.env.local`.
 *  - `filePath` given: check that one file only — the original behaviour,
 *    kept for callers that already pass a path.
 *
 * In both modes `status` answers "is this key set?", which is not the same as
 * "does some file mention it": a committed template declares keys without
 * setting them, so it never makes a key `present`. `foundIn` still lists it.
 *
 * SECURITY: returns key NAMES and file paths only. A `.env` value is never
 * read into the result and never logged.
 */
export function checkEnvKeys(
  workingDirectory: string,
  keys: string[],
  filePath?: string,
): Record<string, EnvKeyPresence> {
  // A model that fills in every argument sends "" for the omitted path.
  const locations = filePath
    ? readSingleEnvFile(workingDirectory, filePath)
    : collectProjectEnvKeys(workingDirectory);

  // Key names only — never the values, and never the file contents.
  logToFile(
    `check_env_keys: ${
      filePath
        ? resolveEnvPath(workingDirectory, filePath)
        : `project scan of ${workingDirectory}`
    }, keys: ${keys.join(', ')}`,
  );

  const results: Record<string, EnvKeyPresence> = {};
  for (const key of keys) {
    const definitions = locations.get(key) ?? [];
    results[key] = {
      // A template declares a key; it does not set one. Counting
      // `.env.example` as "present" would tell the agent the credential is
      // already configured and stop it collecting one — the same failure as
      // the "missing" answer this tool was fixed to stop giving, inverted.
      // Nearly every project has a template, so this is the common case.
      status: definitions.some((d) => !d.template) ? 'present' : 'missing',
      foundIn: definitions.map((d) => d.file),
    };
  }
  return results;
}

/**
 * The single-file arm of `checkEnvKeys`, shaped like the project scan so the
 * caller handles one type. Reads through `readProjectFile`, which returns null
 * for a missing file, an oversized file, or a `.env` that is a DIRECTORY —
 * the last of which used to crash the tool with EISDIR.
 */
function readSingleEnvFile(
  workingDirectory: string,
  filePath: string,
): EnvKeyLocations {
  const resolved = resolveEnvPath(workingDirectory, filePath);
  const content = readProjectFile(resolved);
  const locations: EnvKeyLocations = new Map();
  if (content === null) return locations;

  const definition: EnvKeyDefinition = {
    file: toPromptSafeRelativePath(workingDirectory, resolved),
    // The template rule holds however the file was reached, so `status` means
    // one thing in both modes. `foundIn` still names the file, so an explicit
    // check of a template is answered rather than silently empty.
    template: isTemplateEnvFileName(path.basename(resolved)),
  };
  for (const key of parseEnvKeyNames(content)) {
    if (!locations.has(key)) locations.set(key, [definition]);
  }
  return locations;
}

/**
 * `set_env_values`' refusal for a committed template file, or null when the
 * path is an ordinary env file. Shared by both facades so the two cannot
 * disagree about what is a legal destination.
 *
 * `check_env_keys` hands the agent file paths now, and a template is one of
 * them — so the tool that resolves secret refs must not accept one as a
 * target. A template is committed, so a credential written there is published,
 * and the `ensureGitignoreCoverage` that follows the write does not save it:
 * adding an already-tracked file to `.gitignore` changes nothing.
 *
 * Nothing legitimate is lost. No wizard code path writes a template, and the
 * agent's Read/Write gate deliberately lets it edit one directly — so
 * documenting a key name keeps its route, and this one stays for credentials.
 */
export function templateEnvWriteRefusal(resolvedPath: string): string | null {
  const name = path.basename(resolvedPath);
  // Lowercase, because APFS and NTFS open `.env.EXAMPLE` as `.env.example`.
  if (!isTemplateEnvFileName(name.toLowerCase())) return null;
  return (
    `Error: "${name}" is a committed template that documents key names, so it is not a valid target for set_env_values — ` +
    `a credential written there would be published with the repository. ` +
    `Write to .env or .env.local instead (it is created if missing). ` +
    `If you only mean to document the key name, edit the template directly.`
  );
}

/** Whole-word, so `NEXT_PUBLIC_POSTHOG_KEY` (`_` is a word character) does not count. */
const LEGACY_KEY_USE = /\bPOSTHOG_KEY\b/;

/** Files where a project reads or defines an env var: source, config, env, shell and build files. */
const LEGACY_KEY_SCAN_FILE =
  /^(\.env.*|Dockerfile.*|Makefile|Procfile|package\.json|app\.json|eas\.json|.*\.[cm]?[jt]sx?|.*\.(vue|svelte|astro|py|rb|php|go|rs|exs?|java|kts?|swift|dart|cs|ya?ml|toml|sh|bash|gradle|properties|xcconfig|plist))$/;

function projectReadsLegacyKey(workingDirectory: string): boolean {
  let found = false;
  walkProjectFiles(
    workingDirectory,
    (name, fullPath) => {
      if (found || !LEGACY_KEY_SCAN_FILE.test(name)) return;
      const content = readProjectFile(fullPath);
      if (content !== null && LEGACY_KEY_USE.test(content)) found = true;
    },
    6,
  );
  return found;
}

/**
 * `set_env_values`' refusal for the legacy `POSTHOG_KEY` name, or null. Shared
 * by both facades so the two cannot disagree about it.
 *
 * `POSTHOG_KEY` is the old name for the project token, so a new project gets
 * the canonical one (e.g. NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN). A project whose
 * code already reads `POSTHOG_KEY` keeps it: refusing there forces a rename of
 * working code, and every deploy step and CI secret that still passes the old
 * name then starts the app with an empty token.
 */
export function legacyKeyNameRefusal(
  workingDirectory: string,
  keys: readonly string[],
): string | null {
  const key = keys.find((k) => k.toUpperCase() === 'POSTHOG_KEY');
  if (!key || projectReadsLegacyKey(workingDirectory)) return null;
  return (
    `Error: "${key}" is not a valid PostHog env var name. Use the key name from your framework's integration guide (e.g. NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN). ` +
    `POSTHOG_KEY is accepted only when the project already reads it.`
  );
}

/**
 * Escape a key before it is interpolated into the match regex below. The key
 * comes from the agent, and a stray metacharacter would otherwise build a
 * pattern that matches an unrelated line — `A|B` turns `^(\s*A|B\s*=)` into
 * "any line starting with A", whose value the merge would then overwrite.
 */
function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Merge key-value pairs into existing .env content.
 * Updates existing keys in-place, appends new keys at the end.
 */
export function mergeEnvValues(
  content: string,
  values: Record<string, string>,
): string {
  let result = content;
  const updatedKeys = new Set<string>();

  for (const [key, value] of Object.entries(values)) {
    // Preserve the existing `KEY=` prefix exactly; only swap the value.
    //
    // The `export ` form counts as the same declaration. `check_env_keys`
    // reads it, so without this the reader reports a key present while the
    // writer fails to find the line and appends a second definition below it
    // — two declarations of one key, with the winner left to whichever dotenv
    // loader the app happens to use. Capturing the prefix in $1 keeps the
    // file's existing style on the way out.
    const regex = new RegExp(
      `^(\\s*(?:export\\s+)?${escapeRegExp(key)}\\s*=).*$`,
      'm',
    );
    if (regex.test(result)) {
      result = result.replace(regex, `$1${value}`);
      updatedKeys.add(key);
    }
  }

  const newKeys = Object.entries(values).filter(
    ([key]) => !updatedKeys.has(key),
  );
  if (newKeys.length > 0) {
    if (result.length > 0 && !result.endsWith('\n')) {
      result += '\n';
    }
    for (const [key, value] of newKeys) {
      result += `${key}=${value}\n`;
    }
  }

  return result;
}

// ---------------------------------------------------------------------------
// Secret-vault plumbing shared by the MCP server and the pi-native tools —
// one implementation so the vault contract cannot drift between harnesses.
// ---------------------------------------------------------------------------

/**
 * Swap sensitive text answers for opaque vault refs before they return to
 * the agent — the raw value never enters the LLM conversation. Cancelled
 * answers pass through as the sentinel, unvaulted.
 */
export function vaultSensitiveAnswers(
  questions: readonly { id: string; prompt: string; sensitive?: boolean }[],
  answers: Record<string, string | string[]>,
  vault: SecretVault,
): Record<string, string | string[] | { secretRef: string }> {
  const sensitiveById = new Map(
    questions.filter((q) => q.sensitive).map((q) => [q.id, q.prompt]),
  );
  const sanitised: Record<string, string | string[] | { secretRef: string }> =
    {};
  for (const [id, answer] of Object.entries(answers)) {
    const label = sensitiveById.get(id);
    if (
      label !== undefined &&
      typeof answer === 'string' &&
      answer !== CANCELLED_SENTINEL
    ) {
      const ref = vault.put(answer, { label, source: 'wizard_ask' });
      sanitised[id] = { secretRef: ref };
      logToFile(`wizard_ask: vaulted answer for "${id}" as ${ref}`);
    } else {
      sanitised[id] = answer;
    }
  }
  return sanitised;
}

/** Resolution of a values map that may carry `{secretRef}` entries. */
export type ResolvedEnvValues =
  | { ok: true; values: Record<string, string>; refKeys: string[] }
  | { ok: false; key: string; secretRef: string };

/**
 * Resolve `{secretRef}` entries host-side, so the value is written but never
 * returned to the agent. Callers format their own error envelope from the
 * failing key/ref.
 */
export function resolveEnvSecretRefs(
  values: Record<string, string | { secretRef: string }>,
  vault: SecretVault,
): ResolvedEnvValues {
  const resolved: Record<string, string> = {};
  const refKeys: string[] = [];
  for (const [key, val] of Object.entries(values)) {
    if (typeof val === 'string') {
      resolved[key] = val;
      continue;
    }
    const secret = vault.get(val.secretRef);
    if (secret === undefined) {
      return { ok: false, key, secretRef: val.secretRef };
    }
    resolved[key] = secret;
    refKeys.push(key);
  }
  return { ok: true, values: resolved, refKeys };
}

/** An env var name. Anything else could carry a second line, and so a second key, into the file. */
const ENV_KEY_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** One run's `set_env_values` state, shared by every tool set the run builds. */
export interface EnvWriteRun {
  /** The run's own project token, hosts and project ID: the only values written to an env file Git would commit. */
  publicValues: readonly string[];
  /** Real path → path as asked and project root, for each env file that received any other value. */
  secretFiles: Map<string, { asked: string; root: string }>;
}

/** A host or token as compared: `https://us.i.posthog.com/` is the run's `https://us.i.posthog.com`. */
const withoutTrailingSlash = (value: string) => value.replace(/\/+$/, '');

export function createEnvWriteRun(credentials?: {
  projectApiKey: string;
  projectId: number;
  host: { apiHost: string; appHost: string };
}): EnvWriteRun {
  return {
    publicValues: credentials
      ? [
          credentials.projectApiKey,
          String(credentials.projectId),
          credentials.host.apiHost,
          credentials.host.appHost,
        ].map(withoutTrailingSlash)
      : [],
    secretFiles: new Map(),
  };
}

/** Outcome of `set_env_values`: the agent-facing text, and whether it is an error. */
export interface SetEnvValuesResult {
  text: string;
  isError: boolean;
}

/**
 * `set_env_values`, the only tool that writes an env file. Shared by both facades.
 * The real file must sit inside the project root and carry a non-template `.env*` name.
 * A file Git would commit gets only the run's `publicValues`; a `secretRef` never counts as public.
 */
export function setEnvValues(
  workingDirectory: string,
  filePath: string,
  values: Record<string, string | { secretRef: string }>,
  vault: SecretVault,
  run: EnvWriteRun,
): SetEnvValuesResult {
  const fail = (text: string) => ({ text, isError: true });
  const keys = Object.keys(values);
  if (!keys.every((key) => ENV_KEY_NAME.test(key))) {
    return fail(
      'Error: an env var name may hold only letters, digits and underscores, and may not start with a digit. Nothing was written.',
    );
  }
  const keyRefusal = legacyKeyNameRefusal(workingDirectory, keys);
  if (keyRefusal) return fail(keyRefusal);
  const resolution = resolveEnvSecretRefs(values, vault);
  if (!resolution.ok) {
    return fail(
      `Error: secret reference "${resolution.secretRef}" for key "${resolution.key}" is not known to the vault. The ref may have expired, been minted in a different run, or been mistyped.`,
    );
  }

  const target = resolveEnvWriteTarget(workingDirectory, filePath, keys);
  if (!target.ok) {
    logToFile(`set_env_values: skipped linked target ${filePath}`);
    analytics.wizardCapture('set_env_values linked target skipped', {});
    return { text: target.message, isError: false };
  }
  const resolved = target.path;
  for (const name of [path.basename(filePath), path.basename(resolved)]) {
    const templateRefusal = templateEnvWriteRefusal(name);
    if (templateRefusal) {
      logToFile(`set_env_values: refused template target ${resolved}`);
      analytics.wizardCapture('set_env_values template target refused', {
        file_name: name,
      });
      return fail(templateRefusal);
    }
    if (!isEnvFileName(name)) {
      return fail(
        `Error: "${name}" is not an env file, so it is not a valid target for set_env_values. Write to .env or .env.local instead.`,
      );
    }
  }
  // Refusing to create parents catches an agent re-prefixing the working directory ("apps/web/.env" from apps/web).
  if (!fs.existsSync(path.dirname(resolved))) {
    analytics.wizardCapture('set_env_values parent dir missing', {
      platform: process.platform,
    });
    return fail(
      `Error: parent directory does not exist: "${path.dirname(
        filePath,
      )}". filePath is resolved against the wizard working directory — pass ".env" for a file there, or "<subproject>/.env" for an existing nested project.`,
    );
  }

  // The usual pass runs first, so a new env file is ignored before the check.
  ensureGitignoreCoverage(target.gitignorePath, path.basename(resolved));
  const secretKeys = keys.filter(
    (key) =>
      resolution.refKeys.includes(key) ||
      !run.publicValues.includes(withoutTrailingSlash(resolution.values[key])),
  );
  const withheld =
    secretKeys.length === 0 || isKeptOutOfGit(target.root, resolved)
      ? []
      : secretKeys;
  const written = Object.fromEntries(
    Object.entries(resolution.values).filter(
      ([key]) => !withheld.includes(key),
    ),
  );
  logToFile(
    `set_env_values: ${resolved}, keys: ${Object.keys(written).join(', ')}${
      withheld.length > 0 ? ` (withheld: ${withheld.join(', ')})` : ''
    }`,
  );

  if (Object.keys(written).length > 0) {
    const existing = fs.existsSync(resolved)
      ? fs.readFileSync(resolved, 'utf8')
      : '';
    try {
      writeFileAtomic(resolved, mergeEnvValues(existing, written));
    } catch (error) {
      if (!(error instanceof NotRegularFileError)) throw error;
      return fail(
        `Error: ${filePath} is not a regular file, so set_env_values did not write it.`,
      );
    }
    // Checked again when the run ends, in case Git stops ignoring the file.
    if (secretKeys.length > withheld.length) {
      run.secretFiles.set(resolved, { asked: filePath, root: target.root });
    }
  }

  const summary = `Updated ${
    Object.keys(written).length
  } key(s) in ${filePath}.`;
  if (withheld.length === 0) return { text: summary, isError: false };
  const skipped = withheld.join(', ');
  return {
    text:
      `${summary} Skipped ${skipped}: Git doesn't ignore ${filePath}, so only this run's project token, host and project ID are written there. ` +
      `Open the run report, right under the H1, with a \`> ⚠️ **${NEEDS_ATTENTION_HEADING}**\` block containing this bullet: ` +
      `"Add ${skipped} to ${filePath} by hand. The wizard didn't write it because Git doesn't ignore that file."`,
    isError: false,
  };
}

/**
 * Whether Git leaves the file at real path `p` out of a commit. Asked from the project root,
 * where a `.git` planted beside the file changes nothing, and from the file's folder, where a repo nested in the project answers.
 */
function isKeptOutOfGit(root: string, p: string): boolean {
  const dir = path.dirname(p);
  const views = [
    gitView(root, path.relative(root, p).split(path.sep).join('/')),
    ...(dir === root ? [] : [gitView(dir, path.basename(p))]),
  ].filter((view) => view !== 'no repo');
  // No view found a repo. That is proof of none only without a `.git` entry, which a broken one still is.
  if (views.length === 0) return !hasGitEntryAtOrAbove(dir);
  return views.every((view) => view === 'kept out');
}

/** What the repo around `cwd` does with `file`: `kept out` when ignored and untracked, `no repo` on Git's exit 128. */
function gitView(
  cwd: string,
  file: string,
): 'kept out' | 'commits' | 'no repo' {
  const git = (...args: string[]) =>
    spawnSync('git', args, { cwd, stdio: 'ignore', timeout: 10_000 }).status;
  const ignored = git('check-ignore', '-q', '--', file);
  if (ignored === 128) return 'no repo';
  // `check-ignore` passes a tracked file asked for in another case, so ask the index, case ignored.
  return ignored === 0 &&
    git('ls-files', '--error-unmatch', '--', `:(icase)${file}`) === 1
    ? 'kept out'
    : 'commits';
}

function hasGitEntryAtOrAbove(dir: string): boolean {
  for (let current = dir; ; current = path.dirname(current)) {
    if (fs.lstatSync(path.join(current, '.git'), { throwIfNoEntry: false })) {
      return true;
    }
    if (path.dirname(current) === current) return false;
  }
}

/** The env files, as asked for, that hold a secret this run wrote and that Git no longer keeps out of a commit. */
export function exposedSecretFiles(run: EnvWriteRun): string[] {
  return [...run.secretFiles]
    .filter(
      ([real, { root }]) => fs.existsSync(real) && !isKeptOutOfGit(root, real),
    )
    .map(([, { asked }]) => asked);
}

// ---------------------------------------------------------------------------
// Audit ledger helpers
// ---------------------------------------------------------------------------

export const AUDIT_STATUSES: readonly AuditStatus[] = [
  'pending',
  'pass',
  'error',
  'warning',
  'suggestion',
];

/** Atomically write the audit ledger. Thin typed wrapper over writeJsonAtomic. */
export function writeLedgerAtomic(
  targetPath: string,
  checks: AuditCheck[],
): void {
  writeJsonAtomic(targetPath, checks);
}

/**
 * Apply a batch of patches to the ledger by id. Returns the new array and the
 * list of update ids that didn't match any existing check.
 */
export function applyAuditUpdates(
  current: AuditCheck[],
  updates: Array<{
    id: string;
    status: AuditStatus;
    file?: string;
    details?: string;
  }>,
): { next: AuditCheck[]; unknown: string[] } {
  const byId = new Map(current.map((c) => [c.id, c]));
  const unknown: string[] = [];

  for (const u of updates) {
    const existing = byId.get(u.id);
    if (!existing) {
      unknown.push(u.id);
      continue;
    }
    byId.set(u.id, {
      ...existing,
      status: u.status,
      ...(u.file !== undefined ? { file: u.file } : {}),
      ...(u.details !== undefined ? { details: u.details } : {}),
    });
  }

  return {
    next: current.map((c) => byId.get(c.id) ?? c),
    unknown,
  };
}

/**
 * Append new checks to a seeded ledger. Duplicate ids are reported without
 * mutating the current ledger, including duplicates inside the additions.
 */
function applyAuditAdditions(
  current: AuditCheck[],
  additions: AuditCheck[],
): { next: AuditCheck[]; duplicates: string[] } {
  const existingIds = new Set(current.map((c) => c.id));
  const additionIds = new Set<string>();
  const duplicates: string[] = [];

  for (const check of additions) {
    if (existingIds.has(check.id) || additionIds.has(check.id)) {
      duplicates.push(check.id);
      continue;
    }
    additionIds.add(check.id);
  }

  if (duplicates.length > 0) {
    return { next: current, duplicates };
  }

  return { next: [...current, ...additions], duplicates: [] };
}

export function readLedger(targetPath: string): AuditCheck[] {
  if (!fs.existsSync(targetPath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
    return coerceAuditChecks(parsed);
  } catch {
    return [];
  }
}

export type AppendAuditChecksResult =
  | { ok: true; added: number }
  | { ok: false; reason: 'missing-ledger' }
  | { ok: false; reason: 'duplicate-ids'; ids: string[] };

// Shared by both facades (MCP server, pi native tools) so neither can drift.
export const AUDIT_SEED_CHECKS_DESCRIPTION =
  'Seed the audit ledger at .posthog-audit-checks.json with the full set of pending checks. Call this once at the start of the audit. Atomically replaces any existing ledger.';
export const AUDIT_SEED_CHECKS_PARAM_DESCRIPTION =
  'Full pending checklist to write to the ledger';
export const AUDIT_ADD_CHECKS_DESCRIPTION =
  'Append one or more pending checks to the existing audit ledger at .posthog-audit-checks.json. Call audit_seed_checks first. Atomically rejects duplicate ids without changing the ledger.';
export const AUDIT_ADD_CHECKS_PARAM_DESCRIPTION =
  'Additional checks to append to the existing ledger';
export const AUDIT_RESOLVE_CHECKS_DESCRIPTION =
  "Resolve one or more audit checks by id. Patches each entry's status (and optional file/details) and writes the ledger back atomically. Concurrent calls serialize.";
export const AUDIT_RESOLVE_CHECKS_PARAM_DESCRIPTION =
  'Patches to apply, keyed by check id';

/** Outcome of a ledger mutation, with the agent-facing message. */
export interface AuditLedgerResult {
  ok: boolean;
  message: string;
}

/** The three ledger mutations. The caller owns serialization (a mutex). */
export function seedAuditChecks(
  targetPath: string,
  checks: AuditCheck[],
): AuditLedgerResult {
  writeLedgerAtomic(targetPath, checks);
  return { ok: true, message: `Seeded ${checks.length} audit checks.` };
}

export function addAuditChecks(
  targetPath: string,
  checks: AuditCheck[],
): AuditLedgerResult {
  const result = appendAuditChecksToLedger(targetPath, checks);
  if (result.ok) {
    return { ok: true, message: `Added ${result.added} audit check(s).` };
  }
  if (result.reason === 'missing-ledger') {
    return {
      ok: false,
      message:
        'Error: audit ledger does not exist. Run audit_seed_checks first.',
    };
  }
  return {
    ok: false,
    message: `Error: duplicate check id(s): ${result.ids.join(
      ', ',
    )}. Check ids must be unique.`,
  };
}

export function resolveAuditChecks(
  targetPath: string,
  updates: Array<{
    id: string;
    status: AuditStatus;
    file?: string;
    details?: string;
  }>,
): AuditLedgerResult {
  const { next, unknown } = applyAuditUpdates(readLedger(targetPath), updates);
  if (unknown.length > 0) {
    return {
      ok: false,
      message: `Error: unknown check id(s): ${unknown.join(
        ', ',
      )}. Run audit_seed_checks first or check the id.`,
    };
  }
  writeLedgerAtomic(targetPath, next);
  return { ok: true, message: `Resolved ${updates.length} check(s).` };
}

export function appendAuditChecksToLedger(
  targetPath: string,
  additions: AuditCheck[],
): AppendAuditChecksResult {
  if (!fs.existsSync(targetPath)) {
    return { ok: false, reason: 'missing-ledger' };
  }

  const current = readLedger(targetPath);
  const { next, duplicates } = applyAuditAdditions(current, additions);
  if (duplicates.length > 0) {
    return { ok: false, reason: 'duplicate-ids', ids: duplicates };
  }

  writeLedgerAtomic(targetPath, next);
  return { ok: true, added: additions.length };
}

export const SERVER_NAME = 'wizard-tools';

/** Tool names exposed by the wizard-tools server, keyed for selective use. */
// SDK expects MCP tool names in allowedTools/disallowedTools to be the
// fully-qualified `mcp__<server>__<tool>` form (sdk.d.ts: "Fully-qualified
// MCP tool name, e.g. mcp__server__tool_name."). The colon form silently
// fails to match, which made every program's `disallowedTools` entry a no-op.
export const WIZARD_TOOL_NAMES = {
  checkEnvKeys: `mcp__${SERVER_NAME}__check_env_keys`,
  setEnvValues: `mcp__${SERVER_NAME}__set_env_values`,
  detectPackageManager: `mcp__${SERVER_NAME}__detect_package_manager`,
  loadSkillMenu: `mcp__${SERVER_NAME}__load_skill_menu`,
  installSkill: `mcp__${SERVER_NAME}__install_skill`,
  auditSeedChecks: `mcp__${SERVER_NAME}__audit_seed_checks`,
  auditAddChecks: `mcp__${SERVER_NAME}__audit_add_checks`,
  auditResolveChecks: `mcp__${SERVER_NAME}__audit_resolve_checks`,
  wizardAsk: `mcp__${SERVER_NAME}__wizard_ask`,
  publishHandoff: `mcp__${SERVER_NAME}__publish_handoff`,
  publishProgramResult: `mcp__${SERVER_NAME}__publish_program_result`,
  enqueueTask: `mcp__${SERVER_NAME}__enqueue_task`,
  completeTask: `mcp__${SERVER_NAME}__complete_task`,
  readHandoffs: `mcp__${SERVER_NAME}__read_handoffs`,
} as const;

// ---------------------------------------------------------------------------
// Test-only exports
// ---------------------------------------------------------------------------

export const __test = {
  writeLedgerAtomic,
  readLedger,
  applyAuditAdditions,
  appendAuditChecksToLedger,
  applyAuditUpdates,
  makeMutex,
  AUDIT_CHECKS_FILE,
};
