import { ErrorCodes, type ErrorCode } from './codes';
import type { ErrorCatalogEntry } from './types';

export const ERROR_CATALOG: Record<ErrorCode, ErrorCatalogEntry> = {
  [ErrorCodes.CliNodeVersion]: {
    group: 'cli',
    retry: 'no',
    description: 'Node.js runtime is older than the required range.',
  },
  [ErrorCodes.CliBadArgs]: {
    group: 'cli',
    retry: 'no',
    description: 'Unrecognized command or option.',
  },
  [ErrorCodes.CliFlagUnavailable]: {
    group: 'cli',
    retry: 'no',
    description: 'A dev-only flag or env var was passed to a published build.',
  },
  [ErrorCodes.CliInteractiveRequired]: {
    group: 'cli',
    retry: 'no',
    description:
      'The command requires an interactive terminal and has no non-interactive fallback.',
  },
  [ErrorCodes.CliAgentUseHog]: {
    group: 'cli',
    retry: 'no',
    description:
      'A coding agent started an interactive setup. Agents set up PostHog with `hog setup`.',
  },
  [ErrorCodes.CliNeedsClaudeCode]: {
    group: 'cli',
    retry: 'no',
    description:
      'No longer emitted. The command required Claude Code in a launcher build, before the MCP tutorial moved to Pi.',
  },
  [ErrorCodes.ArgsMissingApiKey]: {
    group: 'args',
    retry: 'no',
    description: 'Non-interactive run without --api-key.',
  },
  [ErrorCodes.ArgsMissingInstallDir]: {
    group: 'args',
    retry: 'no',
    description: 'Non-interactive run without --install-dir.',
  },
  [ErrorCodes.ArgsMissingEmail]: {
    group: 'args',
    retry: 'no',
    description:
      'No longer emitted. Signup run without --email, before account provisioning was removed.',
  },
  [ErrorCodes.ArgsSignupProvisionFailed]: {
    group: 'args',
    retry: 'yes',
    description:
      'No longer emitted. Account provisioning for --signup failed, before it was removed.',
  },
  [ErrorCodes.AuthKeyType]: {
    group: 'auth',
    retry: 'no',
    description: 'The API key has the wrong type or prefix for this mode.',
  },
  [ErrorCodes.AuthInvalidOrExpired]: {
    group: 'auth',
    retry: 'no',
    description: 'The credential was rejected by the LLM gateway or API.',
  },
  [ErrorCodes.AuthSessionExpired]: {
    group: 'auth',
    // Retryable, unlike its neighbours: a new run means a new login.
    retry: 'yes',
    description: 'The OAuth grant expired or was revoked mid-run.',
  },
  [ErrorCodes.AuthMissingScope]: {
    group: 'auth',
    retry: 'no',
    description: 'The personal API key lacks a scope the run requires.',
  },
  [ErrorCodes.AuthRegionMismatch]: {
    group: 'auth',
    retry: 'no',
    description: 'The resolved region does not match the credential.',
  },
  [ErrorCodes.AuthSettingsConflict]: {
    group: 'auth',
    retry: 'no',
    description:
      'No longer emitted. A Claude settings file overrode the gateway credential before the Claude Agent SDK was removed.',
  },
  [ErrorCodes.AuthStoredLoginConflict]: {
    group: 'auth',
    retry: 'no',
    description:
      'No longer emitted. The Claude Agent SDK used a stored Claude login instead of the gateway token before it was removed.',
  },
  [ErrorCodes.AuthProjectFetchFailed]: {
    group: 'auth',
    retry: 'yes',
    description: 'Fetching user or project data from the PostHog API failed.',
  },
  [ErrorCodes.AuthLoginFailed]: {
    group: 'auth',
    retry: 'yes',
    description:
      'The OAuth login failed for a reason other than a timeout or a denial.',
  },
  [ErrorCodes.AuthAccessDenied]: {
    group: 'auth',
    retry: 'no',
    description:
      'The user denied the wizard access on the OAuth consent screen.',
  },
  [ErrorCodes.EnvLocalServicesDown]: {
    group: 'env',
    retry: 'yes',
    description: 'A local dev target service is not running.',
  },
  [ErrorCodes.EnvServiceOutage]: {
    group: 'env',
    retry: 'yes',
    description: 'Blocking external services are down.',
  },
  [ErrorCodes.DetectBadDirectory]: {
    group: 'detect',
    retry: 'no',
    description:
      'The install directory is missing, not a directory, or unreadable.',
  },
  [ErrorCodes.DetectNoFramework]: {
    group: 'detect',
    retry: 'no',
    description:
      'No longer emitted. Framework auto-detection found no supported framework, before that became a nothing-to-set-up ending.',
  },
  [ErrorCodes.DetectUnsupportedVersion]: {
    group: 'detect',
    retry: 'no',
    description:
      'The detected framework version is below the supported minimum.',
  },
  [ErrorCodes.DetectUnsupportedPlatform]: {
    group: 'detect',
    retry: 'no',
    description: 'The project platform has no matching skill variant.',
  },
  [ErrorCodes.DetectNoPosthogSdk]: {
    group: 'detect',
    retry: 'no',
    description:
      'The program requires an installed PostHog SDK and none was found.',
  },
  [ErrorCodes.DetectSdkTooOld]: {
    group: 'detect',
    retry: 'no',
    description:
      "The project's PostHog SDK is below the program's minimum version.",
  },
  [ErrorCodes.DetectNoProjectFiles]: {
    group: 'detect',
    retry: 'no',
    description: 'The project has no files for the program to work on.',
  },
  [ErrorCodes.DetectNoSources]: {
    group: 'detect',
    retry: 'no',
    description: 'No data warehouse sources were found.',
  },
  [ErrorCodes.DetectNoPackageJson]: {
    group: 'detect',
    retry: 'no',
    description: 'The project has no package.json for the program to scan.',
  },
  [ErrorCodes.DetectNoSdks]: {
    group: 'detect',
    retry: 'no',
    description: 'None of the SDKs the program needs are installed.',
  },
  [ErrorCodes.DetectMissingStripe]: {
    group: 'detect',
    retry: 'no',
    description: 'Revenue analytics requires a Stripe SDK and none was found.',
  },
  [ErrorCodes.DetectUnclassified]: {
    group: 'detect',
    // A detect step reported a precondition failure we have no code for yet.
    // Every known cause is a property of the user's project, so retrying can
    // only burn budget — fail closed rather than inheriting `internal`'s 'yes'.
    retry: 'no',
    description: 'A detect step failed with a kind absent from the catalog.',
  },
  [ErrorCodes.DetectNothingToSetUp]: {
    group: 'detect',
    // Not a failure: a retry on the same repo ends the same way.
    retry: 'no',
    description:
      'The run found no project it can work in. Not a failure; `detail.reason` says why.',
  },
  [ErrorCodes.DetectIncomplete]: {
    group: 'detect',
    retry: 'no',
    description:
      'No project to work in was found, and discovery could not check the whole repo.',
  },
  [ErrorCodes.SkillMenuFetchFailed]: {
    group: 'skill',
    retry: 'yes',
    description: 'The context-mill skill menu could not be fetched.',
  },
  [ErrorCodes.SkillNotFound]: {
    group: 'skill',
    retry: 'no',
    description: 'The skill id is absent from the context-mill menu.',
  },
  [ErrorCodes.SkillDownloadFailed]: {
    group: 'skill',
    retry: 'yes',
    description: 'The skill download or extraction failed.',
  },
  [ErrorCodes.AgentAbort]: {
    group: 'agent',
    retry: 'case-by-case',
    description: 'The agent emitted an [ABORT] signal with a reason.',
  },
  [ErrorCodes.AgenticDetectionTimeout]: {
    group: 'agent',
    retry: 'yes',
    description: 'The agent run exceeded its configured time limit.',
  },
  [ErrorCodes.AgentMcpMissing]: {
    group: 'agent',
    retry: 'yes',
    description: 'The agent could not reach the PostHog MCP server.',
  },
  [ErrorCodes.AgentResourceMissing]: {
    group: 'agent',
    retry: 'yes',
    description: 'The agent could not access a setup resource.',
  },
  [ErrorCodes.AgentRateLimit]: {
    group: 'agent',
    retry: 'yes',
    description: 'The LLM gateway rate-limited the run.',
  },
  [ErrorCodes.AgentApiError]: {
    group: 'agent',
    retry: 'yes',
    description: 'The agent hit an API error other than a rate limit.',
  },
  [ErrorCodes.AgentYaraViolation]: {
    group: 'agent',
    retry: 'no',
    description: 'The security scanner terminated the run.',
  },
  [ErrorCodes.AgentDecisionCap]: {
    group: 'agent',
    retry: 'no',
    description: "The run's decision triage budget ran out.",
  },
  [ErrorCodes.AgentNoProgress]: {
    group: 'agent',
    retry: 'case-by-case',
    description: 'The agent ended without a single tool call.',
  },
  [ErrorCodes.AgentInvalidStructuredOutput]: {
    group: 'agent',
    retry: 'yes',
    description:
      'The agent ended a schema-bound run without output matching the schema.',
  },
  [ErrorCodes.AgentIncompleteTasks]: {
    group: 'agent',
    retry: 'case-by-case',
    description: 'The agent stopped with planned tasks still open.',
  },
  [ErrorCodes.AgentOrchestratorSkillVariantMissing]: {
    group: 'agent',
    retry: 'yes',
    description: 'The orchestrator could not download a needed skill variant.',
  },
  [ErrorCodes.AgentOrchestratorTasksFailed]: {
    group: 'agent',
    retry: 'case-by-case',
    description: 'The orchestrator queue drained with failed required tasks.',
  },
  [ErrorCodes.AgentOrchestratorTasksBlocked]: {
    group: 'agent',
    retry: 'case-by-case',
    description:
      'The orchestrator queue drained with no failed task but blocked ones that never ran.',
  },
  [ErrorCodes.AgentOrchestratorHollowRun]: {
    group: 'agent',
    retry: 'yes',
    description:
      "The orchestrator drained with zero tasks: the seed step got no usable model output, or the flow's frontmatter left no task to queue.",
  },
  [ErrorCodes.AgentOrchestratorSinkInvariant]: {
    group: 'agent',
    retry: 'no',
    description: 'The orchestrator plan failed the sink coverage invariant.',
  },
  [ErrorCodes.AgentOrchestratorTaskGraph]: {
    group: 'agent',
    retry: 'no',
    description:
      "The orchestrator could not queue the graph a flow's frontmatter declares.",
  },
  [ErrorCodes.AgentOrchestratorNoPlanner]: {
    group: 'agent',
    retry: 'no',
    description:
      'The program bundles no agent prompts, or they failed to load.',
  },
  [ErrorCodes.GatewayMintRefused]: {
    group: 'gateway',
    // 401 clears with a fresh login, 403 never.
    retry: 'case-by-case',
    description:
      'The PostHog backend refused to mint a gateway token for this run.',
  },
  [ErrorCodes.GatewayRunLimit]: {
    group: 'gateway',
    // Clears when the account's run window resets, not on an immediate re-run.
    retry: 'no',
    description:
      'The PostHog backend refused to mint a gateway token because the account has used its Wizard runs for now.',
  },
  [ErrorCodes.GatewayMintFailed]: {
    group: 'gateway',
    retry: 'yes',
    description:
      'The PostHog backend could not mint a gateway token: unreachable, a 5xx, or an unusable response.',
  },
  [ErrorCodes.SettingsUnfixableConflict]: {
    group: 'settings',
    retry: 'no',
    description:
      'No longer emitted. A Claude settings conflict could not be neutralized automatically before the Claude Agent SDK was removed.',
  },
  [ErrorCodes.InternalUnhandled]: {
    group: 'internal',
    retry: 'yes',
    description: 'An unexpected error escaped the pipeline.',
  },
};
