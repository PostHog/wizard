/**
 * Central environment variable access for the PostHog wizard.
 *
 * ── Build-time constants ────────────────────────────────────────────
 * Inlined by tsdown's `env` option at compile time. After build, the
 * runtime value of these env vars has zero effect on the wizard.
 *
 * ── Runtime variables ───────────────────────────────────────────────
 * Read through `runtimeEnv()` with a typed allowlist. This makes every
 * runtime dependency on the environment explicit and grep-able.
 *
 * ── Direct process.env access ───────────────────────────────────────
 * Reserved for subprocess environment configuration (writes) and
 * vendored code. Production source outside those cases should use
 * this module instead.
 */

/**
 * The on-CLI flag name. Intentionally ugly + undocumented; do not surface it in
 * `--help`, the README, or user-facing error messages.
 */
export const HEADLESS_FLAG = 'headless-DONOTUSE-EXPERIMENTAL';

// ── Build-time constants ─────────────────────────────────────────────
// tsdown replaces `process.env.NODE_ENV` with a string literal.
// After build these are just `"production"`, `false`, etc.

export const NODE_ENV = process.env.NODE_ENV as string;
export const IS_DEV =
  process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';

/**
 * True only in published/production builds. tsdown inlines
 * `process.env.NODE_ENV` as the literal `"production"` at build time, so this
 * collapses to `true` in `dist/` and stays `false` for `tsx`/dev/test runs
 * (where NODE_ENV is unset, `development`, or `test`). Used to gate features
 * that aren't supported in the shipped package — e.g. `--ci` mode.
 */
export const IS_PRODUCTION_BUILD = process.env.NODE_ENV === 'production';

/**
 * True in the archive hog runs. Its build script defines
 * `process.env.POSTHOG_WIZARD_HOG_ARCHIVE` as `"1"` when it bundles `dist/`,
 * and the archive leaves out the Claude Agent SDK.
 */
export const IS_HOG_ARCHIVE = process.env.POSTHOG_WIZARD_HOG_ARCHIVE === '1';

/** 'cloud' when launched with the experimental headless flag, else 'local' — resolved once from argv at launch. */
export const RUN_SURFACE: 'cloud' | 'local' = process.argv.some(
  (a) => a === `--${HEADLESS_FLAG}` || a.startsWith(`--${HEADLESS_FLAG}=`),
)
  ? 'cloud'
  : 'local';

// ── Runtime environment ──────────────────────────────────────────────

/**
 * Exhaustive allowlist of env vars the wizard reads at runtime.
 * Add new keys here when a new runtime dependency is needed.
 */
type RuntimeEnvKey =
  // CI-build-only flag overrides (see utils/ci-flag-overrides.ts).
  // Deliberately NOT POSTHOG_WIZARD_-prefixed: yargs .env('POSTHOG_WIZARD')
  // would claim it as an unknown CLI option and strict-reject the run.
  | 'WIZARD_CI_FLAG_OVERRIDES'
  | 'WIZARD_CI_EXCLUDE_TASKS'
  | 'WIZARD_CI_GATEWAY_TOKEN_FILE'
  | 'WIZARD_CI_GATEWAY_URL'
  // Wizard CLI configuration (yargs POSTHOG_WIZARD_ prefix)
  | 'POSTHOG_WIZARD_BENCHMARK_CONFIG'
  | 'POSTHOG_WIZARD_BENCHMARK_FILE'
  | 'POSTHOG_WIZARD_LOG_DIR'
  | 'POSTHOG_WIZARD_DEBUG'
  // Identity of the PostHog task run whose sandbox launched this wizard. Set by
  // the sandbox for every run it starts, agent or wizard. Deliberately NOT
  // POSTHOG_WIZARD_-prefixed, for the same reason as the two keys above:
  // yargs .env('POSTHOG_WIZARD') would claim them as CLI options and
  // .strictOptions() would reject the run unless the wizard also declared them,
  // which would tie every sandbox deploy to an npm release of this package.
  | 'POSTHOG_WIZARD_RUN_ID'
  | 'POSTHOG_TASK_RUN_ID'
  | 'POSTHOG_TASK_ID'
  | 'POSTHOG_HANDOFF_OUTPUT_PATH'
  // Where the sandbox reads the run's machine-readable result (publish_program_result).
  | 'POSTHOG_RESULT_OUTPUT_PATH'
  // The organization's PostHog account owner, when the sandbox knows one. Only
  // name and email, shown to the user in the run's report.
  | 'POSTHOG_ACCOUNT_OWNER_NAME'
  | 'POSTHOG_ACCOUNT_OWNER_EMAIL'
  // Local/CI escape hatch to disable Warlock scanning without the PostHog flag.
  | 'POSTHOG_WIZARD_WARLOCK_DISABLED'
  | 'DEBUG'
  // Agent / MCP
  | 'MCP_URL'
  | 'AI_AGENT'
  | 'AMP_CURRENT_THREAD_ID'
  | 'AUGMENT_AGENT'
  | 'CLAUDECODE'
  | 'CLAUDE_CODE_CHILD_SESSION'
  | 'CLINE_ACTIVE'
  | 'CODEX_CI'
  | 'CODEX_SANDBOX'
  | 'CODEX_THREAD_ID'
  | 'CURSOR_AGENT'
  | 'GEMINI_CLI'
  | 'GOOSE_TERMINAL'
  | 'OPENCODE'
  | 'OPENCODE_CLIENT'
  | 'POSTHOG_API_KEY'
  // Platform: terminal detection
  | 'TERM'
  | 'TERM_PROGRAM'
  | 'TERMINAL_EMULATOR'
  | 'CI'
  | 'WT_SESSION'
  | 'TERMINUS_SUBLIME'
  | 'ConEmuTask'
  // Platform: paths
  | 'APPDATA'
  | 'COPILOT_HOME'
  | 'OPENCODE_CONFIG_DIR'
  | 'XDG_CONFIG_HOME'
  // Platform: where MCP client CLIs are looked up (mcp-clients/trusted-binary.ts).
  | 'PATH'
  // Coding agent detection (shared/coding-agent.ts). HOG_AGENT is hog's override,
  // honored here so both tools agree on who is at the keyboard.
  | 'HOG_AGENT'
  | 'AI_AGENT'
  | 'CLAUDECODE'
  | 'CLAUDE_CODE'
  | 'CODEX_SANDBOX'
  | 'CODEX_CI'
  | 'CODEX_THREAD_ID'
  | 'CURSOR_AGENT'
  | 'GEMINI_CLI'
  | 'CLINE_ACTIVE'
  | 'OPENCODE'
  | 'OPENCODE_CLIENT'
  | 'AUGMENT_AGENT'
  | 'ANTIGRAVITY_AGENT'
  | 'COPILOT_MODEL'
  | 'COPILOT_ALLOW_ALL';

/** Read a runtime environment variable. Only allowlisted keys compile. */
export function runtimeEnv(key: RuntimeEnvKey): string | undefined {
  return process.env[key];
}

/**
 * The PostHog task run that launched this wizard, when one did. A cloud run's
 * sandbox exports both ids into the wizard's environment; every local run
 * leaves them undefined. Resolved once at launch, like RUN_SURFACE above.
 */
export const TASK_RUN_ID: string | undefined =
  runtimeEnv('POSTHOG_TASK_RUN_ID') || undefined;
export const TASK_ID: string | undefined =
  runtimeEnv('POSTHOG_TASK_ID') || undefined;

type CallingAgent =
  | 'amp'
  | 'augment'
  | 'claude-code'
  | 'cline'
  | 'codex'
  | 'cursor'
  | 'gemini-cli'
  | 'github-copilot'
  | 'goose'
  | 'opencode'
  | 'other'
  | 'unknown';

const CALLING_AGENT_SIGNALS_MOST_SPECIFIC_FIRST: ReadonlyArray<
  readonly [CallingAgent, readonly RuntimeEnvKey[]]
> = [
  ['amp', ['AMP_CURRENT_THREAD_ID']],
  ['cursor', ['CURSOR_AGENT']],
  ['codex', ['CODEX_THREAD_ID', 'CODEX_CI', 'CODEX_SANDBOX']],
  ['gemini-cli', ['GEMINI_CLI']],
  ['goose', ['GOOSE_TERMINAL']],
  ['opencode', ['OPENCODE', 'OPENCODE_CLIENT']],
  ['cline', ['CLINE_ACTIVE']],
  ['augment', ['AUGMENT_AGENT']],
  ['claude-code', ['CLAUDE_CODE_CHILD_SESSION', 'CLAUDECODE']],
];

const AI_AGENT_VALUE_PREFIXES: ReadonlyArray<readonly [string, CallingAgent]> =
  [
    ['amp', 'amp'],
    ['augment', 'augment'],
    ['claude', 'claude-code'],
    ['cline', 'cline'],
    ['codex', 'codex'],
    ['cursor', 'cursor'],
    ['gemini', 'gemini-cli'],
    ['github-copilot', 'github-copilot'],
    ['goose', 'goose'],
    ['opencode', 'opencode'],
  ];

function detectCallingAgent(): CallingAgent {
  const signalledAgent = CALLING_AGENT_SIGNALS_MOST_SPECIFIC_FIRST.find(
    ([, keys]) => keys.some((key) => runtimeEnv(key)),
  )?.[0];
  if (signalledAgent) return signalledAgent;
  const declaredAgent = runtimeEnv('AI_AGENT')?.trim().toLowerCase();
  if (!declaredAgent) return 'unknown';
  return (
    AI_AGENT_VALUE_PREFIXES.find(([prefix]) =>
      declaredAgent.startsWith(prefix),
    )?.[1] ?? 'other'
  );
}

export const CALLING_AGENT: CallingAgent = detectCallingAgent();
