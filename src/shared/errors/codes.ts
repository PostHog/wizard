export const ErrorCodes = {
  CliNodeVersion: 'PHW_CLI_NODE_VERSION',
  CliBadArgs: 'PHW_CLI_BAD_ARGS',
  CliFlagUnavailable: 'PHW_CLI_FLAG_UNAVAILABLE',
  CliInteractiveRequired: 'PHW_CLI_INTERACTIVE_REQUIRED',
  CliAgentUseHog: 'PHW_CLI_AGENT_USE_HOG',
  /** No longer emitted: the MCP tutorial now runs on Pi. Kept because released codes stay in the catalog. */
  CliNeedsClaudeCode: 'PHW_CLI_NEEDS_CLAUDE_CODE',
  ArgsMissingApiKey: 'PHW_ARGS_MISSING_API_KEY',
  ArgsMissingInstallDir: 'PHW_ARGS_MISSING_INSTALL_DIR',
  /** No longer emitted: account provisioning is gone. Kept because released codes stay in the catalog. */
  ArgsMissingEmail: 'PHW_ARGS_MISSING_EMAIL',
  /** No longer emitted: account provisioning is gone. Kept because released codes stay in the catalog. */
  ArgsSignupProvisionFailed: 'PHW_ARGS_SIGNUP_PROVISION_FAILED',
  AuthKeyType: 'PHW_AUTH_KEY_TYPE',
  AuthMissingScope: 'PHW_AUTH_MISSING_SCOPE',
  AuthRegionMismatch: 'PHW_AUTH_REGION_MISMATCH',
  AuthInvalidOrExpired: 'PHW_AUTH_INVALID_OR_EXPIRED',
  /** The OAuth grant itself is gone — distinct from a merely expired token. */
  AuthSessionExpired: 'PHW_AUTH_SESSION_EXPIRED',
  /** No longer emitted: the Claude Agent SDK settings preflight was removed. Kept because released codes stay in the catalog. */
  AuthSettingsConflict: 'PHW_AUTH_SETTINGS_CONFLICT',
  /** No longer emitted: the Claude Agent SDK was removed in favor of Pi. Kept because released codes stay in the catalog. */
  AuthStoredLoginConflict: 'PHW_AUTH_STORED_LOGIN_CONFLICT',
  AuthProjectFetchFailed: 'PHW_AUTH_PROJECT_FETCH_FAILED',
  AuthLoginFailed: 'PHW_AUTH_LOGIN_FAILED',
  AuthAccessDenied: 'PHW_AUTH_ACCESS_DENIED',
  EnvLocalServicesDown: 'PHW_ENV_LOCAL_SERVICES_DOWN',
  EnvServiceOutage: 'PHW_ENV_SERVICE_OUTAGE',
  DetectBadDirectory: 'PHW_DETECT_BAD_DIRECTORY',
  /** No longer emitted: a run with no supported framework ends with `DetectNothingToSetUp`. Kept because released codes stay in the catalog. */
  DetectNoFramework: 'PHW_DETECT_NO_FRAMEWORK',
  DetectUnsupportedVersion: 'PHW_DETECT_UNSUPPORTED_VERSION',
  DetectUnsupportedPlatform: 'PHW_DETECT_UNSUPPORTED_PLATFORM',
  DetectNoPosthogSdk: 'PHW_DETECT_NO_POSTHOG_SDK',
  DetectSdkTooOld: 'PHW_DETECT_SDK_TOO_OLD',
  DetectNoProjectFiles: 'PHW_DETECT_NO_PROJECT_FILES',
  DetectNoSources: 'PHW_DETECT_NO_SOURCES',
  DetectNoPackageJson: 'PHW_DETECT_NO_PACKAGE_JSON',
  DetectNoSdks: 'PHW_DETECT_NO_SDKS',
  DetectMissingStripe: 'PHW_DETECT_MISSING_STRIPE',
  DetectUnclassified: 'PHW_DETECT_UNCLASSIFIED',
  /** Not a failure: the run found no project it can work in. `detail.reason` says why. */
  DetectNothingToSetUp: 'PHW_DETECT_NOTHING_TO_SET_UP',
  DetectIncomplete: 'PHW_DETECT_INCOMPLETE',
  SkillMenuFetchFailed: 'PHW_SKILL_MENU_FETCH_FAILED',
  SkillNotFound: 'PHW_SKILL_NOT_FOUND',
  SkillDownloadFailed: 'PHW_SKILL_DOWNLOAD_FAILED',
  AgentAbort: 'PHW_AGENT_ABORT',
  AgenticDetectionTimeout: 'PHW_AGENTIC_DETECTION_TIMEOUT',
  AgentMcpMissing: 'PHW_AGENT_MCP_MISSING',
  AgentResourceMissing: 'PHW_AGENT_RESOURCE_MISSING',
  AgentRateLimit: 'PHW_AGENT_RATE_LIMIT',
  AgentApiError: 'PHW_AGENT_API_ERROR',
  AgentYaraViolation: 'PHW_AGENT_YARA_VIOLATION',
  AgentDecisionCap: 'PHW_AGENT_DECISION_CAP',
  AgentNoProgress: 'PHW_AGENT_NO_PROGRESS',
  AgentInvalidStructuredOutput: 'PHW_AGENT_INVALID_STRUCTURED_OUTPUT',
  AgentIncompleteTasks: 'PHW_AGENT_INCOMPLETE_TASKS',
  AgentOrchestratorSkillVariantMissing:
    'PHW_AGENT_ORCHESTRATOR_SKILL_VARIANT_MISSING',
  AgentOrchestratorTasksFailed: 'PHW_AGENT_ORCHESTRATOR_TASKS_FAILED',
  AgentOrchestratorTasksBlocked: 'PHW_AGENT_ORCHESTRATOR_TASKS_BLOCKED',
  AgentOrchestratorHollowRun: 'PHW_AGENT_ORCHESTRATOR_HOLLOW_RUN',
  AgentOrchestratorSinkInvariant: 'PHW_AGENT_ORCHESTRATOR_SINK_INVARIANT',
  AgentOrchestratorTaskGraph: 'PHW_AGENT_ORCHESTRATOR_TASK_GRAPH',
  AgentOrchestratorNoPlanner: 'PHW_AGENT_ORCHESTRATOR_NO_PLANNER',
  /** The backend answered the mint with a deliberate refusal other than the run limit. */
  GatewayMintRefused: 'PHW_GATEWAY_MINT_REFUSED',
  /** The backend refused the mint because the account has used its Wizard runs for now (HTTP 429). */
  GatewayRunLimit: 'PHW_GATEWAY_RUN_LIMIT',
  /** The mint was unreachable, errored, or returned an unusable token. */
  GatewayMintFailed: 'PHW_GATEWAY_MINT_FAILED',
  /** No longer emitted: the Claude Agent SDK settings preflight was removed. Kept because released codes stay in the catalog. */
  SettingsUnfixableConflict: 'PHW_SETTINGS_UNFIXABLE_CONFLICT',
  InternalUnhandled: 'PHW_INTERNAL_UNHANDLED',
} as const;

export type ErrorCode = (typeof ErrorCodes)[keyof typeof ErrorCodes];

export const ERROR_CODE_PATTERN = /^PHW_[A-Z][A-Z0-9_]*$/;

export function isErrorCode(value: string): value is ErrorCode {
  return (Object.values(ErrorCodes) as string[]).includes(value);
}
