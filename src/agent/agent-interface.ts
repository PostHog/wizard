import { randomUUID } from 'node:crypto';
/**
 * Shared agent interface for PostHog wizards
 * Uses Claude Agent SDK directly with PostHog LLM gateway
 *
 * The SDK run path (`initializeAgent`, `runAgent`) is deprecated and unused for
 * now; the helpers Pi shares stay live.
 */

import path from 'path';
import * as os from 'os';
import { readFile } from 'fs/promises';
// eslint-disable-next-line no-restricted-imports -- resolves the SDK's bundled CLI path where ESM has no bare require
import { createRequire } from 'node:module';
import type {
  ProgressEmitter,
  SpinnerHandle,
  TokenUsageDelta,
} from './progress';
import {
  formatLogLine,
  logToFile,
  initLogFile,
  getLogFilePath,
} from '@utils/debug';
import type { WizardRunOptions } from '@utils/types';
import { analytics } from '@utils/analytics';
import {
  globCanSelectEnvFile,
  isEnvFileNameAnyCase,
  isTemplateEnvFileName,
  TEMPLATE_ENV_FILE_NAMES,
} from '@utils/env-scan';
import { runtimeEnv } from '@env';
import type { AioCapture } from './aio-capture';
import {
  Harness,
  CallType,
  Sequence,
  WIZARD_REMARK_EVENT_NAME,
  wizardUserAgentForProgram,
  DEFAULT_AGENT_MODEL,
  AWS_SKILLS_BASE_URL,
} from '@shared/constants';
import type { AgentFailure } from './runner/shared/types';
import type { AgentResult } from './runner/harness/types';
import { createCustomHeaders } from '@utils/custom-headers';
import type { HostResolution } from '@shared/host-resolution';
import type { MatchKeys } from '@shared/skill-resolution';
import {
  buildWizardPropertiesBlob,
  gatewayAuth,
  isPastRefresh,
  type GatewayAuth,
} from './gateway-session';
import { evaluateBashCommand } from './bash-fence';
import {
  createWizardToolsServer,
  realpathOfLongestExisting,
  WIZARD_TOOL_NAMES,
  type EnvWriteRun,
} from './tools';
import {
  createPreToolUseYaraHooks,
  createPostToolUseYaraHooks,
  prewarmYaraScanner,
} from './yara-hooks';
import { createPostHogToolHook } from './posthog-tool-policy';
import { createTriageLLMProvider } from './triage-provider';
import type { LLMProvider } from '@posthog/warlock';
import { assembleCommandments } from './runner/switchboard/commandments';
import { classifyToolToStage } from '@shared/agent-phase';
import type { PackageManagerDetector } from '@utils/package-manager';
import {
  AgentSignals,
  AgentErrorType,
  REMARK_INSTRUCTION,
  RESUME_INSTRUCTION,
  abortReason as parseAbortReason,
  policyAbortReason,
} from './signals';
import { classifyAuthFailure } from '@shared/errors';
import { isGrantRevoked } from '@shared/auth-session-state';
import { AgentOutputSignals } from './output-signals';
import { taskReported } from './runner/sequence/orchestrator/queue-tools';

// Signal vocabulary and the output parser live in dedicated modules; re-export
// so existing importers of these from agent-interface keep working.
export { AgentSignals, AgentErrorType } from './signals';
export type { AgentSignal } from './signals';
export { AgentOutputSignals } from './output-signals';
import {
  checkAllSettingsConflicts,
  settingsConflictsInForce,
  unfixableSettingsMessage,
  type SettingsConflict,
  type SettingsConflictSource,
} from '@shared/claude-settings';
import {
  detectStoredClaudeLogin,
  hasStoredClaudeLogin,
  claudeConfigDir,
  createIsolatedAgentConfigDir,
} from './stored-login';
import { sanitizeAgentSubprocessEnv } from '@shared/agent-env-isolation';

// Dynamic import cache for ESM module
let _sdkModule: any = null;
async function getSDKModule(): Promise<any> {
  if (!_sdkModule) {
    _sdkModule = await import('@anthropic-ai/claude-agent-sdk');
  }
  return _sdkModule;
}

/**
 * Get the path to the bundled Claude Code CLI from the SDK package.
 * This ensures we use the SDK's bundled version rather than the user's installed Claude Code.
 */
function getClaudeCodeExecutablePath(): string {
  const resolver = createRequire(import.meta.url);
  // resolve finds the package's main entry, then we get cli.js from same dir
  const sdkPackagePath = resolver.resolve('@anthropic-ai/claude-agent-sdk');
  return path.join(path.dirname(sdkPackagePath), 'cli.js');
}

// Using `any` because typed imports from ESM modules require import attributes
// syntax which prettier cannot parse. See PR discussion for details.
type SDKMessage = any;
type McpServersConfig = any;
type AbortCaseMatcher = { match: RegExp };

/** Region implied by the resolved gateway URL, for telemetry and display. */
function regionFromGatewayUrl(gatewayUrl: string): 'eu' | 'us' | 'local' {
  if (gatewayUrl.includes('localhost')) return 'local';
  return gatewayUrl.includes('gateway.eu.') ? 'eu' : 'us';
}

/**
 * Diagnostic context for a gateway 401, used by the auth-error screen and the
 * captured exception.
 *
 * A bare "Authentication failed" can't be triaged: the 401 could be a settings
 * file overriding the credential, a region mismatch, or a rejected key. This
 * records which, so the screen can name an actionable next step and telemetry
 * can tell the causes apart. Absolute conflict paths stay out of the telemetry
 * payload (they contain the user's home dir) — only sources/keys are reported.
 */
export interface AuthErrorContext {
  hasSettingsConflict: boolean;
  conflicts: SettingsConflict[];
  conflictSources: SettingsConflictSource[];
  conflictKeys: string[];
  gatewayUrl: string;
  region: 'eu' | 'us' | 'local';
  /** SDK `apiKeySource` from the init message, when known. */
  apiKeySource?: string;
  /**
   * True when the SDK authenticated from a stored Claude login (`apiKeySource`
   * is a "/login managed key") — i.e. conflicting Anthropic credentials, not
   * the gateway token the wizard injected.
   */
  usingManagedLogin: boolean;
  /** Human-readable places a conflicting Anthropic credential may live. */
  credentialPlaces: string[];
}

/** Places the agent could have picked up a non-PostHog credential. */
function findCredentialPlaces(
  conflicts: SettingsConflict[],
  homeDir: string,
): string[] {
  const places: string[] = [];

  const stored = detectStoredClaudeLogin(homeDir);
  const configDir = claudeConfigDir(homeDir);
  if (stored.credentialsFile) {
    places.push(
      `A logged-in Claude session: ${path.join(
        configDir,
        '.credentials.json',
      )}`,
    );
  }
  if (stored.keychain) {
    places.push(
      'A logged-in Claude session: macOS keychain item "Claude Code-credentials"',
    );
  }
  for (const c of conflicts) {
    places.push(`${c.path} sets ${c.keys.join(', ')}`);
  }
  return places;
}

export function buildAuthErrorContext(
  workingDirectory: string,
  gatewayUrl: string,
  homeDir: string = os.homedir(),
  apiKeySource?: string,
): AuthErrorContext {
  const conflicts = checkAllSettingsConflicts(workingDirectory, homeDir);
  // The SDK reports a stored Claude login as a "/login managed key".
  const usingManagedLogin = /login|managed key/i.test(apiKeySource ?? '');
  return {
    hasSettingsConflict: conflicts.length > 0,
    conflicts,
    conflictSources: conflicts.map((c) => c.source),
    conflictKeys: [...new Set(conflicts.flatMap((c) => c.keys))],
    gatewayUrl,
    region: regionFromGatewayUrl(gatewayUrl),
    apiKeySource,
    usingManagedLogin,
    credentialPlaces: findCredentialPlaces(conflicts, homeDir),
  };
}

export type AgentConfig = {
  workingDirectory: string;
  posthogMcpUrl: string;
  posthogApiKey: string;
  currentPosthogApiKey?: () => Promise<string>;
  host: HostResolution;
  additionalMcpServers?: Record<string, { url: string }>;
  detectPackageManager: PackageManagerDetector;
  /** Primary skills origin (context-mill dev or GitHub Releases; downloads fail over to the AWS mirror) */
  skillsBaseUrl: string;
  /** Feature flag key -> variant (evaluated at start of run). */
  wizardFlags?: Record<string, string>;
  wizardMetadata?: Record<string, string>;
  /**
   * Program this run is. Required and typed rather than read out of
   * `wizardMetadata`: its absence fails the run at mint, and a wrong value bills
   * another program's budget, so neither should depend on an optional string bag.
   */
  programId: string;
  /** Whether this program's `publish_handoff` mirrors the report into a PostHog notebook. */
  handoffNotebook?: boolean;
  /** The run's `set_env_values` state, from the boot. */
  envWrites?: EnvWriteRun;
  /** The run's match keys, which `install_skill` picks the framework's pack with. */
  matchKeys?: () => MatchKeys;
  /** Program identifier — selects the model for that program. */
  integrationLabel?: string;
  /**
   * Override the agent model for this run. Defaults to DEFAULT_AGENT_MODEL.
   * Use for cheap mechanical runs (e.g. source-map detection on HAIKU_MODEL).
   */
  modelOverride?: string;
  /** Schema for callers that consume a structured SDK result. */
  outputFormat?: import('@anthropic-ai/claude-agent-sdk').Options['outputFormat'];
  /** Bridge that drives the `wizard_ask` overlay. Omit in non-interactive hosts. */
  askBridge?: import('./wizard-ask-bridge').WizardAskBridge;
  /** Per-run cap on `wizard_ask` invocations. Defaults to 10. */
  askMaxQuestions?: number;
  /** Extra tools added on top of BASE_ALLOWED_TOOLS for this run. */
  allowedTools?: readonly string[];
  readOnly?: boolean;
  /** Tools removed from BASE_ALLOWED_TOOLS for this run. */
  disallowedTools?: readonly string[];
  /** When set, the agent may `call` only these PostHog MCP tools. */
  posthogTools?: readonly string[];
  /**
   * Read accessor for the active pending question. Used by canUseTool to
   * block Write/Edit while the overlay is open (defense in depth).
   */
  getPendingQuestion?: () => import('./progress').PendingQuestion | null;
  /**
   * Orchestrator queue context. Present only on an orchestrator run; threaded
   * into wizard-tools so the orchestrator tools register.
   */
  orchestrator?: import('./runner/sequence/orchestrator/queue-tools').OrchestratorToolsContext;
  /**
   * Optional AIO capture — mirrors each assistant SDK message into the
   * authenticated project as `$ai_generation`. No-op instance when
   * `--capture-aio` is off. Constructed once per run by the harness.
   */
  capture?: AioCapture;
  /**
   * Where the run reports: log lines, tasks, status, URLs, usage, the handoff
   * document and the auth-error detail. Absent → the run reports nowhere and
   * still completes.
   */
  emit?: ProgressEmitter;
};

type StopHookInput = {
  stop_hook_active: boolean;
  last_assistant_message?: string;
};

/**
 * Stop hook return type: either allow stop or block with a reason.
 */
export type StopHookResult =
  | Record<string, never>
  | { decision: 'block'; reason: string };

/**
 * Create a stop hook callback that collects a remark, then allows stop.
 *
 * Two-phase logic using closure state:
 *   Phase 1 — collect remark (once): block with remark prompt
 *   Phase 2 — allow stop: return {}
 */
export function createStopHook(
  signals?: AgentOutputSignals,
  requestRemark = true,
  /** Called with the last work reply when the remark turn starts. */
  onRemark?: (lastReply?: string) => void,
): (input: StopHookInput) => StopHookResult {
  let remarkRequested = false;

  return (input: StopHookInput): StopHookResult => {
    logToFile('Stop hook triggered', {
      stop_hook_active: input.stop_hook_active,
      remarkRequested,
    });

    // On API errors, allow stop immediately — blocking with remark/feature
    // prompts would just fail again. The auth error screen is shown separately.
    if (signals?.hasApiError()) {
      logToFile('Stop hook: API error detected, allowing immediate stop');
      return {};
    }

    // Phase 1: collect remark (once). Skipped when the caller opts out — the
    // orchestrator suppresses it per task so it does not fire on every agent.
    if (requestRemark && !remarkRequested) {
      remarkRequested = true;
      onRemark?.(input.last_assistant_message);
      logToFile('Stop hook: requesting reflection');
      return {
        decision: 'block',
        reason: REMARK_INSTRUCTION,
      };
    }

    // Phase 2: allow stop
    logToFile('Stop hook: allowing stop');
    return {};
  };
}

/**
 * Internal configuration object returned by initializeAgent
 */
type AgentRunConfig = {
  signal?: AbortSignal;
  workingDirectory: string;
  mcpServers: McpServersConfig;
  model: string;
  outputFormat?: AgentConfig['outputFormat'];
  /** The run's OAuth access token — the MCP config resolves it in the child. */
  posthogApiKey: string;
  currentPosthogApiKey?: () => Promise<string>;
  wizardFlags?: Record<string, string>;
  wizardMetadata?: Record<string, string>;
  /** Extra tools added on top of BASE_ALLOWED_TOOLS for this run. */
  allowedTools?: readonly string[];
  readOnly?: boolean;
  /** Tools removed from BASE_ALLOWED_TOOLS for this run. */
  disallowedTools?: readonly string[];
  /** When set, the agent may `call` only these PostHog MCP tools. */
  posthogTools?: readonly string[];
  /**
   * Read accessor for the active pending question. canUseTool reads this
   * to block Write/Edit while the overlay is open.
   */
  getPendingQuestion?: () => import('./progress').PendingQuestion | null;
  /**
   * The orchestrator owns the TUI task panel (it renders its queue), so its
   * runs suppress the agent's own TaskCreate/TaskUpdate rendering. Set from
   * the run's queue context, never from the raw flag — the flag being on must
   * not touch other programs' linear runs.
   */
  suppressTaskRender?: boolean;
  /** Whether this task has reported through complete_task. Absent outside a task run. */
  taskReported?: () => boolean;
  /** AIO capture, forwarded from AgentConfig. Undefined when disabled. */
  capture?: AioCapture;
  /** Scan-triage classifier, built from this run's gateway auth. */
  triageProvider: LLMProvider;
  /** The run's minted gateway auth: base url, bearer and team for the subprocess. */
  gatewayAuth: GatewayAuth;
  /**
   * Resolve the run's gateway auth again: the cached token while it is fresh,
   * a new mint once it is past its refresh instant. Recovers a 401 on an aged
   * bearer.
   */
  refreshGatewayAuth?: () => Promise<GatewayAuth>;
  /** Program id, for the program-axis commandments. */
  program?: string;
  /** Resolved sequence, for the sequence-axis commandments. */
  sequence: Sequence;
  /** Where the run reports. A no-op when the caller passed none. */
  emit?: ProgressEmitter;
};

const NO_PROGRESS: ProgressEmitter = () => undefined;

/**
 * Global identifiers attached to every LLM gateway trace for a run. They ride on
 * each `$ai_generation` the gateway emits (in the `X-PostHog-Properties` blob
 * `buildAgentEnv` builds), so traces are filterable by program, framework, run,
 * and build type for cost attribution and dashboards. `skill_id` is omitted when
 * the run has none.
 */
export function buildRunTags(args: {
  programId: string;
  integration: string;
  runId: string;
  build: string;
  skillId?: string;
}): Record<string, string> {
  return {
    program_id: args.programId,
    integration: args.integration,
    run_id: args.runId,
    build: args.build,
    // Triage and detection spread these tags and override this one.
    call_type: CallType.agent,
    ...(args.skillId ? { skill_id: args.skillId } : {}),
  };
}

/**
 * Whether Warlock/YARA scanning is disabled for this run. Off by default:
 * scanning is disabled only by the local POSTHOG_WIZARD_WARLOCK_DISABLED env
 * override, set to the explicit string 'true'. This is a local/CI escape hatch
 * only — there is deliberately no remote flag to switch off a security control
 * (we rely on version-locking @posthog/warlock + the release-gate smoke test
 * instead). Any other value leaves scanning ON.
 */
export function isWarlockDisabled(): boolean {
  return runtimeEnv('POSTHOG_WIZARD_WARLOCK_DISABLED') === 'true';
}

/**
 * Build ANTHROPIC_CUSTOM_HEADERS for the SDK subprocess: the run's metadata and
 * flags as one `X-PostHog-Properties` JSON blob. Bedrock fallback is native to
 * the gateway, so there is no opt-in header.
 */
export function buildAgentEnv(
  wizardMetadata: Record<string, string>,
  wizardFlags: Record<string, string>,
  teamId?: number,
): string {
  const headers = createCustomHeaders();
  headers.add(
    'X-PostHog-Properties',
    buildWizardPropertiesBlob(wizardMetadata, wizardFlags, teamId),
  );
  const encoded = headers.encode();
  logToFile('ANTHROPIC_CUSTOM_HEADERS', encoded);
  return encoded;
}

// Re-export for backwards compatibility — canonical source is skill-install.ts
export { isSkillInstallCommand } from '@shared/skill-install';

/** A debug run's diagnostic line, as info log progress; a run without `debug` emits nothing. */
function debugLine(
  emit: ProgressEmitter,
  options: Pick<WizardRunOptions, 'debug'>,
  ...args: unknown[]
): void {
  if (!options.debug) return;
  emit({ kind: 'log', level: 'info', message: formatLogLine(...args) });
}

/** File tools and the input field naming their path; each is denied on a real env file. */
const FILE_TOOL_PATH_FIELDS: Record<string, string | undefined> = {
  Read: 'file_path',
  Write: 'file_path',
  Edit: 'file_path',
  MultiEdit: 'file_path',
  NotebookEdit: 'notebook_path',
};

/** The env file name a path or the file its link reaches carries, or undefined; templates don't count. */
function realEnvFileName(
  filePath: string,
  workingDirectory: string | undefined,
): string | undefined {
  if (!filePath) return undefined;
  const absolute = path.resolve(workingDirectory ?? '.', filePath);
  let real = absolute;
  try {
    real = realpathOfLongestExisting(absolute);
  } catch {
    // A link loop or unreadable path: the tool fails to open it as well.
  }
  return [path.basename(filePath), path.basename(real)].find(
    (name) =>
      isEnvFileNameAnyCase(name) && !isTemplateEnvFileName(name.toLowerCase()),
  );
}

/** Whether a path, or the file its link reaches, lies under a `.git` entry of the project, in any case. */
function isInsideGitEntry(
  filePath: string,
  workingDirectory: string | undefined,
): boolean {
  const root = path.resolve(workingDirectory ?? '.');
  const absolute = path.resolve(root, filePath);
  const under = (from: string, to: string) =>
    path
      .relative(from, to)
      .split(path.sep)
      .some((segment) => segment.toLowerCase() === '.git');
  try {
    return (
      under(root, absolute) ||
      under(
        realpathOfLongestExisting(root),
        realpathOfLongestExisting(absolute),
      )
    );
  } catch {
    return under(root, absolute); // a link loop: the tool fails to open it as well
  }
}

/**
 * Permission hook that allows only safe commands. Bash commands are gated by
 * the exact per-manager fence in bash-fence.ts (install/build/typecheck/lint
 * commands, single | tail/head, 2>&1).
 *
 * `wizardAskPending` is true while a wizard_ask overlay is open — when set,
 * Write/Edit calls are denied as a defense-in-depth measure against a
 * misbehaving agent that races to mutate files before the question is
 * answered. The SDK's tool-result protocol already pauses the agent here;
 * this guard is a belt-and-suspenders second line.
 */
export function wizardCanUseTool(
  toolName: string,
  input: Record<string, unknown>,
  context: {
    readOnly?: boolean;
    wizardAskPending?: boolean;
    disallowedTools?: readonly string[];
    /** A debug run's line for each Bash decision. */
    onDebug?: (line: string) => void;
    /** Project root; the bash fence allows a plain `rm` of files inside it. */
    workingDirectory?: string;
  } = {},
):
  | { behavior: 'allow'; updatedInput: Record<string, unknown> }
  | { behavior: 'deny'; message: string } {
  if (context.readOnly && !READ_ONLY_TOOLS.includes(toolName)) {
    return {
      behavior: 'deny',
      message: `Tool ${toolName} is disabled for read-only runs.`,
    };
  }

  // Hard gate on the program's disallow list. The SDK's own disallowedTools
  // option blocks tools at the parent level, but does NOT reliably propagate
  // to dispatched subagents (their AgentDefinition has its own field which the
  // SDK appears to ignore for MCP tools). canUseTool is invoked for every
  // tool call regardless of which agent layer emitted it, so denying here is
  // the only certain block.
  if (context.disallowedTools?.includes(toolName)) {
    logToFile(`Denying disallowed tool: ${toolName}`);
    return {
      behavior: 'deny',
      message: `Tool ${toolName} is disabled for this program.`,
    };
  }

  if (
    context.wizardAskPending &&
    (toolName === 'Write' || toolName === 'Edit')
  ) {
    logToFile(`Denying ${toolName} while wizard_ask overlay is open`);
    return {
      behavior: 'deny',
      message: `${toolName} is paused while a wizard_ask question is open. Wait for the user's answer to come back as a tool result before writing files.`,
    };
  }

  // Only set_env_values writes a real .env file, and Read stays out of one too; templates stay editable.
  const filePathField = FILE_TOOL_PATH_FIELDS[toolName];
  if (filePathField) {
    const filePath =
      typeof input[filePathField] === 'string' ? input[filePathField] : '';
    // A `.git` file or a line in `.git/info/exclude` changes what Git ignores, so no file tool writes there.
    if (
      ['Write', 'Edit', 'MultiEdit', 'NotebookEdit'].includes(toolName) &&
      isInsideGitEntry(filePath, context.workingDirectory)
    ) {
      logToFile(`Denying ${toolName} inside .git: ${filePath}`);
      return {
        behavior: 'deny',
        message: `Direct ${toolName} inside .git is not allowed.`,
      };
    }
    const envName = realEnvFileName(filePath, context.workingDirectory);
    if (envName) {
      logToFile(`Denying ${toolName} on env file: ${filePath}`);
      return {
        behavior: 'deny',
        message: `Direct ${toolName} of ${envName} is not allowed. Use the wizard-tools MCP server (check_env_keys / set_env_values) to read or modify environment variables.`,
      };
    }
    return { behavior: 'allow', updatedInput: input };
  }

  // Block Grep when it targets a .env file, by path or by a glob that selects
  // one; ripgrep lets a glob override .gitignore.
  if (toolName === 'Grep') {
    const grepPath = typeof input.path === 'string' ? input.path : '';
    const glob = typeof input.glob === 'string' ? input.glob : '';
    const searchRoot = grepPath
      ? path.resolve(context.workingDirectory ?? '.', grepPath)
      : context.workingDirectory;
    if (glob && globCanSelectEnvFile(glob, searchRoot)) {
      logToFile(`Denying Grep glob that selects env files: ${glob}`);
      return {
        behavior: 'deny',
        message: `Grep with glob ${glob} can search .env files and is not allowed. Narrow the glob, or use the wizard-tools MCP server (check_env_keys) to check environment variables.`,
      };
    }
    if (grepPath && isEnvFileNameAnyCase(path.basename(grepPath))) {
      logToFile(`Denying Grep on env file: ${grepPath}`);
      return {
        behavior: 'deny',
        message: `Grep on ${path.basename(
          grepPath,
        )} is not allowed. Use the wizard-tools MCP server (check_env_keys) to check environment variables.`,
      };
    }
    return { behavior: 'allow', updatedInput: input };
  }

  // Allow all other non-Bash tools
  if (toolName !== 'Bash') {
    return { behavior: 'allow', updatedInput: input };
  }

  const command = (
    typeof input.command === 'string' ? input.command : ''
  ).trim();

  const decision = evaluateBashCommand(command, {
    projectRoot: context.workingDirectory,
  });
  if (decision.allowed) {
    logToFile(`Allowing bash command: ${command}`);
    context.onDebug?.(`Allowing bash command: ${command}`);
    return { behavior: 'allow', updatedInput: input };
  }

  logToFile(`Denying bash command (${decision.analyticsReason}): ${command}`);
  context.onDebug?.(
    `Denying bash command (${decision.analyticsReason}): ${command}`,
  );
  analytics.wizardCapture('bash denied', {
    reason: decision.analyticsReason,
    command,
  });
  return { behavior: 'deny', message: decision.message };
}

/**
 * Initialize agent configuration for the LLM gateway
 */
export async function initializeAgent(
  config: AgentConfig,
  options: WizardRunOptions,
): Promise<AgentRunConfig> {
  // Initialize log file for this run
  initLogFile();
  logToFile('Agent initialization starting');
  logToFile('Install directory:', options.installDir);
  const emit = config.emit ?? NO_PROGRESS;

  try {
    // Configure model routing (inherited by the SDK subprocess). All model
    // calls route through the PostHog AI gateway with the scoped token
    // gatewayAuth mints for this run.
    // Disable experimental betas (like input_examples) the gateway doesn't support.
    process.env.CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS = 'true';
    const currentGatewayAuth = async () =>
      gatewayAuth(
        config.host,
        (await config.currentPosthogApiKey?.()) ?? config.posthogApiKey,
        config.programId,
      );
    const auth = await currentGatewayAuth();
    const gatewayUrl = auth.gatewayUrl;
    process.env.ANTHROPIC_BASE_URL = gatewayUrl;
    process.env.ANTHROPIC_AUTH_TOKEN = auth.token;

    // Use CLAUDE_CODE_OAUTH_TOKEN to override any stored /login credentials
    process.env.CLAUDE_CODE_OAUTH_TOKEN = auth.token;

    // Handed over explicitly so triage never reads the environment, and
    // re-read per call so a long run's scans follow a re-mint. The run tags
    // ride along so scan spend bills to this program, with `call_type`
    // keeping it separable from the agent's own calls.
    const triageMetadata = {
      ...(config.wizardMetadata ?? {}),
      call_type: CallType.yaraTriage,
    };
    const triageProvider = createTriageLLMProvider(async () => {
      const current = await currentGatewayAuth();
      return {
        baseURL: current.gatewayUrl,
        authToken: current.token,
        teamId: current.teamId,
        wizardMetadata: triageMetadata,
        wizardFlags: config.wizardFlags ?? {},
      };
    }, Harness.anthropic);

    logToFile('Configured LLM gateway:', gatewayUrl);
    logToFile(
      'API key prefix:',
      config.posthogApiKey
        ? `${config.posthogApiKey.slice(0, 4)}***`
        : '(missing)',
    );

    // A pre-existing Claude login (the SDK's "/login managed key") could outrank
    // the gateway token and 401 the run. The subprocess now gets an isolated,
    // empty CLAUDE_CONFIG_DIR at the spawn site (see below), so a stored login
    // in `~/.claude` can no longer reach the gateway. Still detect + log it to
    // measure how often the isolation saves a run.
    const storedLogin = detectStoredClaudeLogin();
    if (hasStoredClaudeLogin(storedLogin)) {
      logToFile(
        `Pre-existing Claude login detected (credentialsFile=${storedLogin.credentialsFile}, ` +
          `keychain=${storedLogin.keychain}). The isolated CLAUDE_CONFIG_DIR keeps it out of ` +
          `the agent run, so it no longer outranks the wizard's gateway token.`,
      );
      analytics.wizardCapture('claude stored login detected', {
        credentials_file: storedLogin.credentialsFile,
        keychain: storedLogin.keychain,
      });
    }

    const initConflicts = checkAllSettingsConflicts(options.installDir);
    logToFile(
      'Settings conflicts at agent init:',
      initConflicts.length > 0
        ? initConflicts
            .map((c) => `${c.source}(${c.keys.join(',')})`)
            .join('; ')
        : 'none',
    );

    // Configure MCP server with PostHog authentication
    const mcpServers: McpServersConfig = {
      [POSTHOG_MCP_SERVER_NAME]: {
        type: 'http',
        url: config.posthogMcpUrl,
        headers: {
          // Env reference, not the token: the SDK puts this config on the
          // spawned CLI's argv, where `ps` shows it to any local process.
          Authorization: 'Bearer ${POSTHOG_MCP_TOKEN}',
          // Tag the UA with the running program so the backend can attribute what this
          // run creates (e.g. self-driving warehouse sources → created_via=self_driving).
          'User-Agent': wizardUserAgentForProgram(config.integrationLabel),
        },
        // CLI mode's single `exec` tool carries the full command reference on
        // its schema — keep it in context, never deferred behind tool search.
        alwaysLoad: true,
      },
      ...Object.fromEntries(
        Object.entries(config.additionalMcpServers ?? {}).map(
          ([name, { url }]) => [name, { type: 'http', url }],
        ),
      ),
    };

    // Add in-process wizard tools (env files, package manager detection, skill loading)
    const wizardToolsServer = await createWizardToolsServer({
      workingDirectory: config.workingDirectory,
      detectPackageManager: config.detectPackageManager,
      skillsBaseUrl: config.skillsBaseUrl,
      matchKeys: config.matchKeys,
      askBridge: config.askBridge,
      askMaxQuestions: config.askMaxQuestions,
      orchestrator: config.orchestrator,
      triageProvider,
      emit: config.emit,
      programId: config.programId,
      handoffNotebook: config.handoffNotebook,
      allowedTools: config.allowedTools,
      envWrites: config.envWrites,
    });
    mcpServers['wizard-tools'] = wizardToolsServer;

    // Bare model IDs (no `anthropic/` prefix) so the LLM gateway's Bedrock
    // fallback can match map_to_bedrock_model()'s strict lookup.
    const model = config.modelOverride ?? DEFAULT_AGENT_MODEL;

    const queue = config.orchestrator;
    const agentRunConfig: AgentRunConfig = {
      workingDirectory: config.workingDirectory,
      mcpServers,
      model,
      outputFormat: config.outputFormat,
      posthogApiKey: config.posthogApiKey,
      currentPosthogApiKey: config.currentPosthogApiKey,
      wizardFlags: config.wizardFlags,
      wizardMetadata: config.wizardMetadata,
      readOnly: config.readOnly,
      allowedTools: config.allowedTools,
      disallowedTools: config.disallowedTools,
      posthogTools: config.posthogTools,
      getPendingQuestion: config.getPendingQuestion,
      suppressTaskRender: !!config.orchestrator,
      taskReported: queue && (() => taskReported(queue)),
      capture: config.capture,
      triageProvider,
      gatewayAuth: auth,
      refreshGatewayAuth: currentGatewayAuth,
      program: config.integrationLabel,
      // A queue context is present only on a task run; that is the sequence.
      sequence: config.orchestrator ? Sequence.orchestrator : Sequence.linear,
      emit,
    };

    logToFile('Agent config:', {
      workingDirectory: agentRunConfig.workingDirectory,
      posthogMcpUrl: config.posthogMcpUrl,
      gatewayUrl,
      apiKeyPresent: !!config.posthogApiKey,
    });

    debugLine(emit, options, 'Agent config:', {
      workingDirectory: agentRunConfig.workingDirectory,
      posthogMcpUrl: config.posthogMcpUrl,
      gatewayUrl,
      apiKeyPresent: !!config.posthogApiKey,
    });

    // Pre-warm the warlock scanner (WASM init + rule compile) off the hook path
    // so the first tool-call scan doesn't pay cold-start under a hook timeout.
    // Fire-and-forget: the warlock module promise is cached, so the first real
    // scan awaits the same in-flight promise. Awaiting here would just move
    // the cold-start cost to user-visible startup.
    // Best-effort — a failure is non-fatal (hooks still fail closed per scan).
    void prewarmYaraScanner();

    return agentRunConfig;
  } catch (error) {
    emit({
      kind: 'log',
      level: 'error',
      message: `Failed to initialize agent: ${(error as Error).message}`,
    });
    logToFile('Agent initialization error:', error);
    debugLine(emit, options, 'Agent initialization error:', error);
    throw error;
  }
}

/**
 * Execute an agent with the provided prompt and options
 * Handles the full lifecycle: spinner, execution, error handling
 *
 * @returns An object containing any error detected in the agent's output
 */
function sdkErrorStatus(value: unknown): number | undefined {
  if (typeof value === 'number' && value >= 400 && value < 600) return value;
  if (typeof value === 'string') {
    const match = value.match(/(?:^|\b)(4\d\d|5\d\d)(?:\b|$)/);
    return match ? Number(match[1]) : undefined;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return (
      sdkErrorStatus(record.status) ??
      sdkErrorStatus(record.statusCode) ??
      sdkErrorStatus(record.code) ??
      sdkErrorStatus(record.error)
    );
  }
  return undefined;
}

function sdkResultFailure(
  message: Record<string, unknown>,
): Extract<AgentResult, { kind: 'failure' }> | undefined {
  if (message.subtype === 'success' && message.is_error !== true)
    return undefined;
  const errors = Array.isArray(message.errors) ? message.errors : [];
  const detail =
    errors
      .map((error) =>
        typeof error === 'string' ? error : JSON.stringify(error),
      )
      .join('; ') ||
    (typeof message.result === 'string'
      ? message.result
      : String(message.subtype ?? 'SDK result failed'));
  const status =
    sdkErrorStatus(message.api_error_status) ??
    sdkErrorStatus(message.status) ??
    errors.map(sdkErrorStatus).find((code) => code !== undefined) ??
    sdkErrorStatus(message.result);
  // The SDK ran out of retries matching `outputFormat`. A caller may retry the run.
  if (message.subtype === 'error_max_structured_output_retries') {
    return {
      kind: 'failure',
      classification: AgentErrorType.INVALID_STRUCTURED_OUTPUT,
      message: detail,
    };
  }
  return {
    kind: 'failure',
    classification:
      status === 429 ? AgentErrorType.RATE_LIMIT : AgentErrorType.API_ERROR,
    message: detail,
  };
}

export async function runAgent(
  agentConfig: AgentRunConfig,
  prompt: string,
  options: WizardRunOptions,
  spinner: SpinnerHandle,
  config?: {
    estimatedDurationMinutes?: number;
    spinnerMessage?: string;
    successMessage?: string;
    errorMessage?: string;
    abortCases?: readonly AbortCaseMatcher[];
    /**
     * Emit a `wizard: step` event on each agent task transition. Threaded from
     * `AgentRunDefinition.trackStepProgress`; defaults off for every other caller.
     */
    emitStepEvents?: boolean;
    /**
     * Maps an agent-authored step label to a stable `step_key`. Threaded from
     * `AgentRunDefinition.resolveStepKey`; absent for programs that don't define one.
     */
    resolveStepKey?: (stepName: string | undefined) => string | undefined;
    /** Request the end-of-run reflection remark. Defaults to true. */
    requestRemark?: boolean;
    /** Scan-triage classifier resolved in bootstrap. Absent → rebuilt from the gateway auth on the env. */
    triageProvider?: LLMProvider;
    /**
     * Extra properties attached to this run's `agent completed` / `agent
     * aborted` events (e.g. the orchestrator's task type and id).
     */
    analyticsProperties?: Record<string, unknown>;
    /** Abort the SDK query when this run exceeds its own deadline. */
    timeoutMs?: number;
    /** Active shell command for host-side timeout diagnostics. */
    onBashCommand?: (command: string | undefined) => void;
  },
  middleware?: {
    onMessage(message: any): void;
    finalize(resultMessage: any, totalDurationMs: number): any;
  },
): Promise<AgentResult> {
  if (agentConfig.signal?.aborted) {
    return {
      kind: 'abort',
      classification: AgentErrorType.ABORT,
      message: 'Agent run cancelled',
    };
  }
  const emit = agentConfig.emit ?? NO_PROGRESS;
  const activeBashCalls = new Map<string, string>();
  const {
    spinnerMessage = 'Customizing your PostHog setup...',
    successMessage = 'PostHog integration complete',
    errorMessage = 'Integration failed',
    abortCases = [],
    emitStepEvents = false,
    resolveStepKey,
  } = config ?? {};

  logToFile('Starting agent run');
  const { query } = await getSDKModule();

  spinner.start(spinnerMessage);

  const cliPath = getClaudeCodeExecutablePath();
  logToFile('Starting agent run');
  logToFile('Claude Code executable:', cliPath);
  logToFile('Prompt:', prompt);

  const startTime = Date.now();
  const signals = new AgentOutputSignals();
  // Track if we received a successful result (before any cleanup errors)
  let receivedSuccessResult = false;
  let loggedInitialContext = false;
  let lastResultMessage: any = null;
  let terminalFailure: Extract<AgentResult, { kind: 'failure' }> | undefined;
  let assistantErrorStatus: number | undefined;

  // SDK >=0.3.142 replaced TodoWrite (snapshot) with TaskCreate/TaskUpdate (accumulate by id).
  // The agent's TaskCreate tool_use doesn't know the assigned taskId — the SDK returns it
  // in the matching tool_result. Keep one map keyed by whatever id we have right now:
  // tool_use_id while pending, then rekeyed to taskId once the result arrives.
  const tasks = new Map<string, TaskEntry>();

  // Workaround for SDK bug: stdin closes before canUseTool responses can be sent.
  // The fix is to use an async generator for the prompt that stays open until
  // the result is received, keeping the stdin stream alive for permission responses.
  // See: https://github.com/anthropics/claude-code/issues/4775
  // See: https://github.com/anthropics/claude-agent-sdk-typescript/issues/41
  // One stream and one done-promise per query(): a session resumed after a
  // re-mint needs its own. A no-op until the first stream installs its own.
  let signalDone: () => void = () => undefined;
  const createPromptStream = (text: string) => {
    const resultReceived = new Promise<void>((resolve) => {
      signalDone = resolve;
    });
    return (async function* () {
      yield {
        type: 'user',
        session_id: '',
        message: { role: 'user', content: text },
        parent_tool_use_id: null,
      };
      await resultReceived;
    })();
  };

  // Helper to handle successful completion (used in normal path and race condition recovery)
  const completeWithSuccess = (suppressedError?: Error): AgentResult => {
    const durationMs = Date.now() - startTime;
    const durationSeconds = Math.round(durationMs / 1000);

    if (suppressedError) {
      logToFile(
        `Ignoring post-completion error, agent completed successfully in ${durationSeconds}s`,
      );
      logToFile('Suppressed error:', suppressedError.message);
    } else {
      logToFile(`Agent run completed in ${durationSeconds}s`);
    }

    // Extract and capture the agent's reflection on the run
    const remark = signals.remark();
    if (remark) {
      analytics.capture(WIZARD_REMARK_EVENT_NAME, { remark });
    }

    // A failed install_skill is non-fatal — the agent continues best-effort
    // without the skill — but every such run must be measurable.
    const skillFailure = signals.skillInstallFailure();
    if (skillFailure !== undefined) {
      analytics.wizardCapture('agent continued without skill', {
        detail: skillFailure,
      });
    }

    // Token usage comes from the SDK result message and is per agent run —
    // for the orchestrator that means per task, the secondary cost to watch.
    const usage = lastResultMessage?.usage as
      | {
          input_tokens?: number;
          output_tokens?: number;
          cache_creation_input_tokens?: number;
          cache_read_input_tokens?: number;
        }
      | undefined;
    analytics.wizardCapture('agent completed', {
      duration_ms: durationMs,
      duration_seconds: durationSeconds,
      model: agentConfig.model,
      num_turns: lastResultMessage?.num_turns,
      total_cost_usd: lastResultMessage?.total_cost_usd,
      input_tokens: usage?.input_tokens,
      output_tokens: usage?.output_tokens,
      cache_creation_input_tokens: usage?.cache_creation_input_tokens,
      cache_read_input_tokens: usage?.cache_read_input_tokens,
      ...config?.analyticsProperties,
    });
    // Reconcile the hidden Ctrl+T HUD's running cost estimate to the SDK's
    // authoritative total — same trick the benchmark's
    // CostTrackerPlugin.onFinalize uses to correct per-turn drift.
    const totalCostUsd = Number(lastResultMessage?.total_cost_usd ?? 0);
    if (totalCostUsd > 0) {
      emit({ kind: 'finalCost', usd: totalCostUsd });
    }
    try {
      middleware?.finalize(lastResultMessage, durationMs);
    } catch (e) {
      logToFile(`${AgentSignals.BENCHMARK} Middleware finalize error:`, e);
    }
    spinner.stop(successMessage);
    return {
      kind: 'success',
      structuredOutput: lastResultMessage?.structured_output,
    };
  };

  // Abort controller — lets us force-kill the SDK query when we detect an
  // [ABORT] signal in the agent's output. Also stashes the reason so the
  // runner can surface it via outroData after we unwind.
  let abortController = new AbortController();
  const onExternalAbort = () => {
    abortController.abort();
    signalDone();
  };
  let timedOut = false;
  let abortReason: string | null = null;
  let policyAborted = false;
  const subagentCallIds = new Set<string>();
  let remarkTurn = false;
  // The refusal marker ends the run from a work turn, not the remark or a turn after complete_task.
  const policyAbort = (reply: unknown) => {
    const reason =
      typeof reply === 'string' ? policyAbortReason(reply) : undefined;
    if (!reason || abortReason || remarkTurn || agentConfig.taskReported?.())
      return;
    abortReason = reason;
    policyAborted = true;
    logToFile(`Agent emitted [posthog:abort]: ${reason}`);
    abortController.abort();
    signalDone();
  };
  // Set when a YARA hook detects a terminal violation. Returning `stopReason`
  // from a PostToolUse hook does NOT stop the SDK, so we abort the query and
  // surface a YARA_VIOLATION below — mirroring the [ABORT] mechanism.
  let yaraViolationReason: string | null = null;
  // Re-mint state: the SDK session to resume, one re-mint per run, and the
  // config dir a resumed subprocess must share to find the transcript.
  let sessionId: string | undefined;
  let reminted = false;
  let remintRequested = false;
  // A 401 on a fresh bearer: the auth screen was reported, and this is the
  // failure the caller ends the run with. The query is aborted to unwind.
  let authFailure: AgentFailure | undefined;
  const agentConfigDir = createIsolatedAgentConfigDir();
  agentConfig.signal?.addEventListener('abort', onExternalAbort, {
    once: true,
  });
  if (agentConfig.signal?.aborted) onExternalAbort();
  const timeoutMs = config?.timeoutMs;
  const timeoutId = timeoutMs
    ? setTimeout(() => {
        if (receivedSuccessResult) return;
        timedOut = true;
        signalDone();
        abortController.abort();
      }, timeoutMs)
    : undefined;

  try {
    // Per-program allow/disallow lists tweak BASE_ALLOWED_TOOLS. Skills are
    // enabled via the `skills` query option; PostHog MCP tools come through
    // `mcpServers`. Neither belongs in this list.
    const { allowedTools, disallowedTools } = resolveRunToolLists(agentConfig);

    // Subagents dispatched via the Agent tool don't inherit the parent's
    // MCP servers by default — so general-purpose subagents can't see the
    // PostHog MCP and fall back to curl with whatever key they can find
    // (then 401, then start asking the user for keys). Override
    // general-purpose to forward parent MCP servers by name; SDK resolves
    // each string against the parent's mcpServers map.
    const inheritedMcpServerNames = Object.keys(agentConfig.mcpServers);

    const triageProvider = agentConfig.triageProvider;

    // Actually stop the run when a YARA hook hits a terminal violation. The SDK
    // ignores `stopReason` from PostToolUse hooks, so we abort the query (like
    // [ABORT]) and return YARA_VIOLATION from the loop-end / catch below.
    const onYaraTerminate = (reason: string) => {
      if (yaraViolationReason) return; // first violation wins
      yaraViolationReason = reason;
      logToFile(`[YARA] terminating run: ${reason}`);
      abortController.abort();
      signalDone();
    };

    // Local/CI escape hatch for Warlock/YARA scanning (off by default — see
    // isWarlockDisabled for the fail-safe semantics).
    const warlockDisabled = isWarlockDisabled();
    if (warlockDisabled) {
      logToFile('[warlock] scanning disabled for run (local env override)');
      analytics.wizardCapture('warlock disabled', { reason: 'env-override' });
    }

    // Seed the AIO capture with the initial prompt so the first assistant
    // generation carries `$ai_input`. The prompt goes to the SDK subprocess
    // via `createPromptStream()` below and is never echoed on the return
    // stream, so this is the only place we can capture it. No-op when
    // capture is disabled.
    agentConfig.capture?.setInitialPrompt(prompt);

    const runQuery = async (resume?: string): Promise<'done' | 'remint'> => {
      // Last gate before the SDK reads project settings: the runner's preflight
      // normally left nothing, so refuse rather than move a file the run wrote.
      const unfixable = settingsConflictsInForce(agentConfig.workingDirectory);
      if (unfixable.length > 0) {
        throw new Error(unfixableSettingsMessage(unfixable));
      }
      const response = query({
        prompt: createPromptStream(resume ? RESUME_INSTRUCTION : prompt),
        options: {
          abortController,
          resume,
          model: agentConfig.model,
          outputFormat: agentConfig.outputFormat,
          cwd: agentConfig.workingDirectory,
          permissionMode: agentConfig.readOnly ? 'default' : 'acceptEdits',
          betas: ['context-1m-2025-08-07'],
          mcpServers: agentConfig.readOnly ? {} : agentConfig.mcpServers,
          agents: agentConfig.readOnly
            ? undefined
            : {
                'general-purpose': {
                  description:
                    "General-purpose subagent. Inherits the parent run's tools plus the PostHog and wizard-tools MCP servers, so it can call mcp__posthog-wizard__* directly instead of curling the REST API.",
                  prompt:
                    'You are a general-purpose subagent for the PostHog wizard. Prefer the authenticated mcp__posthog-wizard__* MCP tools over raw HTTP — they are already authenticated for this project. Only fall back to other transports if no MCP tool covers the operation.',
                  mcpServers: inheritedMcpServerNames,
                  // SDK does not propagate the parent's disallowedTools to subagents
                  // (sdk.d.ts: AgentDefinition has its own disallowedTools, and
                  // `tools: undefined` means "inherit all"). Without this, a program
                  // that disallows wizard_ask still leaks it to dispatched subagents.
                  disallowedTools:
                    disallowedTools.length > 0 ? disallowedTools : undefined,
                },
              },
          // Load skills from project's .claude/skills/ directory
          settingSources: agentConfig.readOnly ? [] : ['project'],
          // The SDK approves file tools inside the project without canUseTool, so env files are
          // denied as rules, which the sandbox applies to commands too. Repo hooks would bypass both.
          settings: {
            disableAllHooks: true,
            permissions: { deny: [...ENV_FILE_DENY_RULES] },
          },
          // Enable all discovered skills. Omitting this is NOT "skills off" —
          // it just means no SDK auto-config — so we set 'all' explicitly to
          // preserve the prior behavior where 'Skill' in allowedTools exposed
          // everything under .claude/skills/. (SDK ≥0.2.133 deprecates passing
          // 'Skill' in allowedTools in favor of this option.)
          skills: agentConfig.readOnly ? [] : 'all',
          allowedTools,
          ...(disallowedTools.length > 0 ? { disallowedTools } : {}),
          sandbox: {
            enabled: true,
            // SDK 0.2.91 made failIfUnavailable default to true when enabled is
            // set, which would abort wizard runs on hosts that lack sandbox
            // dependencies (e.g. Linux without bubblewrap). Wizard targets a
            // broad set of user machines, so prefer graceful degradation —
            // commands still respect allowUnsandboxedCommands below.
            failIfUnavailable: false,
            allowUnsandboxedCommands: false,
            filesystem: {
              allowWrite: [
                '/' + agentConfig.workingDirectory,
                '/' + agentConfig.workingDirectory + '/**',
                '//tmp',
                '//tmp/**',
                '//private/tmp',
                '//private/tmp/**',
                // Package manager stores and toolchain installs — allow writes
                // so pnpm/npm/yarn/bun and version managers (corepack, volta)
                // can install packages and self-update without breaking the
                // user's existing setup.
                '~/Library/pnpm/**', // pnpm root (macOS) — store + .tools/ for packageManager pinning
                '~/.local/share/pnpm/**', // pnpm root (Linux)
                '~/.pnpm-store/**', // pnpm alternate store
                '~/.npm/**', // npm cache (covers _npx too)
                '~/.yarn/**', // yarn classic + berry cache
                '~/.bun/install/**', // bun cache + global installs
                '~/.cache/node/corepack/**', // corepack version downloads (Linux/macOS)
                '~/Library/Caches/node/corepack/**', // corepack on older macOS layouts
                '~/.volta/**', // Volta toolchain (referenced by workbench package.json)
                // Python — used by django/flask/fastapi wizards
                '~/.cache/pip/**',
                '~/Library/Caches/pip/**',
                '~/.cache/uv/**',
                '~/Library/Caches/uv/**',
                '~/.cache/pypoetry/**',
                '~/Library/Caches/pypoetry/**',
                // Ruby — used by rails wizard
                '~/.bundle/**',
                '~/.gem/**',
              ],
            },
            network: {
              allowedDomains: [
                'github.com',
                'api.github.com',
                'raw.githubusercontent.com',
                'release-assets.githubusercontent.com',
                'objects.githubusercontent.com',
                // The AWS mirror GitHub downloads fail over to
                // (fetch-retry.ts); without it the failover dies in the
                // sandbox exactly when GitHub is down.
                new URL(AWS_SKILLS_BASE_URL).hostname,
              ],
            },
          },
          env: {
            // Drop the ENTIRE ANTHROPIC_*/CLAUDE_CODE_* namespace from the
            // inherited env so no shell/settings value can leak into or outrank
            // the agent's routing; the wizard's own gateway routing is injected
            // fresh below. See agent-env-isolation.ts.
            ...sanitizeAgentSubprocessEnv(process.env),
            // Gateway routing — injected explicitly (initializeAgent set these on
            // process.env for in-process readers; the strip above removed them
            // from the inherited copy, so re-add the wizard's own values here).
            // From this run's resolved auth, not process.env: concurrent task
            // runs each write those globals, so re-reading them here would hand
            // a subprocess whichever run initialized last.
            ANTHROPIC_BASE_URL: agentConfig.gatewayAuth.gatewayUrl,
            ANTHROPIC_AUTH_TOKEN: agentConfig.gatewayAuth.token,
            CLAUDE_CODE_OAUTH_TOKEN: agentConfig.gatewayAuth.token,
            // Point the binary at an empty config dir so it cannot resolve a
            // stored Claude login (a `~/.claude/.credentials.json`) and send that
            // to the gateway, which 401s it. The env token above is then the only
            // credential it can find. See stored-login.ts. Shared by a resumed
            // query so it finds the transcript.
            CLAUDE_CONFIG_DIR: agentConfigDir,
            CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: 'true',
            // A background agent's result reaches us only as a summary, hiding its refusal.
            CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1',
            // The MCP config resolves this in the child; sending the value would
            // put it on the CLI's argv.
            POSTHOG_MCP_TOKEN:
              (await agentConfig.currentPosthogApiKey?.()) ??
              agentConfig.posthogApiKey,
            // SDK 0.3.142 made MCP servers connect in the background by default;
            // the agent may start its first turn before posthog-wizard is ready
            // (audit programs call audit_seed_checks on turn 1, integration
            // programs call load_skill_menu / install_skill). Restore the prior
            // blocking behavior so the SDK waits up to 5s for MCP connect before
            // turn 1.
            MCP_CONNECTION_NONBLOCKING: '0',
            // PostHog gateway headers: this run's properties blob.
            ANTHROPIC_CUSTOM_HEADERS: buildAgentEnv(
              agentConfig.wizardMetadata ?? {},
              agentConfig.wizardFlags ?? {},
              agentConfig.gatewayAuth.teamId,
            ),
          },
          canUseTool: (toolName: string, input: unknown) => {
            logToFile('canUseTool called:', { toolName, input });
            const result = wizardCanUseTool(
              toolName,
              input as Record<string, unknown>,
              {
                readOnly: agentConfig.readOnly,
                wizardAskPending: agentConfig.getPendingQuestion?.() != null,
                disallowedTools,
                onDebug: (line) => debugLine(emit, options, line),
                workingDirectory: agentConfig.workingDirectory,
              },
            );
            logToFile('canUseTool result:', result);
            return Promise.resolve(result);
          },
          systemPrompt: {
            type: 'preset',
            preset: 'claude_code',
            // Append the run's commandments rather than replacing the preset so
            // we keep default Claude Code behaviors. An orchestrator context is
            // present only on a task run — that is what picks the sequence.
            append: assembleCommandments({
              program: agentConfig.program,
              sequence: agentConfig.sequence,
              harness: Harness.anthropic,
            }),
          },
          tools: agentConfig.readOnly
            ? [...READ_ONLY_TOOLS]
            : { type: 'preset', preset: 'claude_code' },
          // Capture stderr from CLI subprocess for debugging
          stderr: (data: string) => {
            logToFile('CLI stderr:', data);
            debugLine(emit, options, 'CLI stderr:', data);
          },
          // Stop hook: collect remark, then allow stop
          hooks: {
            PreToolUse: [
              // The program's PostHog tool allowlist holds even with scanning off.
              ...(agentConfig.posthogTools
                ? [
                    createPostHogToolHook(
                      agentConfig.posthogTools,
                      POSTHOG_MCP_SERVER_NAME,
                    ),
                  ]
                : []),
              ...(warlockDisabled
                ? []
                : createPreToolUseYaraHooks(triageProvider, onYaraTerminate)),
            ],
            PostToolUse: warlockDisabled
              ? []
              : createPostToolUseYaraHooks(triageProvider, onYaraTerminate),
            Stop: [
              {
                hooks: [
                  createStopHook(
                    signals,
                    config?.requestRemark ?? true,
                    // The stream may not have delivered the last work reply yet.
                    (lastReply) => {
                      policyAbort(lastReply);
                      remarkTurn = true;
                    },
                  ),
                ],
                timeout: 30,
              },
            ],
            // The Agent tool's result is only the final report, which can hide an earlier refusal.
            SubagentStop: [
              {
                hooks: [
                  async (input: { agent_transcript_path?: string }) => {
                    policyAbort(
                      await transcriptRefusal(input.agent_transcript_path),
                    );
                    return {};
                  },
                ],
                timeout: 30,
              },
            ],
          },
        },
      });

      // Process the async generator
      try {
        for await (const message of response) {
          if (typeof message.session_id === 'string' && message.session_id) {
            sessionId = message.session_id;
          }
          // Log initial context size on the first assistant response so we can
          // detect sudden shifts in starting context (e.g. MCP schema bloat).
          if (!loggedInitialContext && message.type === 'assistant') {
            const usage = message.message?.usage as
              | {
                  input_tokens?: number;
                  cache_creation_input_tokens?: number;
                  cache_read_input_tokens?: number;
                }
              | undefined;
            if (usage) {
              const input = usage.input_tokens ?? 0;
              const cacheCreation = usage.cache_creation_input_tokens ?? 0;
              const cacheRead = usage.cache_read_input_tokens ?? 0;
              const initialTokens = input + cacheCreation + cacheRead;
              logToFile(
                `Initial context: ${initialTokens} tokens (input=${input}, cache_creation=${cacheCreation}, cache_read=${cacheRead})`,
              );
              analytics.wizardCapture('agent initial context', {
                initial_tokens: initialTokens,
                input_tokens: input,
                cache_creation_input_tokens: cacheCreation,
                cache_read_input_tokens: cacheRead,
              });
            }
            loggedInitialContext = true;
          }

          // Mirror the assistant turn into the authenticated project's AIO tab.
          // No-op when `--capture-aio` is off (dev/test builds only). Fire-and-
          // forget: failures are debug-logged inside the module and never touch
          // the stream loop.
          agentConfig.capture?.captureFromAnthropicSDKMessage(message);

          // Pass receivedSuccessResult so handleSDKMessage can suppress user-facing error
          // output for post-success cleanup errors while still logging them to file
          handleSDKMessage(
            message,
            options,
            spinner,
            signals,
            emit,
            receivedSuccessResult,
            tasks,
            agentConfig.suppressTaskRender ?? false,
            emitStepEvents,
            resolveStepKey,
          );
          if (message.type === 'assistant') {
            assistantErrorStatus =
              sdkErrorStatus(message.error) ?? assistantErrorStatus;
          }

          // [ABORT] detection: the skill emits "[ABORT] <reason>" when it
          // cannot complete the program. Kill the SDK query immediately —
          // the prompt doesn't need to cooperate with "and exit" because the
          // abort is enforced here. The reason is surfaced via the returned
          // AgentErrorType.ABORT so the runner can render a custom screen.
          if (
            abortCases.length > 0 &&
            !abortReason &&
            message.type === 'assistant'
          ) {
            const content = message.message?.content;
            if (Array.isArray(content)) {
              for (const block of content) {
                if (block.type === 'text' && typeof block.text === 'string') {
                  const reason = parseAbortReason(block.text);
                  if (reason) {
                    abortReason = reason;
                    logToFile(`Agent emitted [ABORT]: ${abortReason}`);
                    abortController.abort();
                    signalDone();
                    break;
                  }
                }
              }
            }
          }

          // The gateway's policy abort ends every program, from a work turn's
          // reply or a subagent's result (the Agent tool's result block).
          const blocks = message.message?.content;
          const messageType = (message as { type?: unknown }).type;
          for (const block of Array.isArray(blocks) ? blocks : []) {
            const shellBlock = block as
              | {
                  type: 'tool_use';
                  id: string;
                  name: string;
                  input?: { command?: unknown };
                }
              | { type: 'tool_result'; tool_use_id: string }
              | { type: 'text' };
            if (
              messageType === 'assistant' &&
              shellBlock.type === 'tool_use' &&
              shellBlock.name === 'Bash' &&
              typeof shellBlock.input?.command === 'string'
            ) {
              activeBashCalls.set(shellBlock.id, shellBlock.input.command);
              config?.onBashCommand?.(shellBlock.input.command);
            } else if (
              messageType === 'user' &&
              shellBlock.type === 'tool_result' &&
              activeBashCalls.delete(shellBlock.tool_use_id)
            ) {
              config?.onBashCommand?.([...activeBashCalls.values()].at(-1));
            }
            if (block.type === 'tool_use' && block.name === 'Agent') {
              subagentCallIds.add(block.id);
            } else if (message.type === 'assistant' && block.type === 'text') {
              policyAbort(block.text);
            } else if (
              message.type === 'user' &&
              block.type === 'tool_result' &&
              subagentCallIds.has(block.tool_use_id)
            ) {
              policyAbort(contentText(block.content));
            }
          }

          // 401 on a bearer past its refresh instant: it aged out, so re-mint
          // once and resume. Any other 401 is a bad credential: show the auth
          // error screen and exit.
          if (
            (message.type === 'assistant' &&
              sdkErrorStatus(message.error) === 401) ||
            (message.type === 'result' &&
              (sdkErrorStatus(message.api_error_status) === 401 ||
                sdkErrorStatus(message.status) === 401)) ||
            (message.type === 'result' &&
              Array.isArray(message.errors) &&
              message.errors.some(
                (error: unknown) => sdkErrorStatus(error) === 401,
              ))
          ) {
            signalDone();
            if (
              agentConfig.refreshGatewayAuth &&
              !reminted &&
              isPastRefresh(agentConfig.gatewayAuth) &&
              !agentConfig.signal?.aborted
            ) {
              logToFile(
                'Agent error: 401 on an aged gateway bearer; re-minting',
              );
              remintRequested = true;
              abortController.abort();
              break;
            }
            spinner.stop('Authentication failed');
            // Re-check at error time: a settings conflict can be the *real* cause
            // of a 401, distinct from bad PAT / wrong region / expired key.
            // Only the conflict case warrants telling the user to log out of
            // Claude Code.
            const authError = buildAuthErrorContext(
              options.installDir,
              agentConfig.gatewayAuth.gatewayUrl,
              os.homedir(),
              signals.apiKeySource,
            );
            // A refresh that already failed on a dead grant explains this 401
            // outright; without it the screen falls through to generic key-type
            // and scope advice that cannot apply.
            const sessionExpired = isGrantRevoked();
            const authCode = classifyAuthFailure({
              hasSettingsConflict: authError.hasSettingsConflict,
              usingManagedLogin: authError.usingManagedLogin,
              sessionExpired,
              apiKey: options.apiKey,
              gatewayRegion: authError.region,
              sessionRegion: options.cloudRegion,
            });
            logToFile('Agent error: 401, showing auth error screen', {
              ...authError,
              sessionExpired,
            });
            // The caller ends the run with this; the query is abandoned here
            // where the process used to exit.
            authFailure = {
              code: authCode,
              message: 'Authentication failed (401)',
              authErrorDetail: {
                hasSettingsConflict: authError.hasSettingsConflict,
                conflicts: authError.conflicts,
                usingManagedLogin: authError.usingManagedLogin,
                credentialPlaces: authError.credentialPlaces,
                sessionExpired,
                logFilePath: getLogFilePath(),
              },
              detail: {
                hasSettingsConflict: authError.hasSettingsConflict,
                conflictSources: authError.conflictSources,
                conflictKeys: authError.conflictKeys,
                conflicts: authError.conflicts,
                credentialPlaces: authError.credentialPlaces,
                sessionExpired,
                logFilePath: getLogFilePath(),
                gatewayUrl: authError.gatewayUrl,
                region: authError.region,
                usingManagedLogin: authError.usingManagedLogin,
                apiKeySource: authError.apiKeySource,
              },
            };
            abortController.abort();
            break;
          }

          try {
            middleware?.onMessage(message);
          } catch (e) {
            logToFile(
              `${AgentSignals.BENCHMARK} Middleware onMessage error:`,
              e,
            );
          }

          // Signal completion when result received
          if (message.type === 'result') {
            // Track successful results before any potential cleanup errors
            // The SDK may emit a second error result during cleanup due to a race condition
            if (message.subtype === 'success' && !message.is_error) {
              receivedSuccessResult = true;
              lastResultMessage = message;
            } else if (!receivedSuccessResult) {
              terminalFailure = sdkResultFailure(message);
              if (terminalFailure && assistantErrorStatus === 429) {
                terminalFailure = {
                  ...terminalFailure,
                  classification: AgentErrorType.RATE_LIMIT,
                };
              }
            }
            signalDone();
          }
        }
      } catch (error) {
        // The abort we asked for; anything else belongs to the outer catch.
        if (remintRequested) return 'remint';
        if (authFailure) return 'done';
        throw error;
      }
      return remintRequested ? 'remint' : 'done';
    };

    const refreshGatewayAuth = agentConfig.refreshGatewayAuth;
    if (
      (await runQuery()) === 'remint' &&
      refreshGatewayAuth &&
      !agentConfig.signal?.aborted &&
      !yaraViolationReason
    ) {
      // The subprocess froze the dead bearer in its env at spawn, so it cannot
      // be handed a new one: mint, then resume the session in a new one.
      reminted = true;
      remintRequested = false;
      abortController = new AbortController();
      if (agentConfig.signal?.aborted) abortController.abort();
      signals.forgetApiErrors();
      spinner.message('Renewing the gateway token...');
      const stale = agentConfig.gatewayAuth;
      // A refusal or failure here ends the run with its own message.
      agentConfig.gatewayAuth = await refreshGatewayAuth();
      if (agentConfig.signal?.aborted)
        return {
          kind: 'abort',
          classification: AgentErrorType.ABORT,
          message: 'Agent run cancelled',
        };
      logToFile(
        `Gateway token renewed after a 401 (${Math.round(
          (Date.now() - stale.refreshAtMs) / 1000,
        )}s past refresh); resuming session ${
          sessionId ?? '(none: fresh session)'
        }`,
      );
      analytics.wizardCapture('gateway token reminted', {
        resumed: sessionId !== undefined,
      });
      spinner.message(spinnerMessage);
      await runQuery(sessionId);
    }

    // A fresh bearer was rejected. The auth screen is already up; hand the
    // decided failure to the caller, which owns the exit.
    if (authFailure) {
      return { kind: 'decided_failure', failure: authFailure };
    }
    if (agentConfig.signal?.aborted && !yaraViolationReason) {
      return {
        kind: 'abort',
        classification: AgentErrorType.ABORT,
        message: 'Agent run cancelled',
      };
    }

    // A YARA hook detected a terminal violation and aborted the run.
    if (yaraViolationReason) {
      logToFile('Agent error: YARA_VIOLATION');
      spinner.stop('Security check stopped the setup');
      return { kind: 'failure', classification: AgentErrorType.YARA_VIOLATION };
    }

    // If the middleware caught an [ABORT] and aborted the SDK query, surface
    // it as a structured error before checking other signals.
    if (abortReason) {
      spinner.stop('Wizard aborted');
      return {
        kind: 'abort',
        classification: AgentErrorType.ABORT,
        message: abortReason,
      };
    }
    if (agentConfig.signal?.aborted) {
      spinner.stop('Wizard aborted');
      return {
        kind: 'abort',
        classification: AgentErrorType.ABORT,
        message: 'Agent run cancelled',
      };
    }

    if (timedOut) {
      spinner.stop('Agent run timed out');
      return {
        kind: 'failure',
        classification: AgentErrorType.AGENTIC_DETECTION_TIMEOUT,
        message: `Agent run timed out after ${timeoutMs! / 1000}s`,
      };
    }

    // Check for error markers in the agent's output
    if (signals.has('MCP_MISSING')) {
      logToFile('Agent error: MCP_MISSING');
      spinner.stop('Agent could not access PostHog MCP');
      return { kind: 'failure', classification: AgentErrorType.MCP_MISSING };
    }

    if (signals.has('RESOURCE_MISSING')) {
      logToFile('Agent error: RESOURCE_MISSING');
      spinner.stop('Agent could not access setup resource');
      return {
        kind: 'failure',
        classification: AgentErrorType.RESOURCE_MISSING,
      };
    }

    // A clean success result already arrived. The Claude SDK can emit a second
    // error result during teardown (e.g. "API Error: The socket connection was
    // closed unexpectedly" when the streaming connection drops on cleanup),
    // whose text lands in `signals` — so the API-error checks below would
    // escalate that teardown noise to a fatal error. A finished run is
    // finished; mirror the catch-path guard and complete successfully.
    if (receivedSuccessResult) {
      return completeWithSuccess();
    }

    if (terminalFailure) {
      spinner.stop(errorMessage);
      return terminalFailure;
    }

    // Check for API errors (rate limits, etc.)
    // Surface just the API error line(s), not the entire output
    const apiErrorMessage = signals.apiErrorMessage() ?? 'Unknown API error';

    if (signals.hasApiErrorStatus(429)) {
      logToFile('Agent error: RATE_LIMIT');
      spinner.stop('Rate limit exceeded');
      return {
        kind: 'failure',
        classification: AgentErrorType.RATE_LIMIT,
        message: apiErrorMessage,
      };
    }

    if (signals.hasApiError()) {
      logToFile('Agent error: API_ERROR');
      spinner.stop('API error occurred');
      return {
        kind: 'failure',
        classification: AgentErrorType.API_ERROR,
        message: apiErrorMessage,
      };
    }

    spinner.stop(errorMessage);
    return {
      kind: 'failure',
      classification: AgentErrorType.API_ERROR,
      message: 'SDK stream ended without a success result',
    };
  } catch (error) {
    // Signal done to unblock the async generator
    signalDone();

    // A YARA hook aborted the run (the SDK throws AbortError once the hook
    // calls abortController.abort()). Surface it before anything else so it is
    // never mistaken for a success-cleanup race or a generic abort.
    if (yaraViolationReason) {
      logToFile('Agent error: YARA_VIOLATION');
      spinner.stop('Security check stopped the setup');
      return { kind: 'failure', classification: AgentErrorType.YARA_VIOLATION };
    }

    // If the middleware caught an [ABORT] and triggered abortController.abort(),
    // the SDK will throw an AbortError — surface it as a clean abort result.
    if (abortReason) {
      spinner.stop('Wizard aborted');
      return {
        kind: 'abort',
        classification: AgentErrorType.ABORT,
        message: abortReason,
      };
    }

    if (agentConfig.signal?.aborted) {
      spinner.stop('Wizard aborted');
      return {
        kind: 'abort',
        classification: AgentErrorType.ABORT,
        message: 'Agent run cancelled',
      };
    }

    // If we already received a successful result, the error is from SDK cleanup
    // This happens due to a race condition: the SDK tries to send a cleanup command
    // after the prompt stream closes, but streaming mode is still active.
    // See: https://github.com/anthropics/claude-agent-sdk-typescript/issues/41
    if (receivedSuccessResult) {
      return completeWithSuccess(error as Error);
    }

    if (timedOut) {
      spinner.stop('Agent run timed out');
      return {
        kind: 'failure',
        classification: AgentErrorType.AGENTIC_DETECTION_TIMEOUT,
        message: `Agent run timed out after ${timeoutMs! / 1000}s`,
      };
    }

    // The SDK can throw after yielding a typed error result.
    if (terminalFailure) {
      spinner.stop(errorMessage);
      return terminalFailure;
    }

    // Check if we collected an error signal before the exception was thrown.
    // Surface just the API error line(s), not the entire output.
    const apiErrorMessage = signals.apiErrorMessage() ?? 'Unknown API error';

    if (signals.hasApiErrorStatus(429)) {
      logToFile('Agent error (caught): RATE_LIMIT');
      spinner.stop('Rate limit exceeded');
      return {
        kind: 'failure',
        classification: AgentErrorType.RATE_LIMIT,
        message: apiErrorMessage,
        error: error instanceof Error ? error : undefined,
      };
    }

    if (signals.hasApiError()) {
      logToFile('Agent error (caught): API_ERROR');
      spinner.stop('API error occurred');
      return {
        kind: 'failure',
        classification: AgentErrorType.API_ERROR,
        message: apiErrorMessage,
        error: error instanceof Error ? error : undefined,
      };
    }

    // No API error found, re-throw the original exception
    spinner.stop(errorMessage);
    emit({
      kind: 'log',
      level: 'error',
      message: `Error: ${(error as Error).message}`,
    });
    logToFile('Agent run failed:', error);
    debugLine(emit, options, 'Full error:', error);
    throw error;
  } finally {
    agentConfig.signal?.removeEventListener('abort', onExternalAbort);
    if (timeoutId) clearTimeout(timeoutId);
    // Always capture run duration, even on abort/error, so we can alert on
    // long runs where the user gave up before completion. A 401 never reached
    // this block before (the process exited first), so it still does not count.
    if (!receivedSuccessResult && !authFailure) {
      const durationMs = Date.now() - startTime;
      try {
        analytics.wizardCapture('agent aborted', {
          duration_ms: durationMs,
          duration_seconds: Math.round(durationMs / 1000),
          model: agentConfig.model,
          // Tells a gateway policy refusal apart from a program's [ABORT].
          ...(policyAborted ? { source: 'gateway_policy' } : {}),
          ...config?.analyticsProperties,
        });
      } catch {
        // Analytics must not replace the SDK outcome.
      }
    }
  }
}

/**
 * Handle SDK messages and provide user feedback
 *
 * @param receivedSuccessResult - If true, suppress user-facing error output for cleanup errors
 *                          while still logging to file. The SDK may emit a second error
 *                          result after success due to cleanup race conditions.
 */
/**
 * SDK >=0.3.142 replaced TodoWrite with four discrete Task* tools.
 * Create / Update mutate the task list; Get / List are read-only.
 */
export enum TaskTool {
  Create = 'TaskCreate',
  Update = 'TaskUpdate',
  Get = 'TaskGet',
  List = 'TaskList',
}

/**
 * Tools every program gets unless its ProgramConfig.disallowedTools says
 * otherwise. Programs add more via ProgramConfig.allowedTools (e.g.
 * `'Agent'` to opt into subagent dispatch). Skills and PostHog MCP tools
 * are enabled separately (skills option / mcpServers).
 */
/**
 * The PostHog MCP server's name in `mcpServers`, and so the prefix of the tool
 * the agent calls it by (`mcp__posthog-wizard__exec`). Named once because the
 * init handler has to recognise this server in the SDK's status report.
 */
export const POSTHOG_MCP_SERVER_NAME = 'posthog-wizard';

const READ_ONLY_TOOLS: readonly string[] = ['Read', 'Glob', 'Grep'];

/** wizardCanUseTool's env-file rule as SDK deny rules for the project; outside it, canUseTool sees the file tools. */
const ENV_FILE_DENY_RULES: readonly string[] = ['Read', 'Edit'].flatMap(
  (tool) => [
    `${tool}(.env*)`,
    ...TEMPLATE_ENV_FILE_NAMES.map((name) => `${tool}(!${name})`),
  ],
);

/** The SDK approves these itself inside the project; allowing them would hide calls outside it from canUseTool. */
const CAN_USE_TOOL_FILE_TOOLS: ReadonlySet<string> = new Set([
  'Read',
  'Write',
  'Edit',
  'Grep',
]);

export const BASE_ALLOWED_TOOLS: readonly string[] = [
  'Glob',
  'Bash',
  // Task list tools (replaced TodoWrite in 0.3.142). Commandments instruct
  // linear agents to call TaskCreate/TaskUpdate to surface progress in the TUI.
  ...Object.values(TaskTool),
  'ListMcpResourcesTool',
  // publish_program_result is opt-in: a program that writes the result lists it in allowedTools.
  ...Object.values(WIZARD_TOOL_NAMES).filter(
    (name) => name !== WIZARD_TOOL_NAMES.publishProgramResult,
  ),
];

/**
 * Resolve effective allow/disallow tool lists for an Anthropic SDK run.
 * Linear Task* tools are stripped and disallowed on orchestrator runs so
 * linear todo tools never pollute task sessions or their subagents.
 */
export function resolveRunToolLists(config: {
  sequence: Sequence;
  readOnly?: boolean;
  allowedTools?: readonly string[];
  disallowedTools?: readonly string[];
}): { allowedTools: string[]; disallowedTools: string[] } {
  const disallowedTools = [
    ...new Set([
      ...(config.disallowedTools ?? []),
      ...(config.sequence === Sequence.orchestrator
        ? Object.values(TaskTool)
        : []),
    ]),
  ];
  const disallow = new Set(disallowedTools);
  const allowedTools = (
    config.readOnly
      ? READ_ONLY_TOOLS
      : [...BASE_ALLOWED_TOOLS, ...(config.allowedTools ?? [])]
  ).filter((t) => !disallow.has(t) && !CAN_USE_TOOL_FILE_TOOLS.has(t));
  return { allowedTools, disallowedTools };
}

type TaskEntry = {
  id?: string;
  source?: string;
  content: string;
  status: string;
  activeForm?: string;
};

const taskSources = new WeakMap<Map<string, TaskEntry>, string>();

interface TaskStore {
  tasks: Map<string, TaskEntry>;
  sync: () => void;
  /** When true, emit a `wizard: step` event on each status transition. */
  emitStepEvents?: boolean;
  /** Supplies the stable `step_key` for that event, when the program defines one. */
  resolveStepKey?: (stepName: string | undefined) => string | undefined;
}

interface ToolUseBlock {
  type: 'tool_use';
  id: string;
  name: string;
  input?: unknown;
}

function handleTaskCreate(block: ToolUseBlock, store: TaskStore): void {
  const input = block.input as
    | { subject?: string; activeForm?: string }
    | undefined;
  if (!input?.subject) return;
  // Key by tool_use_id for now — the rekey to the SDK-assigned taskId happens
  // when the matching tool_result arrives.
  let source = taskSources.get(store.tasks);
  if (!source) {
    source = randomUUID();
    taskSources.set(store.tasks, source);
  }
  store.tasks.set(block.id, {
    id: randomUUID(),
    source,
    content: input.subject,
    status: 'pending',
    activeForm: input.activeForm,
  });
  store.sync();
}

function handleTaskUpdate(block: ToolUseBlock, store: TaskStore): void {
  const input = block.input as
    | {
        taskId?: string;
        subject?: string;
        status?: string;
        activeForm?: string;
      }
    | undefined;
  if (!input?.taskId) return;
  const existing = store.tasks.get(input.taskId);
  if (!existing) return;
  if (input.status === 'deleted') {
    store.tasks.delete(input.taskId);
  } else {
    // Per-step drop-off signal for programs that opt in via `trackStepProgress`
    // (threaded here as `emitStepEvents`). Emit `wizard: step` on each real
    // status transition so analytics can see how far a run got — even a silent
    // step (no wizard_ask) that dies mid-run surfaces as its last `in_progress`
    // with no matching `completed`. Generic: the step name is whatever the
    // agent set; the `command` tag already identifies the program.
    if (
      store.emitStepEvents &&
      input.status &&
      input.status !== existing.status &&
      (input.status === 'in_progress' || input.status === 'completed')
    ) {
      const keys = [...store.tasks.keys()];
      // The task's display label lives on `activeForm` (what the TUI renders,
      // e.g. "Checking access"); `content`/`subject` are typically empty on a
      // status-only TaskUpdate. Prefer the stored entry, then the update, so
      // the name is never null. Named `step_name` (not `step`): a bare
      // `properties.step` doesn't resolve in HogQL — `step_name` queries
      // cleanly, like `step_index` / `step_count`.
      const stepName =
        existing.activeForm ??
        input.activeForm ??
        existing.content ??
        input.subject;
      analytics.wizardCapture('step', {
        step_name: stepName,
        // The agent words its own labels, so `step_name` drifts run to run and a funnel keyed on
        // it quietly loses runs. Programs that care supply a mapping to a stable key; the ones
        // that don't ship this undefined, exactly as before.
        step_key: store.resolveStepKey?.(stepName),
        status: input.status,
        step_index: keys.indexOf(input.taskId),
        step_count: keys.length,
      });
    }
    store.tasks.set(input.taskId, {
      id: existing.id,
      source: existing.source,
      content: input.subject ?? existing.content,
      status: input.status ?? existing.status,
      activeForm: input.activeForm ?? existing.activeForm,
    });
  }
  store.sync();
}

function handleTaskGet(_block: ToolUseBlock, _store: TaskStore): void {
  // Read-only — the agent is querying state, not mutating it.
}

function handleTaskList(_block: ToolUseBlock, _store: TaskStore): void {
  // Read-only — the agent is querying state, not mutating it.
}

function dispatchTaskToolUse(block: ToolUseBlock, store: TaskStore): void {
  switch (block.name as TaskTool) {
    case TaskTool.Create:
      return handleTaskCreate(block, store);
    case TaskTool.Update:
      return handleTaskUpdate(block, store);
    case TaskTool.Get:
      return handleTaskGet(block, store);
    case TaskTool.List:
      return handleTaskList(block, store);
  }
}

/**
 * Pull the SDK-assigned task id off a SDKUserMessage.tool_use_result payload.
 * The SDK already deserialises TaskCreateOutput here, so the shape is the
 * structured `{ task: { id, subject } }` object — no JSON parsing needed.
 */
function extractTaskIdFromToolResult(result: unknown): string | undefined {
  if (!result || typeof result !== 'object') return undefined;
  const obj = result as Record<string, unknown>;
  const task = obj.task as Record<string, unknown> | undefined;
  if (task && typeof task.id === 'string') return task.id;
  if (typeof obj.taskId === 'string') return obj.taskId;
  if (typeof obj.id === 'string') return obj.id;
  return undefined;
}

/** A message's or tool_result's text, whether its content is a string or blocks. */
function contentText(content: unknown): string {
  if (!Array.isArray(content))
    return typeof content === 'string' ? content : '';
  return content.map((b: { text?: string }) => b.text ?? '').join('\n');
}

/** The first assistant reply in a subagent transcript that starts with the policy abort marker. */
async function transcriptRefusal(
  transcriptPath: string | undefined,
): Promise<string | undefined> {
  const raw = transcriptPath
    ? await readFile(transcriptPath, 'utf8').catch(() => '')
    : '';
  for (const line of raw.split('\n')) {
    if (!line.includes(AgentSignals.POLICY_ABORT)) continue;
    try {
      const entry = JSON.parse(line) as {
        type?: string;
        message?: { content?: unknown };
      };
      const text = contentText(entry.message?.content);
      if (entry.type === 'assistant' && policyAbortReason(text)) return text;
    } catch {
      // A line torn mid-write carries no reply.
    }
  }
  return undefined;
}

/**
 * Fallback id extractor for the inner tool_result block.content — used only
 * when message.tool_use_result is absent. In current SDK versions the inner
 * content is a human-readable string ("Task #1 created successfully: …") so
 * this path almost always returns undefined.
 */
function extractTaskIdFromResult(content: unknown): string | undefined {
  const tryParse = (s: string): string | undefined => {
    try {
      const parsed = JSON.parse(s);
      const id = parsed?.task?.id ?? parsed?.taskId ?? parsed?.id;
      return typeof id === 'string' ? id : undefined;
    } catch {
      return undefined;
    }
  };
  if (typeof content === 'string') return tryParse(content);
  if (Array.isArray(content)) {
    for (const block of content) {
      if (block?.type === 'text' && typeof block.text === 'string') {
        const id = tryParse(block.text);
        if (id) return id;
      }
    }
  }
  return undefined;
}

/**
 * Extracts a `TokenUsageDelta` for the hidden Ctrl+T token/cost HUD from an
 * SDK assistant message, or `null` when the message carries no usage (e.g.
 * a duplicate/retried turn). `message.message` is a BetaMessage (the raw
 * Anthropic API response), which carries `model` alongside `usage` — read
 * per turn, not from the run's nominal model, since a subagent dispatched
 * via the Agent tool can genuinely run on a different model than the main
 * session.
 */
function extractTokenUsageDelta(message: SDKMessage): TokenUsageDelta | null {
  const apiMessage = message.message as
    | {
        model?: string;
        usage?: {
          input_tokens?: number;
          output_tokens?: number;
          cache_read_input_tokens?: number;
          cache_creation_input_tokens?: number;
          cache_creation?: {
            ephemeral_5m_input_tokens?: number;
            ephemeral_1h_input_tokens?: number;
          };
        };
      }
    | undefined;
  const usage = apiMessage?.usage;
  if (!usage) return null;
  return {
    inputTokens: Number(usage.input_tokens ?? 0),
    outputTokens: Number(usage.output_tokens ?? 0),
    cacheReadTokens: Number(usage.cache_read_input_tokens ?? 0),
    cacheCreationTokens: Number(usage.cache_creation_input_tokens ?? 0),
    cacheCreation5m: Number(
      usage.cache_creation?.ephemeral_5m_input_tokens ?? 0,
    ),
    cacheCreation1h: Number(
      usage.cache_creation?.ephemeral_1h_input_tokens ?? 0,
    ),
    model: apiMessage?.model,
  };
}

/** A server entry in the SDK's `system/init` report. */
type McpServerStatus = { name: string; status: string };

/**
 * Report what the SDK did with our MCP servers, and capture it when the PostHog
 * one did not come up.
 *
 * The SDK connects `mcpServers` itself and drops a server it cannot reach — the
 * run continues, the tool is simply absent, and the agent finds out only by not
 * having it. What that looks like from outside is a run that collects every
 * credential and then tells the user to do the work by hand.
 *
 * The pi harness has captured `mcp setup failed` for a while (`harness/pi`), so
 * a pi run that lost the tool says so. The anthropic harness never did, even
 * though the SDK hands it a per-server verdict on the init message and this
 * code already had it in hand — it went to the log file and no further. A
 * warehouse run with zero creates therefore cost three investigations to
 * explain. The same event name and property shape as pi's, so one query covers
 * both harnesses.
 */
export function reportMcpSetup(message: {
  mcp_servers?: McpServerStatus[];
  tools?: string[];
}): void {
  const servers = message.mcp_servers ?? [];
  const posthog = servers.find((s) => s.name === POSTHOG_MCP_SERVER_NAME);
  const toolPrefix = `mcp__${POSTHOG_MCP_SERVER_NAME}__`;
  const hasTool = (message.tools ?? []).some((t) => t.startsWith(toolPrefix));

  // Connected and the tool is there — nothing to say.
  if (posthog?.status === 'connected' && hasTool) return;

  const reason = !posthog
    ? 'server missing from the SDK init report'
    : posthog.status !== 'connected'
    ? `server status: ${posthog.status}`
    : 'server connected but registered no tool';

  logToFile(`[anthropic] PostHog MCP unavailable — ${reason}`);
  analytics.wizardCapture('mcp setup failed', {
    harness: 'anthropic',
    scope: 'run',
    error: reason,
    // The whole roster, so a run that lost several servers is one event and
    // the PostHog one can still be told apart.
    mcp_servers: servers.map((s) => `${s.name}:${s.status}`).join(','),
  });
}

function handleSDKMessage(
  message: SDKMessage,
  options: WizardRunOptions,
  spinner: SpinnerHandle,
  signals: AgentOutputSignals,
  emit: ProgressEmitter,
  receivedSuccessResult = false,
  tasks?: Map<string, TaskEntry>,
  // The orchestrator owns the TUI task panel (it renders its queue). Suppress the
  // agent's own TaskCreate/TaskUpdate rendering so it does not clobber the queue.
  suppressTaskRender = false,
  // Opt-in per-step analytics, threaded from runAgent's `emitStepEvents`
  // (AgentRunDefinition.trackStepProgress). Off for every program that doesn't opt in.
  emitStepEvents = false,
  // Program-supplied label -> stable key mapping for the same events.
  resolveStepKey?: (stepName: string | undefined) => string | undefined,
): void {
  // Map preserves insertion order (the order the agent created the tasks).
  // Within that, group by status: completed first, then in_progress, then
  // everything else (pending). Array.prototype.sort is stable, so creation
  // order is preserved inside each group.
  const STATUS_RANK: Record<string, number> = {
    completed: 0,
    in_progress: 1,
  };
  const rank = (status: string): number => STATUS_RANK[status] ?? 2;
  const syncTasks = (): void => {
    if (!tasks || suppressTaskRender) return;
    const sorted = Array.from(tasks.values()).sort(
      (a, b) => rank(a.status) - rank(b.status),
    );
    emit({ kind: 'tasks', tasks: sorted.map((t) => ({ ...t })) });
  };
  logToFile(`SDK Message: ${message.type}`, JSON.stringify(message, null, 2));

  debugLine(emit, options, `SDK Message type: ${message.type}`);

  switch (message.type) {
    case 'assistant': {
      // Feed the hidden Ctrl+T token/cost HUD. Mirrors the benchmark
      // middleware's TokenTrackerPlugin/CacheTrackerPlugin extraction (no
      // dedup for SDK-retried turns — see addTokenUsage's doc comment), so
      // this stays live-updating for every run, not just `--benchmark`.
      const tokenUsageDelta = extractTokenUsageDelta(message);
      if (tokenUsageDelta) emit({ kind: 'usage', delta: tokenUsageDelta });

      // Extract text content from assistant messages
      const content = message.message?.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (block.type === 'text' && typeof block.text === 'string') {
            signals.push(block.text);

            // Check for [STATUS] markers
            const statusRegex = new RegExp(
              `^.*${AgentSignals.STATUS.replace(
                /[.*+?^${}()|[\]\\]/g,
                '\\$&',
              )}\\s*(.+?)$`,
              'm',
            );
            const statusMatch = block.text.match(statusRegex);
            if (statusMatch) {
              const statusText = statusMatch[1].trim();
              emit({ kind: 'status', message: statusText });
              spinner.message(statusText);
            }

            // Check for [DASHBOARD_URL] markers
            const dashboardRegex = new RegExp(
              `${AgentSignals.DASHBOARD_URL.replace(
                /[.*+?^${}()|[\]\\]/g,
                '\\$&',
              )}\\s*(\\S+)`,
              'm',
            );
            const dashboardMatch = block.text.match(dashboardRegex);
            if (dashboardMatch) {
              emit({
                kind: 'url',
                which: 'dashboard',
                url: dashboardMatch[1].trim(),
              });
            }

            // Check for [NOTEBOOK_URL] markers
            const notebookRegex = new RegExp(
              `${AgentSignals.NOTEBOOK_URL.replace(
                /[.*+?^${}()|[\]\\]/g,
                '\\$&',
              )}\\s*(\\S+)`,
              'm',
            );
            const notebookMatch = block.text.match(notebookRegex);
            if (notebookMatch) {
              emit({
                kind: 'url',
                which: 'notebook',
                url: notebookMatch[1].trim(),
              });
            }
          }

          // Intercept Task* tool_use blocks for task progression.
          // SDK >=0.3.142 replaced TodoWrite with TaskCreate/TaskUpdate/TaskGet/TaskList;
          // consumers must accumulate by task id rather than replacing a snapshot list.
          if (
            block.type === 'tool_use' &&
            tasks &&
            (Object.values(TaskTool) as string[]).includes(block.name)
          ) {
            dispatchTaskToolUse(block as ToolUseBlock, {
              tasks,
              sync: syncTasks,
              emitStepEvents,
              resolveStepKey,
            });
          }

          // Mirror the active tool into the Visualizer's "stage" indicator.
          if (block.type === 'tool_use') {
            const stage = classifyToolToStage((block as ToolUseBlock).name);
            if (stage) emit({ kind: 'stage', stage });
          }
        }
      }
      break;
    }

    case 'user': {
      // Rekey pending TaskCreate entries from tool_use_id to the SDK-assigned
      // taskId. The structured `{task: {id, subject}}` payload is at
      // message.tool_use_result (top-level); the inner content[].tool_result
      // blocks only carry the human-readable status text, which is not JSON.
      if (tasks && tasks.size > 0) {
        const content = message.message?.content;
        if (Array.isArray(content)) {
          for (const block of content) {
            if (
              block.type !== 'tool_result' ||
              typeof block.tool_use_id !== 'string' ||
              !tasks.has(block.tool_use_id)
            ) {
              continue;
            }
            const taskId =
              extractTaskIdFromToolResult(
                (message as { tool_use_result?: unknown }).tool_use_result,
              ) ?? extractTaskIdFromResult(block.content);
            // No taskId means we leave the entry under tool_use_id so it stays
            // visible; later TaskUpdate calls won't match it, but at least the
            // task list doesn't vanish.
            if (!taskId) continue;
            const entry = tasks.get(block.tool_use_id)!;
            tasks.delete(block.tool_use_id);
            tasks.set(taskId, entry);
            syncTasks();
          }
        }
      }
      break;
    }

    case 'result': {
      // Check is_error flag - can be true even when subtype is 'success'
      if (message.is_error) {
        logToFile('Agent result with error:', message.result);
        if (typeof message.result === 'string') {
          signals.push(message.result);
        }
        // Only show errors to user if we haven't already succeeded.
        // Post-success errors are SDK cleanup noise (telemetry failures, streaming
        // mode race conditions). Full message already logged above via JSON dump.
        if (message.errors && !receivedSuccessResult) {
          for (const err of message.errors) {
            emit({ kind: 'log', level: 'error', message: `Error: ${err}` });
            logToFile('ERROR:', err);
          }
        }
      } else if (message.subtype === 'success') {
        logToFile('Agent completed successfully');
        if (typeof message.result === 'string') {
          signals.push(message.result);
        }
      } else {
        logToFile('Agent result with error:', message.result);
        // Error result - only show to user if we haven't already succeeded.
        // Full message already logged above via JSON dump.
        if (message.errors && !receivedSuccessResult) {
          for (const err of message.errors) {
            emit({ kind: 'log', level: 'error', message: `Error: ${err}` });
            logToFile('ERROR:', err);
          }
        }
      }
      break;
    }

    case 'system': {
      if (message.subtype === 'init') {
        // Capture which credential the SDK authenticated with. A managed-login
        // source (`"/login managed key"`) means it used a stored Claude login
        // rather than the gateway token we injected — the prime suspect for a
        // subsequent 401 (consumed by the auth-error handler below).
        signals.recordApiKeySource(message.apiKeySource);
        logToFile('Agent session initialized', {
          model: message.model,
          tools: message.tools?.length,
          mcpServers: message.mcp_servers,
          apiKeySource: message.apiKeySource,
        });
        reportMcpSetup(message);
      }
      break;
    }

    default:
      // Log other message types for debugging
      debugLine(emit, options, `Unhandled message type: ${message.type}`);
      break;
  }
}
