/**
 * Fail-closed security for the pi backend (#525). pi has no built-in
 * permission layer, so we attach an extension that intercepts every tool call
 * — built-in (bash/read/edit/write/grep) AND custom — through pi's `tool_call`
 * hook and reuses the shared tool policy: `wizardCanUseTool` (the bash fence,
 * whose one `rm` rule is project-scoped, + .env fencing) plus the YARA
 * pre-scan. A `tool_result` hook
 * post-scans output. Both fail closed: a scanner error blocks, and a critical
 * post-scan violation latches so every subsequent tool call is blocked and the
 * run terminates as a YARA violation.
 *
 * Scanning runs through @posthog/warlock via yara-hooks' `scanAndTriage` — the
 * same engine, rules, chunking, and LLM triage policy as the anthropic
 * harness. pi handlers are async (pi's ExtensionHandler accepts promises), so
 * the WASM scan awaits inline.
 *
 * This is the one fence. Subagents run their own pi session with its subagent
 * gate installed (see subagent.ts): the same fence and state, with no `rm`.
 */

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { ScanMatch } from '@posthog/warlock';
import {
  TRIAGE_CAP_MESSAGE,
  triageBudgetSpent,
  type TriageProvider,
} from '@agent/triage-classifier';
import { wizardCanUseTool } from '@agent/tool-policy';
import { POSTHOG_MCP_TOOL } from '../../../agent-prompt-loader';
import {
  SUBAGENT_POSTHOG_TOOL,
  posthogDeniedToolReason,
  posthogExecBlockReason,
  posthogToolNotAllowed,
  publishesProjectText,
  type PostHogToolDenyRule,
} from '../../../posthog-tool-policy';
import {
  createRepeatBlockTracker,
  isWizardDocumentationPath,
  recordExternalScan,
  repeatBlockReason,
  scanAndTriage,
  splitUnreviewed,
  type RepeatBlockTracker,
} from '../../../yara-hooks';
import {
  publishBlockingMatch,
  flattenJsonForScan,
  scanVerdict,
  type ScanContext,
} from '../../../yara-policy';
import {
  resolveAskQuestionKinds,
  type AskQuestionKind,
} from '../../../tools/tools';
import { isOnAppHost } from '@shared/host-resolution';
import { logToFile } from '@utils/debug';
import { analytics } from '@utils/analytics';
import { mergeGrepExcludeGlob } from '@utils/env-scan';

/** warlock ScanMatch → the report shape `recordExternalScan` expects. */
function toReportViolation(m: ScanMatch) {
  return {
    rule: m.rule,
    severity: m.metadata.severity ?? 'unknown',
    category: m.metadata.category ?? 'unknown',
    description: m.metadata.description ?? '',
  };
}

/** Runaway backstop: hard cap on tool calls per (sub)agent session. */
export const MAX_TOOL_CALLS = 250;

const DEFAULT_GREP_EXCLUDES: readonly string[] = [
  '**/.[eE][nN][vV]*',
  '**/.[cC][lL][aA][uU][dD][eE]/[sS][eE][tT][tT][iI][nN][gG][sS].[jJ][sS][oO][nN]',
  '**/.[cC][lL][aA][uU][dD][eE]/[sS][eE][tT][tT][iI][nN][gG][sS].[lL][oO][cC][aA][lL].[jJ][sS][oO][nN]',
  '**/.[cC][lL][aA][uU][dD][eE]/[sS][eE][tT][tT][iI][nN][gG][sS]',
];

/**
 * Passive telemetry for an unfixed upstream failure: gpt-5.x streaming with
 * tools leaks its function-call grammar into string values, and the leak lands
 * on disk (run 9704a73e shipped `…functions.complete_task (commentary…` plus a
 * DEL byte inside a customer's global-error.tsx). Observe-only — never blocks.
 * Prior art: https://github.com/BerriAI/litellm/issues/14260 (closed stale),
 * https://community.openai.com/t/1386422 (gpt-5.6-luna, no fix).
 */
const TRANSPORT_LEAK_PATTERNS: readonly { pattern: RegExp; label: string }[] = [
  // The litellm#14260 signature, scoped to the wizard's own tool names — a
  // generic `functions.*` would false-positive on real code (Firebase).
  {
    pattern: /functions\.(?:complete_task|enqueue_task|read_handoffs)/,
    label: 'leaked tool-call tokens',
  },
  {
    pattern: /<\|(?:channel|constrain|message|call|end|start|return)\|>/,
    label: 'leaked channel markers',
  },
  // C0 controls and DEL minus tab/newline/CR — never valid in source text.
  // eslint-disable-next-line no-control-regex
  { pattern: /[\0-\x08\x0B\f\x0E-\x1F\x7F]/, label: 'control characters' },
];

/** Capture one event per leaking write/edit: which pattern fired and where it sat — no matched text, ever. */
export function observeTransportLeak(tool: string, content: string): void {
  for (const { pattern, label } of TRANSPORT_LEAK_PATTERNS) {
    const match = pattern.exec(content);
    if (!match) continue;
    analytics.wizardCapture('file content leak observed', {
      tool,
      leak: label,
      leak_offset: match.index,
      content_length: content.length,
      // End-of-string leaks are the upstream decoder signature.
      at_end: content.length - match.index < 80,
    });
    logToFile(
      `[transport-leak] observed ${tool}: ${label} at ${match.index}/${content.length}`,
    );
    return;
  }
}

export const READ_ONLY_PI_TOOLS: ReadonlySet<string> = new Set([
  'read',
  'grep',
  'find',
  'ls',
]);

export interface ToolGateContext {
  signal?: AbortSignal;
  readOnly?: boolean;
  disallowedTools?: readonly string[];
  /** When set, the agent may `call` only these PostHog MCP tools. */
  posthogTools?: readonly string[];
  /** PostHog MCP tools the agent may never `call`. Use it when the program has no `posthogTools` list. */
  deniedPosthogTools?: PostHogToolDenyRule;
  refuseTextAsks?: boolean;
  /** True while a wizard_ask overlay is open (interactive); blocks Write/Edit. */
  getWizardAskPending?: () => boolean;
  /** Scan-triage classifier, resolved once in bootstrap. Absent → every flagged match is acted on. */
  triageProvider?: TriageProvider;
  /**
   * Per-run tracker of YARA-blocked payloads. When the agent retries content
   * that was already blocked, the block reason escalates ("change the code,
   * not the retry" → "report it and move on"). The extension wires one in;
   * absent (tests calling `evaluateToolCall` directly) every block reads as
   * a first attempt.
   */
  repeatTracker?: RepeatBlockTracker;
  /** Project root; rm is only allowed for files resolving strictly inside it. */
  workingDirectory?: string;
  /** The run's PostHog app: the only host an ask's link or `hog auth login --host` may name. */
  appHost?: string;
  /** The machine hog's absolute path, the only way bash may run hog. */
  hogPath?: () => string | null;
}

export interface GateDecision {
  block: boolean;
  reason?: string;
  /** End the run, don't just refuse the call. Set when a blocked publish_handoff would otherwise leave no report. */
  terminate?: boolean;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

// The pi-mcp-adapter proxy tool, registered when `posthog_exec` fails to resolve; it can call any MCP tool.
const MCP_PROXY_TOOL = 'mcp';

/** Why a PostHog MCP call is refused under the program's allowlist or denylist, or undefined. */
function posthogToolBlock(
  toolName: string,
  input: Record<string, unknown>,
  ctx: ToolGateContext,
): string | undefined {
  const { posthogTools: allowed, deniedPosthogTools: denyRule } = ctx;
  const isSubagentCall = toolName === SUBAGENT_POSTHOG_TOOL;
  const reachesPosthog =
    isSubagentCall ||
    toolName === MCP_PROXY_TOOL ||
    toolName.startsWith('posthog_');
  if (!reachesPosthog) return undefined;
  const deniedReason =
    denyRule && posthogDeniedToolReason(toolName, input, denyRule);
  if (deniedReason || !allowed) return deniedReason;
  if (toolName === POSTHOG_MCP_TOOL)
    return posthogExecBlockReason(input, allowed);
  if (isSubagentCall && allowed.includes(str(input.tool))) return undefined;
  return posthogToolNotAllowed(isSubagentCall ? str(input.tool) : toolName);
}

const TEXT_ASK_REFUSAL =
  'This run takes no typed answers through wizard_ask. Ask only single or multi choice questions.';

function asksForText(
  toolName: string,
  input: Record<string, unknown>,
): boolean {
  if (toolName !== 'wizard_ask') return false;
  const questions = Array.isArray(input.questions)
    ? (input.questions as { kind?: AskQuestionKind; options?: unknown[] }[])
    : [];
  return resolveAskQuestionKinds(questions).some(
    (question) => question.kind === 'text',
  );
}

const LINK_RUN_AT_EVERY_START = /(?=([a-z][a-z0-9+.-]*:\/\/\S*))/gi;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}>'"]+$/;
const SCHEME_CHARACTER = /[a-z0-9+.-]/i;
const WEB_SCHEME = /^https?:/i;

function stringsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) return value.flatMap(stringsIn);
  if (value && typeof value === 'object')
    return Object.values(value).flatMap(stringsIn);
  return [];
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).host;
  } catch {
    return undefined;
  }
}

function askLinkOffHost(
  toolName: string,
  input: Record<string, unknown>,
  appHost: string | undefined,
): string | undefined {
  if (toolName !== 'wizard_ask') return undefined;
  const links = stringsIn(input).flatMap((text) =>
    [...text.matchAll(LINK_RUN_AT_EVERY_START)].map(({ 1: link, index }) => ({
      link: link.replace(TRAILING_PUNCTUATION, ''),
      startsInsideScheme:
        SCHEME_CHARACTER.test(text.charAt(index - 1)) && !WEB_SCHEME.test(link),
    })),
  );
  return links.find(
    ({ link, startsInsideScheme }) =>
      !appHost ||
      (startsInsideScheme
        ? hostOf(link) !== hostOf(appHost)
        : !isOnAppHost(link, appHost)),
  )?.link;
}

/** A pi tool path as pi opens it: its `resolveToCwd` strips a leading `@` and decodes `file://`. */
function piToolPath(v: unknown): string {
  const raw = str(v);
  const p = raw.startsWith('@') ? raw.slice(1) : raw;
  if (!p.startsWith('file://')) return p;
  try {
    return fileURLToPath(p);
  } catch {
    return p; // pi fails to open it too
  }
}

// Shell metacharacters that chain, substitute, or redirect. A command carrying
// any of these is more than one action, so we never treat it as a plain `rm`.
const SHELL_OPERATORS = /[;&|`$(){}<>\n'"\\]/;

/** True when a target resolves to a file strictly inside the project root. */
function isDeletableProjectFile(
  target: string,
  root: string,
  p: typeof path,
): boolean {
  if (target.startsWith('-')) return false; // a flag, not a file
  if (/[*?[\]~]/.test(target)) return false; // glob / home expansion
  if (p.basename(target).startsWith('.env')) return false; // secrets

  const canonicalRoot = p.resolve(root);
  const resolved = p.resolve(canonicalRoot, target);
  return (
    resolved !== canonicalRoot && resolved.startsWith(canonicalRoot + p.sep)
  );
}

/**
 * A plain `rm [-f] <file...>` whose every target is a file inside the project
 * root — the deletion shape the anthropic arm permits (there bash isn't
 * allowlisted; the shared YARA destructive-delete rules catch the dangerous
 * forms). pi rescues the same shape so the fall-through YARA scan can judge
 * it, but refuses any shell operator so it can't smuggle a second command.
 * Path checks run through the host's `path` (win32 on Windows, posix elsewhere);
 * pi always executes commands via a POSIX bash, so targets use forward slashes.
 */
export function isScopedFileRemoval(
  command: string,
  rawRoot: string | undefined,
  p: typeof path = path,
): boolean {
  if (!rawRoot) return false; // no root to contain against → never rescue
  const root = p.resolve(rawRoot);
  const trimmed = command.trim();
  if (SHELL_OPERATORS.test(trimmed)) return false;

  const [executable, ...args] = trimmed.split(/\s+/);
  if (executable !== 'rm') return false;

  if (args[0] === '-f') args.shift();
  if (args.length === 0) return false;

  return args.every((arg) => isDeletableProjectFile(arg, root, p));
}

/** A write that removes more than this fraction of an existing file's
 * non-whitespace content reads as a destructive whole-file rewrite. */
const OVERWRITE_SHRINK_LIMIT = 0.3;

/** Existing files below this many non-whitespace chars are stubs; replacing one
 * wholesale is legitimate, so the shrink guard leaves them alone. */
const OVERWRITE_MIN_CHARS = 400;

const nonWhitespaceLength = (s: string): number => s.replace(/\s+/g, '').length;

/**
 * Refuse a write that replaces an existing file with far less content than it
 * held, steering the agent back to targeted edits. Prior art — the destructive
 * whole-file rewrite is a known model failure that targeted-edit formats exist to
 * prevent: Aider's search/replace and unified-diff, OpenAI's apply_patch,
 * Anthropic's str_replace with replace_all; pi's edit tool has no replace_all, so
 * a rejected scoped edit can fall back to a lossy full write. Additive by design:
 * the wizard only adds instrumentation, so a large shrink is the rewrite, not intent.
 */
export function overwriteShrinkReason(
  existing: string,
  next: string,
): string | undefined {
  const before = nonWhitespaceLength(existing);
  if (before < OVERWRITE_MIN_CHARS) return undefined;
  const after = nonWhitespaceLength(next);
  if (after >= before * (1 - OVERWRITE_SHRINK_LIMIT)) return undefined;
  const removed = Math.round((1 - after / before) * 100);
  return `This write replaces an existing file and removes ~${removed}% of its content. Make targeted edits instead of rewriting the whole file; only write a file in full when creating it.`;
}

/**
 * Read the file a write would replace and flag a destructive shrink. A path that
 * does not exist yet is a new file, so it never triggers; with no project root to
 * resolve against (unit tests calling `evaluateToolCall` bare), it stays inert.
 */
async function overwriteShrinkBlock(
  input: Record<string, unknown>,
  workingDirectory: string | undefined,
): Promise<string | undefined> {
  const target = piToolPath(input.path);
  if (!workingDirectory || !target) return undefined;
  let existing: string;
  try {
    existing = await fs.promises.readFile(
      path.resolve(workingDirectory, target),
      'utf8',
    );
  } catch {
    return undefined; // new file (ENOENT) or unreadable — nothing to preserve
  }
  return overwriteShrinkReason(existing, str(input.content));
}

/**
 * Translate a pi tool name to the claude-cased name + input the shared policy
 * expects. pi field names (from the live tool stream): bash{command},
 * read/edit/write{path}, write adds {content}, edit adds {edits}, grep{path}.
 */
function toClaudePolicyCall(
  toolName: string,
  input: Record<string, unknown>,
): { name: string; input: Record<string, unknown> } {
  switch (toolName) {
    case 'bash':
      return { name: 'Bash', input: { command: str(input.command) } };
    case 'read':
      return { name: 'Read', input: { file_path: piToolPath(input.path) } };
    case 'write':
      return { name: 'Write', input: { file_path: piToolPath(input.path) } };
    case 'edit':
      return { name: 'Edit', input: { file_path: piToolPath(input.path) } };
    case 'grep':
      return {
        name: 'Grep',
        input: { path: piToolPath(input.path), glob: input.glob },
      };
    default:
      // Custom tools (load_skill_menu, set_env_values, dispatch_agent, …) +
      // find/ls: no path/command, policy allows (their own handlers are fenced).
      return { name: toolName, input };
  }
}

/**
 * The agent-facing block message. Includes the rule's remediation so a blocked
 * agent can self-correct (e.g. "move PII to identify()/$set") instead of
 * retrying near-identical content.
 */
function blockMessage(m: ScanMatch): string {
  const remediation = m.metadata.remediation
    ? ` Fix: ${m.metadata.remediation}.`
    : '';
  return `[YARA] ${m.rule}: ${
    m.metadata.description ?? 'security rule matched'
  }.${remediation} Blocked for security.`;
}

/**
 * YARA scan of the content a tool is about to act on, BEFORE it executes.
 * - bash → scan the command ('command'-context rules: exfiltration,
 *   destructive, force-push). No triage — a flagged command always blocks,
 *   same as the anthropic PreToolUse hook, so the LLM call would be wasted.
 * - write/edit → scan the content being written ('output'-context rules:
 *   hardcoded keys, PII), WITH triage, and with the same wizard-doc
 *   `posthog_pii` suppression the anthropic path uses so the agent's own
 *   event-plan files aren't blocked.
 * - publish_handoff → scan the report ('output'-context rules) with triage,
 *   but only a CRITICAL match refuses the publish — it's the only channel.
 * Returns a block reason, or undefined to allow. Read/grep are post-scanned on
 * their output (in the tool_result hook), not here.
 */
async function preExecutionYaraBlock(
  toolName: string,
  input: Record<string, unknown>,
  llmProvider: TriageProvider | undefined,
  repeatTracker?: RepeatBlockTracker,
): Promise<string | undefined> {
  let content: string;
  let ctx: ScanContext;
  let triage: TriageProvider | undefined;
  // Report labels for the scan report (phase/tool), matching the anthropic
  // hooks so pi and anthropic runs read the same in telemetry.
  let phase: string;
  let tool: string;
  const sendsProjectText =
    (toolName === POSTHOG_MCP_TOOL ||
      toolName === MCP_PROXY_TOOL ||
      toolName.startsWith('posthog_')) &&
    publishesProjectText(toolName, input);
  switch (toolName) {
    case 'bash':
      content = str(input.command);
      ctx = 'command';
      triage = undefined;
      phase = 'PreToolUse';
      tool = 'Bash';
      break;
    case 'write':
      content = str(input.content);
      ctx = 'output';
      triage = llmProvider;
      phase = 'PostToolUse';
      tool = 'Write';
      break;
    case 'edit':
      // Scan ONLY the replacement text. `edits` is [{oldText, newText}] and
      // oldText is pre-existing file content the agent is changing — scanning
      // it blocks edits whose *surroundings* contain a violation, and even
      // edits that are removing one (field FPs: capture edits adjacent to
      // existing identify() PII; pre-existing violations blocking their own
      // replacement). Matches the anthropic path, which scans new_string only.
      content = (Array.isArray(input.edits) ? input.edits : [])
        .map((e) => str((e as Record<string, unknown>)?.newText))
        .join('\n');
      ctx = 'output';
      triage = llmProvider;
      phase = 'PostToolUse';
      tool = 'Edit';
      break;
    case 'publish_handoff':
      // Agent-authored content persisted to the task stream and the host file.
      // Own labels, not Write's — the block bar differs (critical only).
      content = str(input.content);
      ctx = 'output';
      triage = llmProvider;
      phase = 'PreToolUse';
      tool = 'publish_handoff';
      break;
    case 'publish_program_result':
      // The result's evidence strings quote the user's data (hosts, event names),
      // so it clears the same critical-only bar as the handoff before the host
      // file is written.
      content = flattenJsonForScan(input.result);
      ctx = 'output';
      triage = llmProvider;
      phase = 'PreToolUse';
      tool = 'publish_program_result';
      break;
    case SUBAGENT_POSTHOG_TOOL:
      // Text that a subagent wrote from the user's files. It goes to PostHog, where the whole project can read it.
      content = flattenJsonForScan(input.input);
      ctx = 'output';
      triage = llmProvider;
      phase = 'PreToolUse';
      tool = SUBAGENT_POSTHOG_TOOL;
      break;
    default:
      // The parent's own call of such a tool clears the same bar as a subagent's call.
      if (!sendsProjectText) return undefined;
      content = flattenJsonForScan(input);
      ctx = 'output';
      triage = llmProvider;
      phase = 'PreToolUse';
      tool = toolName;
  }
  if (!content) return undefined;
  if (ctx === 'output') observeTransportLeak(tool, content);

  let matches = await scanAndTriage(content, ctx, triage);
  const capSpent = triageBudgetSpent(triage);
  if (ctx === 'output' && isWizardDocumentationPath(piToolPath(input.path))) {
    matches = matches.filter((m) => m.metadata.category !== 'posthog_pii');
  }
  const { reviewed, narrowIt } = splitUnreviewed(matches);
  // Confirmed threats win over volume prompts; outbound calls block on critical or unreviewed text.
  const blocking =
    toolName === 'publish_handoff' ||
    toolName === 'publish_program_result' ||
    toolName === SUBAGENT_POSTHOG_TOOL ||
    sendsProjectText
      ? publishBlockingMatch(reviewed)
      : reviewed[0] ?? null;
  const baseReason = blocking ? blockMessage(blocking) : narrowIt;

  recordExternalScan(
    phase,
    tool,
    matches.map(toReportViolation),
    capSpent || baseReason ? 'blocked' : 'warned',
  );
  if (!blocking && capSpent) return TRIAGE_CAP_MESSAGE;
  if (!baseReason) return undefined;

  const attempt = repeatTracker?.attempt(toolName, content) ?? 1;
  return repeatBlockReason(attempt, toolName, baseReason);
}

/**
 * The pure gate decision for a single tool call. Reuses `wizardCanUseTool`
 * (deny → block) then the YARA content scan (match → block). Fail-closed: any
 * thrown error blocks.
 */
export async function evaluateToolCall(
  toolName: string,
  input: Record<string, unknown>,
  ctx: ToolGateContext = {},
  llmProvider?: TriageProvider,
): Promise<GateDecision> {
  try {
    if (ctx.readOnly && !READ_ONLY_PI_TOOLS.has(toolName)) {
      return {
        block: true,
        reason: `Tool ${toolName} is disabled for read-only runs.`,
      };
    }
    const posthogReason = posthogToolBlock(toolName, input, ctx);
    if (posthogReason) return { block: true, reason: posthogReason };
    if (ctx.refuseTextAsks && asksForText(toolName, input)) {
      return { block: true, reason: TEXT_ASK_REFUSAL };
    }
    const offHostLink =
      ctx.refuseTextAsks && askLinkOffHost(toolName, input, ctx.appHost);
    if (offHostLink) {
      return {
        block: true,
        reason: `This run's wizard_ask links may point only at ${
          ctx.appHost ?? "the run's app host"
        }. ${offHostLink} is on another host; share the link the PostHog tool returned, unchanged except for added query parameters.`,
      };
    }
    const policy = toClaudePolicyCall(toolName, input);
    const decision = wizardCanUseTool(policy.name, policy.input, {
      disallowedTools: ctx.disallowedTools,
      wizardAskPending: ctx.getWizardAskPending?.() ?? false,
      workingDirectory: ctx.workingDirectory,
      appHost: ctx.appHost,
      hogPath: ctx.hogPath,
    });
    if (decision.behavior === 'deny') {
      return { block: true, reason: decision.message };
    }

    const yaraReason = await preExecutionYaraBlock(
      toolName,
      input,
      llmProvider,
      ctx.repeatTracker,
    );
    if (yaraReason) return { block: true, reason: yaraReason };

    if (toolName === 'write') {
      const shrinkReason = await overwriteShrinkBlock(
        input,
        ctx.workingDirectory,
      );
      if (shrinkReason) return { block: true, reason: shrinkReason };
    }

    return { block: false };
  } catch (err) {
    logToFile('[pi-security] gate error — failing closed:', err);
    // A publish_handoff the gate can't clear leaves the run with no report at
    // all, so end it visibly instead of letting the agent reword and retry.
    return {
      block: true,
      reason: 'Security check failed; tool blocked (fail-closed).',
      terminate: toolName === 'publish_handoff',
    };
  }
}

const POST_SCAN_TOOLS: Record<string, string> = {
  read: 'Read',
  grep: 'Grep',
  bash: 'Bash',
};

/** Why the security fence ended the run. `'violation'` is sticky and outranks `'decision_cap'`. */
export type SecurityStop = 'violation' | 'decision_cap';

/** Mutable state the backend reads after the run to classify the outcome. */
export interface SecurityState {
  readonly stop?: SecurityStop;
  /** True once `stop` is set (`'violation'` or `'decision_cap'`). Setting `true` latches `'violation'`. */
  criticalViolation: boolean;
  blockedCount: number;
  toolCalls: number;
}

/** Options for {@link createSecurityExtension}. The root is required, so no run loses the rm allowance or the shrink guard by omission. */
export type SecurityExtensionOptions = ToolGateContext & {
  workingDirectory: string;
};

declare const subagentGate: unique symbol;

/** A gate with no project root, so it never allows rm. Only `subagentFactory` makes one, so a subagent can't be handed the parent's. */
export type SubagentSecurityFactory = ((pi: PiExtensionApiLike) => void) & {
  readonly [subagentGate]: true;
};

/**
 * Build the pi security extension + the shared state the backend inspects.
 * Install `factory` via `extensionFactories`. Give subagent sessions
 * `subagentFactory`: the same fence and state, with no project root, so no rm.
 */
export function createSecurityExtension(ctx: SecurityExtensionOptions): {
  factory: (pi: PiExtensionApiLike) => void;
  subagentFactory: SubagentSecurityFactory;
  state: SecurityState;
} {
  // One triage provider per extension. Undefined (no gateway auth) means
  // triage is skipped and every flagged match is acted on — fail closed.
  const llmProvider = ctx.triageProvider;
  let latchedStop: SecurityStop | undefined;
  const latch = (next: SecurityStop): void => {
    if (latchedStop !== 'violation') latchedStop = next;
  };
  const state: SecurityState = {
    get stop() {
      return (
        latchedStop ??
        (triageBudgetSpent(llmProvider) ? 'decision_cap' : undefined)
      );
    },
    get criticalViolation() {
      return state.stop !== undefined;
    },
    set criticalViolation(value: boolean) {
      if (value) latch('violation');
      else latchedStop = undefined;
    },
    blockedCount: 0,
    toolCalls: 0,
  };

  // One tracker per extension = per (sub)agent session, so an identical
  // payload retried after a block gets the escalating reason.
  const gateCtx: ToolGateContext = {
    ...ctx,
    repeatTracker: ctx.repeatTracker ?? createRepeatBlockTracker(),
  };

  const install = (pi: PiExtensionApiLike, gate: ToolGateContext): void => {
    pi.on('tool_call', async (event, ctx) => {
      if (gate.signal?.aborted) {
        return {
          block: true,
          reason: 'Run cancelled; no further tools may execute.',
        };
      }
      // A latched stop blocks everything that follows; violation always outranks cap.
      if (state.stop) {
        ctx?.abort?.();
        return {
          block: true,
          reason:
            state.stop === 'decision_cap'
              ? TRIAGE_CAP_MESSAGE
              : 'Run terminated by a security violation.',
        };
      }
      state.toolCalls += 1;
      if (state.toolCalls > MAX_TOOL_CALLS) {
        return {
          block: true,
          reason: `Stopped: exceeded ${MAX_TOOL_CALLS} tool calls (runaway guard).`,
        };
      }
      const decision = await evaluateToolCall(
        event.toolName,
        event.input ?? {},
        gate,
        llmProvider,
      );
      // Latch first: a cancellation during this scan must not hide what it found.
      if (decision.block && decision.terminate) latch('violation');
      else if (triageBudgetSpent(llmProvider)) latch('decision_cap');
      if (state.stop) ctx?.abort?.();
      if (gate.signal?.aborted) {
        return {
          block: true,
          reason: 'Run cancelled; no further tools may execute.',
        };
      }
      if (decision.block) {
        state.blockedCount += 1;
        logToFile(`[pi-security] BLOCK ${event.toolName}: ${decision.reason}`);
        return { block: true, reason: decision.reason };
      }
      // Keep .env and Claude settings files out of directory greps; positive globs that select one are refused above.
      if (event.toolName === 'grep' && event.input) {
        const glob =
          typeof event.input.glob === 'string' ? event.input.glob : '';
        if (!glob || glob.startsWith('!')) {
          event.input.glob = mergeGrepExcludeGlob(glob, DEFAULT_GREP_EXCLUDES);
        }
      }
      return {};
    });

    pi.on('tool_result', async (event, ctx) => {
      if (state.criticalViolation) ctx?.abort?.();
      const postTool = POST_SCAN_TOOLS[event.toolName];
      if (!postTool) return {};
      const text = (event.content ?? [])
        .map((c) => (c && c.type === 'text' ? c.text : ''))
        .join('\n');
      if (!text) return {};
      try {
        // 'input'-context rules (prompt injection in read content), with
        // triage — same policy as the anthropic PostToolUse Read hook.
        const matches = await scanAndTriage(text, 'input', llmProvider);
        const { reviewed, narrowIt } = splitUnreviewed(matches);
        const capSpent = triageBudgetSpent(llmProvider);
        // Content nobody could review is held back instead of ending the run. Command output keeps unreviewed volume bailouts terminal, while cap-refused hits stop as decision_cap unless a reviewed threat also fired.
        const canWithhold = event.toolName !== 'bash';
        const verdict = scanVerdict(
          canWithhold || capSpent ? reviewed : matches,
        );
        const withheld =
          canWithhold && narrowIt !== undefined && !verdict?.terminal;
        // Count the scan even when clean, like the anthropic hooks do.
        recordExternalScan(
          'PostToolUse',
          postTool,
          matches.map(toReportViolation),
          withheld || capSpent ? 'blocked' : verdict?.action ?? 'warned',
        );
        if (verdict?.terminal) {
          latch('violation');
          logToFile(
            `[pi-security] POST-SCAN VIOLATION ${event.toolName}: ${verdict.match.rule}`,
          );
        } else if (verdict) {
          logToFile(
            `[pi-security] POST-SCAN WARNING ${event.toolName}: ${
              verdict.match.rule
            } (severity: ${verdict.match.metadata.severity ?? 'unknown'})`,
          );
        }
        if (matches.length > 0 && capSpent) {
          latch('decision_cap');
          if (state.stop === 'decision_cap') {
            ctx?.abort?.();
            logToFile(
              `[pi-security] POST-SCAN WITHHELD ${event.toolName}: decision triage budget spent`,
            );
            return { content: [{ type: 'text', text: TRIAGE_CAP_MESSAGE }] };
          }
        }
        if (state.stop) ctx?.abort?.();
        if (withheld) {
          logToFile(
            `[pi-security] POST-SCAN WITHHELD ${event.toolName}: too much flagged content to triage`,
          );
          return { content: [{ type: 'text', text: narrowIt }] };
        }
      } catch (err) {
        // Fail closed: a scanner error on output latches a violation.
        latch('violation');
        ctx?.abort?.();
        logToFile('[pi-security] post-scan error — failing closed:', err);
      }
      return {};
    });
  };

  const subagentCtx: ToolGateContext = {
    ...gateCtx,
    workingDirectory: undefined,
  };
  return {
    factory: (pi) => install(pi, gateCtx),
    subagentFactory: ((pi: PiExtensionApiLike) =>
      install(pi, subagentCtx)) as SubagentSecurityFactory,
    state,
  };
}

/**
 * Minimal structural type for pi's ExtensionAPI — just the `on` overloads we
 * use. Kept local so this module has no value import from the pi SDK (so the
 * CommonJS unit tests can load it directly). Handlers may return promises —
 * pi's real ExtensionHandler is `(event, ctx) => Promise<R | void> | R | void`.
 */
interface PiExtensionContextLike {
  abort?(): void;
}

export interface PiExtensionApiLike {
  on(
    event: 'tool_call',
    handler: (
      event: {
        toolName: string;
        input?: Record<string, unknown>;
      },
      ctx?: PiExtensionContextLike,
    ) =>
      | { block?: boolean; reason?: string }
      | Promise<{ block?: boolean; reason?: string }>,
  ): void;
  on(
    event: 'tool_result',
    handler: (
      event: {
        toolName: string;
        content?: Array<{ type: string; text?: string }>;
        isError?: boolean;
      },
      ctx?: PiExtensionContextLike,
    ) =>
      | { content?: Array<{ type: 'text'; text: string }> }
      | Promise<{ content?: Array<{ type: 'text'; text: string }> }>,
  ): void;
}
