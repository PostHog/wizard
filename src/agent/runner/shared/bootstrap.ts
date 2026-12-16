/**
 * Shared preparation for the runner pipeline.
 *
 * Runs before the fork into the linear or orchestrator arm: logging targets,
 * the gateway mint and the scan-triage classifier built on it. Everything the
 * caller must decide first — health gates, settings conflicts, authentication,
 * the AI opt-in gate, post-auth gates, feature flags, run tags, token refresh —
 * arrives already resolved in `ResolvedRunConfig` and `RunInput`.
 */

import {
  createTriageLLMProvider,
  type TriageGatewayAuth,
} from '../../triage-provider';
import {
  createTriageClassifier,
  type TriageProvider,
} from '../../triage-classifier';
import { gatewayAuth } from '../../gateway-session';
import { trackTriageProvider } from '../../yara-hooks';
import { currentAccessToken } from '@shared/oauth-session';
import { logToFile } from '@utils/debug';
import {
  CallType,
  IS_DEV,
  WIZARD_WARLOCK_DECISION_TRIAGE_FLAG_KEY,
  type Harness,
} from '@shared/constants';
import { VERSION } from '@shared/version';
import { mcpUrlFor } from '@shared/host-resolution';
import type { WizardRunOptions } from '@utils/types';
import { runMatchKeys } from './match-keys';
import type { BootstrapResult, ResolvedRunConfig, RunInput } from './types';

// ── Helpers ──────────────────────────────────────────────────────────

/** The option bag the agent interface and the middleware read. */
export function runOptions(input: RunInput): WizardRunOptions {
  return {
    installDir: input.installDir,
    debug: input.flags.debug,
    ci: input.flags.ci,
    benchmark: input.flags.benchmark,
    projectId: input.host.projectId,
    apiKey: input.host.apiKey,
    yaraReport: input.flags.yaraReport,
  };
}

/** The run's scan-triage provider: the decision classifier only when its flag is exactly 'true'. */
export function triageProviderFor(
  wizardFlags: Record<string, string>,
  auth: () => Promise<TriageGatewayAuth>,
  harness: Harness,
): TriageProvider {
  const provider =
    wizardFlags[WIZARD_WARLOCK_DECISION_TRIAGE_FLAG_KEY] === 'true'
      ? createTriageClassifier(auth)
      : createTriageLLMProvider(auth, harness);
  trackTriageProvider(provider);
  return provider;
}

// ── Prepare ───────────────────────────────────────────────────────────

/**
 * Shared setup for both arms: logging targets, then the gateway mint and the
 * triage classifier. Throws when the mint is refused, so the run fails before
 * any agent starts — the caller maps that the way it maps any unexpected error.
 */
export async function prepareRun(
  config: ResolvedRunConfig,
  input: RunInput,
): Promise<BootstrapResult> {
  const { skillsBaseUrl } = config;

  // Where this run actually points. The three services switch independently,
  // so otherwise "why did it use prod skills?" means reading three call sites.
  logToFile(
    `[agent-runner] targets build=${VERSION}${IS_DEV ? '/dev' : ''} ` +
      `skills=${skillsBaseUrl} ` +
      `mcp=${mcpUrlFor(input.flags.localMcp)} ` +
      `posthog=${input.host.baseUrl ?? 'region-resolved'}`,
  );

  const { credentials } = input;
  const { wizardFlags, wizardFlagPayloads, wizardMetadata, programId } = config;

  // Mint now so a refusal fails the boot before any agent starts. Later
  // readers re-resolve through the cache, which re-mints past the refresh
  // point.
  const currentGatewayAuth = () =>
    // TODO: the agent must not mint inference auth. It receives the
    // PostHog token here and derives a gateway token from it, re-minting near
    // expiry. Programs own credentials (stack plan 4.5): pass a resolved
    // inference-auth provider on RunInput.credentials and move
    // gateway-session.ts out of src/agent with it.
    currentAccessToken(credentials).then((token) =>
      gatewayAuth(credentials.host, token, programId),
    );
  await currentGatewayAuth();

  return {
    skillsBaseUrl,
    credentials,
    // Carried so per-task sessions re-resolve against the same program the boot
    // minted for, rather than digging it back out of the metadata bag.
    programId,
    handoffNotebook: config.handoffNotebook,
    // Read when the report is published, so it sees what the run detected.
    handoffAppendix: config.hooks?.buildReportAppendix
      ? () => config.hooks!.buildReportAppendix!(credentials)
      : undefined,
    wizardFlags,
    wizardFlagPayloads,
    wizardMetadata,
    project: input.project,
    matchKeys: () => runMatchKeys(config),
    // Resolved once, here: the only place holding both the run-level harness
    // and the gateway auth. Every skill install downstream reads it off boot.
    triageProvider: triageProviderFor(
      wizardFlags,
      async () => {
        const auth = await currentGatewayAuth();
        return {
          baseURL: auth.gatewayUrl,
          authToken: auth.token,
          teamId: auth.teamId,
          // `call_type` splits scan spend out of the program's agent cost,
          // the same tag the in-run triage provider carries.
          wizardMetadata: { ...wizardMetadata, call_type: CallType.yaraTriage },
          wizardFlags,
        };
      },
      config.binding.harness,
    ),
  };
}
