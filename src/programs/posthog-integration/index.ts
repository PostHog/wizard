import {
  detectCloudflareTarget,
  detectMcpServer,
  detectPostHogIntegration,
  fetchCloudflareReference,
  noteDiscoveredWarehouseSources,
} from '@services/detection';
import type { ProgramConfig } from '@programs/program-contract';
import type { ProgramRun } from '@programs/program-contract';
import { AgentSignals, WIZARD_TOOL_NAMES } from '@agent';
import { shouldDisableAsk } from '@shared/ask-policy';
import type { ProgramSession } from '@programs/program-contract';
import { mayReportDiscovery } from '@shared/run-state';
import { OutroKind } from '@shared/outro';
import {
  DEFAULT_PACKAGE_INSTALLATION,
  SPINNER_MESSAGE,
} from '@programs/program-contract';
import { tryGetPackageJson, isUsingTypeScript } from '@utils/setup-utils';
import { analytics } from '@utils/analytics';
import { detectFramework } from '@services/detection';
import { RUN_SURFACE } from '@env';
import { gatherFrameworkContext } from '@services/detection';
import { noteDetectedFramework } from '@services/detection';
import {
  getProject,
  maySendDiscovery,
  sdkFeatureGaps,
} from '@services/project-discovery';
import { sdkUpgradeNextSteps } from '../shared/sdk-upgrade-steps';
import type {
  CiRunnerContext,
  RunnerContext,
  SdkFeature,
} from '@programs/program-contract';
import { FRAMEWORK_REGISTRY } from '@services/frameworks';
import { abortNoFrameworkDetected } from '../shared/abort-no-framework';
import {
  frameworkExclusion,
  HAS_POSTHOG,
  hasPostHog,
  isFrameworkApp,
} from '../shared/project-exclusions';
import {
  getSkillsBaseUrl,
  Harness,
  SETUP_REPORT_FILE,
  Sequence,
  WIZARD_DEFAULT_AIO_LOGS_FLAG_KEY,
  WIZARD_DEFAULT_MCP_ANALYTICS_FLAG_KEY,
  WIZARD_INTERACTION_EVENT_NAME,
} from '@shared/constants';
import { withUtm } from '@utils/links';
import type { HostResolution } from '@shared/host-resolution';
import { getDetectedWarehouseSources } from '@services/warehouse-sources';
import { buildCodingAgentPrompt } from './handoff.js';
import { EVENT_PLAN_FILE } from './constants.js';
import {
  WAREHOUSE_SOURCE_POSTHOG_TOOLS,
  WAREHOUSE_SOURCE_SCOPE_ADDITIONS,
} from '../shared/program-scopes';
import { detectUnambiguousAioSkill } from '../shared/detect-aio-skill';
import { wizardCommand } from '@shared/launcher';

const WAREHOUSE_SOURCES_DOCS_URL =
  'https://posthog.com/docs/data-warehouse/sources';

/** Task type of the seeded step below, matched against the drain's result. */
const WAREHOUSE_SEED_TASK_TYPE = 'warehouse';

/** The `integration-v2` flow's task that instruments the project's MCP server. */
const MCP_ANALYTICS_TASK_TYPE = 'mcp-analytics';

/** This flow's tasks by the product each sets up, for products with a PostHog SDK minimum. */
const SDK_FEATURE_TASKS: ReadonlyArray<readonly [string, SdkFeature]> = [
  ['error-tracking', 'errorTracking'],
  [MCP_ANALYTICS_TASK_TYPE, 'mcpAnalytics'],
  ['ai-observability', 'aiObservability'],
];

/** The products this run would set up for the project, among those with a PostHog SDK minimum. */
function offeredSdkFeatures(sess: ProgramSession): SdkFeature[] {
  return [
    'errorTracking',
    ...(sess.mcpServerCandidates.length > 0 ? ['mcpAnalytics' as const] : []),
    ...(getProject(sess).traits.callsLlmApi === 'yes'
      ? ['aiObservability' as const]
      : []),
  ];
}

/** Candidate paths the MCP fact names before it summarizes the rest. */
const MCP_FACT_PATH_LIMIT = 5;

/** The MCP step runs where the scan found a server and its launch flag reads 'true'. */
function mcpAnalyticsStepOn(
  flags: Record<string, string>,
  sess: ProgramSession,
): boolean {
  return (
    flags[WIZARD_DEFAULT_MCP_ANALYTICS_FLAG_KEY] === 'true' &&
    sess.mcpServerCandidates.length > 0
  );
}

/**
 * The AI Observability and Logs steps run unless their kill switch reads an
 * explicit 'false' or the run opted out of telemetry. An opted-out run asks for
 * no flags, so it would otherwise always get them.
 */
function aioLogsStepsOn(
  flags: Record<string, string>,
  sess: Pick<ProgramSession, 'noTelemetry'>,
): boolean {
  return (
    flags[WIZARD_DEFAULT_AIO_LOGS_FLAG_KEY] !== 'false' && !sess.noTelemetry
  );
}

/** The scan's candidates as the fact the planner and the mcp-analytics task read. */
function mcpServerFact(candidates: readonly string[]): string {
  const shown = candidates
    .slice(0, MCP_FACT_PATH_LIMIT)
    .map((path) => JSON.stringify(path))
    .join(', ');
  const more = candidates.length - MCP_FACT_PATH_LIMIT;
  return `MCP server candidates from the wizard's scan, examples last: ${shown}${
    more > 0 ? ` (and ${more} more)` : ''
  }`;
}

/** FrameworkContext key: context-mill's Cloudflare Workers reference, set when the project targets Workers. */
const CLOUDFLARE_REFERENCE_KEY = 'cloudflareReference';

/** The Workers reference as a fact, so every step of both sequences reads it. */
function cloudflareFacts(sess: ProgramSession): string[] {
  const reference = sess.frameworkContext[CLOUDFLARE_REFERENCE_KEY];
  if (typeof reference !== 'string') return [];
  return [
    `The project targets Cloudflare Workers. Do everything the framework reference asks, server hooks included. Where the two differ on code that runs in a Worker (reading env vars, creating the client, sending events before the Worker stops), follow this one:\n\n${reference}`,
  ];
}

/** Sources listed with their own link before the outro falls back to a summary line. */
const WAREHOUSE_LINK_LIMIT = 3;

/**
 * How many detected sources the seeded step is allowed to collect credentials
 * for.
 *
 * The step's cost to the user is one credential prompt per source, and the
 * wizard knows the count at seed time: detection keys off dependency and
 * `.env` key names, so an ordinary app can match a dozen sources it has no
 * intention of importing. Offering all of them asks a person to agree, up
 * front, to an interrogation whose length they cannot see — and the runs
 * offered more than a handful answer none of the prompts at all, while the
 * short ones are where every connected source comes from.
 *
 * So the step takes the first few and the outro carries them all as links,
 * which is the same trade {@link WAREHOUSE_LINK_LIMIT} already makes for a
 * list too long to read. Ordering is the registry's, which groups databases
 * ahead of the API-key SaaS that inflates the tail.
 */
const WAREHOUSE_SEED_LIMIT = 3;

/**
 * The app's new-source page, pre-selected to one source kind.
 *
 * `kind` is matched case-insensitively against the connector list, and a kind
 * the app cannot resolve lands on the source catalog rather than erroring. So a
 * source we detect but the app has not shipped a connector for still takes the
 * user somewhere useful.
 */
function warehouseSourceUrl(
  host: HostResolution,
  projectId: number | string,
  kind: string,
  utmContent = 'outro-warehouse',
): string {
  const path = `${
    host.appHost
  }/project/${projectId}/data-warehouse/new-source?kind=${encodeURIComponent(
    kind,
  )}`;
  return withUtm(path, utmContent);
}

/**
 * Outro suggestion for data sources found in the project but not connected.
 *
 * A pointer at the app, not an inline flow. Connecting a source needs
 * interactive credential collection, and chaining that as a second agent run
 * before the outro would let any of its terminal failure paths end the run
 * — costing the user the success outro and the post-outro MCP step on
 * a run where PostHog installed fine.
 *
 * Each source gets its own pre-filled link, because the alternative we shipped
 * first — naming the `wizard warehouse` command — asks the user to start a
 * second CLI run before they can connect anything. A link opens the form for
 * that one source. The command line stays for anyone who wants every source in
 * one pass, and it is the only route offered once the list is too long to read.
 *
 * Returns undefined when nothing was detected, so the outro is unchanged for
 * projects with no connectable source. Every detected source is listed,
 * including the ones the run's own warehouse step was given: that step reports
 * success once it has handled each source somehow, and handing the user a link
 * for one whose credentials never arrived is one of those outcomes. Nothing in
 * the run records which sources ended up connected, so the deterministic list
 * stays complete rather than dropping a source on the step's status.
 */
function buildWarehouseNextSteps(
  sess: ProgramSession,
  host: HostResolution,
  projectId: number | string,
): { heading: string; items: string[] } | undefined {
  const sources = getDetectedWarehouseSources(sess);
  if (sources.length === 0) return undefined;

  const listed = sources.slice(0, WAREHOUSE_LINK_LIMIT);
  const items = listed.map(
    (s) => `Connect ${s.label}: ${warehouseSourceUrl(host, projectId, s.kind)}`,
  );

  const remaining = sources.length - listed.length;
  if (remaining > 0) {
    items.push(`And ${remaining} more we found in this project.`);
  }
  items.push(`Connect them all at once with: ${wizardCommand()} warehouse`);

  return { heading: 'Query your other data in PostHog:', items };
}

/** The outro's next steps: products a too-old PostHog SDK skipped, then data sources to connect. */
function buildNextSteps(
  sess: ProgramSession,
  host: HostResolution,
  projectId: number | string,
): { heading: string; items: string[] } | undefined {
  const upgrades = sdkUpgradeNextSteps(sess, offeredSdkFeatures(sess));
  const warehouse = buildWarehouseNextSteps(sess, host, projectId);
  if (!upgrades || !warehouse) return upgrades ?? warehouse;
  return {
    heading: 'Next steps:',
    items: [...upgrades.items, ...warehouse.items],
  };
}

/**
 * The cloud run's report section for the detected data sources.
 *
 * A cloud run has nobody to answer a credential question, so it seeds no
 * warehouse task, and its host shows the run report but not the outro. This
 * section puts the outro's links in the report. Each link opens the source's
 * form in the browser, so no credential passes through the sandbox. Undefined
 * for every other run, which keeps the links in its outro.
 */
function cloudWarehouseReportSection(
  sess: ProgramSession,
  host: HostResolution,
  projectId: number | string,
): string | undefined {
  if (RUN_SURFACE !== 'cloud' || !shouldDisableAsk(sess)) return undefined;
  const sources = getDetectedWarehouseSources(sess);
  if (sources.length === 0) return undefined;

  return [
    '## Connect your data sources',
    '',
    'We found these data sources in your project. Open a link to connect one to PostHog:',
    '',
    ...sources.map(
      (s) =>
        `- [${s.label}](${warehouseSourceUrl(
          host,
          projectId,
          s.kind,
          'cloud-handoff',
        )})`,
    ),
    '',
    'To connect them all from your terminal, run `npx @posthog/wizard warehouse`.',
  ].join('\n');
}

/**
 * Prompt fragment asking the agent to note the detected data sources in the
 * setup report's checklist.
 *
 * Empty string when nothing was detected, so the prompt is byte-identical to
 * today for projects with no connectable source. Best-effort by nature — the
 * agent may word it differently or skip it. That is acceptable here precisely
 * because it is a note in a report: the outro `nextSteps` bullet carries the
 * same information deterministically, so nothing is lost if the agent drops it.
 */
function warehouseReportInstruction(sess: ProgramSession): string {
  const sources = getDetectedWarehouseSources(sess);
  if (sources.length === 0) return '';

  const labels = sources.map((s) => s.label).join(', ');
  return `Finally: this project also contains data sources PostHog can import (${labels}). In the setup report's "Verify before merging" checklist, add one item noting these were found and that \`${wizardCommand()} warehouse\` will connect them to PostHog's data warehouse. Do not attempt to set them up yourself in this run.`;
}

/**
 * The orchestrator task that connects the data sources detection found in the
 * project — the one step of the flow that stops to ask the user for
 * credentials. Queued here rather than by the planner: whether it belongs in
 * the run is a fact about the project the wizard already scanned, so a model
 * can neither invent it nor forget it.
 *
 * It runs at the end of the queue, not the start. Where exactly is the agent
 * prompt's business (`dependsOn` in the warehouse agent's frontmatter, resolved
 * by `seeded-deps.ts` once the planner has run) — this file only decides whether
 * the task belongs in the run at all.
 *
 * Empty when detection found no source, and in CI and any
 * other run where `wizard_ask` is disabled — a credential prompt nobody can
 * answer would burn the task's whole timeout and then fail the run. A cloud run
 * gets the links in its report instead, from {@link cloudWarehouseReportSection}.
 * Empty too when the login came back without the warehouse scopes: every source
 * call would be refused, so the offer could only end blocked. Capped at
 * {@link WAREHOUSE_SEED_LIMIT} sources; {@link buildWarehouseNextSteps} hands
 * every detected source over as an outro link.
 */
const warehouseSeedTasks: NonNullable<ProgramConfig['seedTasks']> = (sess) => {
  if (shouldDisableAsk(sess)) return [];
  const missingScopes = sess.credentials?.missingScopes ?? [];
  if (WAREHOUSE_SOURCE_SCOPE_ADDITIONS.some((s) => missingScopes.includes(s))) {
    return [];
  }
  const sources = getDetectedWarehouseSources(sess);
  if (sources.length === 0) return [];

  const offered = sources.slice(0, WAREHOUSE_SEED_LIMIT);
  const deferred = sources.length - offered.length;

  // The task is queued either way. A decline withholds reporting, not the
  // feature. See the matching gate in reportWarehouseSourcesDetected.
  if (mayReportDiscovery(sess)) {
    analytics.wizardCapture('orchestrator warehouse task queued', {
      warehouse_source_count: sources.length,
      warehouse_source_kinds: sources.map((s) => s.kind),
      // What the step was actually given, which is what its outcome is a rate
      // of. The two counts above stay the detection totals they have always
      // been, so the detection trend reads across this change.
      warehouse_offered_count: offered.length,
    });
  }
  return [
    {
      type: WAREHOUSE_SEED_TASK_TYPE,
      inputs: {
        sources: offered.map((s) => ({
          kind: s.kind,
          label: s.label,
          matchedSignal: s.matchedSignal,
        })),
      },
      notice: {
        title: 'Connect your data sources',
        // Two moments, and the copy has to name both. The answer is given here,
        // at the start of the run. The credential questions arrive at the end of
        // it, minutes later. So this must not read as "expect a prompt any
        // moment now", and equally must not read as "walk away for the run".
        body: [
          'We detected some warehouse sources we can connect to enrich your PostHog data. Answer now, and we connect them at the end of the run, after your code changes. We will send you a secure PostHog link to connect them at that point, and beep when we do.',
          ...(deferred > 0
            ? [
                `We found ${deferred} more we can connect. Those are listed with a link each at the end, so this step stays short.`,
              ]
            : []),
          "You can select [Skip] if you'd like to do this later in PostHog.",
        ],
        items: offered.map((s) => s.label),
        docsLabel: 'Learn more about warehouse sources',
        docsUrl: WAREHOUSE_SOURCES_DOCS_URL,
        prompt: 'Connect these during setup?',
        confirmLabel: 'Continue [Enter]',
        cancelLabel: 'Skip [Esc]',
      },
    },
  ];
};

export { EVENT_PLAN_FILE } from './constants.js';
export {
  EmailProviderOfferAnswer,
  emailProviderOffer,
  reportEmailProviderOfferAnswered,
  reportEmailProviderOfferShown,
  type EmailProviderOffer,
} from './email-provider-offer.js';
export {
  migrateEmail,
  migrationReportBlocked,
  migrationReportPath,
  migrationReportVersion,
  testEmail,
  type TestEmailOutcome,
} from './email-follow-up.js';

export const config: ProgramConfig = {
  // An app with a supported framework that PostHog is not in yet.
  appliesTo: (traits) => isFrameworkApp(traits) && !hasPostHog(traits),
  exclusion: (traits) =>
    hasPostHog(traits) ? HAS_POSTHOG : frameworkExclusion(traits),
  rankWith: ['decisions'],
  description: 'Set up PostHog SDK integration',
  id: 'posthog-integration',
  // Orchestrator on pi; a composed sub-run is linear. The binding routes only; models and efforts come from `DEFAULT_RUN_MODEL` unless `wizard-model-overrides` or a task's prompt sets one.
  binding: {
    sequence: Sequence.orchestrator,
    harness: Harness.pi,
  },
  agentFlow: 'integration-v2',
  agentPrompts: () => import('./agent-prompts').then((m) => m.AGENT_PROMPTS),
  handoffNotebook: true,
  eventPlanFile: EVENT_PLAN_FILE,
  onReady: (ctx) => detectPostHogIntegration(ctx),
  // Basic integration runs without structured user input; drop wizard_ask
  // so the model can't pop modal prompts mid-run. The runner forwards this
  // list to the general-purpose subagent as well, so dispatched subagents
  // can't reach around the parent and ask either.
  disallowedTools: [WIZARD_TOOL_NAMES.wizardAsk],
  // The orchestrator's warehouse task fetches connect links and lists sources; without the warehouse pair those calls 403.
  oauthScopeAdditions: [...WAREHOUSE_SOURCE_SCOPE_ADDITIONS],
  // PostHog's connect page takes the credentials and creates the source, so every warehouse tool but the listing ones is refused.
  deniedPosthogTools: {
    deniedPrefixes: ['external-data-', 'data-warehouse-', 'warehouse-'],
    allowed: WAREHOUSE_SOURCE_POSTHOG_TOOLS,
  },
  refuseTextAsks: true,

  seedTasks: warehouseSeedTasks,
  decisions: [
    'framework',
    'is_monorepo',
    'product_category',
    'calls_llm_api',
    'structured_logging',
    'otel_exporter',
    'server_runtime',
    'observability_stack',
  ],

  // AI Observability and Logs are a kill switch over a shipped default: only an
  // explicit 'false' or the telemetry opt-out excludes them. MCP analytics is a
  // launch flag: it needs 'true', so a failed flag fetch leaves it out, and a
  // server from the scan.
  excludedTaskTypes: (flags, sess) => [
    ...(aioLogsStepsOn(flags, sess) ? [] : ['ai-observability', 'logs']),
    ...(mcpAnalyticsStepOn(flags, sess) ? [] : [MCP_ANALYTICS_TASK_TYPE]),
    ...SDK_FEATURE_TASKS.filter(([, feature]) =>
      sdkFeatureGaps(sess, [feature]).some((gap) => gap.blocking),
    ).map(([type]) => type),
  ],
  // The MCP fact exists only beside its task, so no other task acts on it alone.
  detectedFacts: (flags, sess) => [
    ...(mcpAnalyticsStepOn(flags, sess)
      ? [mcpServerFact(sess.mcpServerCandidates)]
      : []),
    ...cloudflareFacts(sess),
  ],

  // CI-mode prerequisite work: the headless equivalent of the detect step's
  // onReady hook. Auto-detect the framework, then gather context.
  ciPreRun: async (
    session: ProgramSession,
    runner: CiRunnerContext,
  ): Promise<void> => {
    // The scan reads source files, so it runs beside framework detection.
    const mcpServer = detectMcpServer(
      {
        setMcpServerCandidates: (candidates) => {
          session.mcpServerCandidates = candidates;
        },
      },
      session.installDir,
    );

    const integration = await detectFramework(session.installDir);
    if (!integration) {
      abortNoFrameworkDetected();
    }
    session.integration = integration;
    analytics.setTag('integration', integration);

    const frameworkConfig = FRAMEWORK_REGISTRY[integration];
    session.frameworkConfig = frameworkConfig;

    const context = await gatherFrameworkContext(frameworkConfig, {
      installDir: session.installDir,
      debug: session.debug,
      ci: true,
      benchmark: session.benchmark,
      yaraReport: session.yaraReport,
    });
    for (const [key, value] of Object.entries(context)) {
      if (!(key in session.frameworkContext)) {
        session.frameworkContext[key] = value;
      }
    }
    noteDetectedFramework(session, frameworkConfig, context, runner.log);
    await noteDiscoveredWarehouseSources(session, runner.log);
    await mcpServer;
  },

  run: async (
    session: ProgramSession,
    runner: RunnerContext,
  ): Promise<ProgramRun> => {
    const config = session.frameworkConfig;
    if (!config) {
      abortNoFrameworkDetected();
    }

    const typeScriptDetected = isUsingTypeScript({
      installDir: session.installDir,
    });
    session.typescript = typeScriptDetected;
    analytics.setTag('typescript', typeScriptDetected);

    // Read package.json and resolve framework version
    const usesPackageJson = config.detection.usesPackageJson !== false;
    let frameworkVersion: string | undefined;

    if (usesPackageJson) {
      const packageJson = await tryGetPackageJson({
        installDir: session.installDir,
      });
      if (packageJson) {
        const { hasDeclaredDependency } = await import('@utils/package-json');
        if (!hasDeclaredDependency(config.detection.packageName, packageJson)) {
          runner.log.warn(
            `${config.detection.packageDisplayName} does not seem to be installed. Continuing anyway — the agent will handle it.`,
          );
        }
        frameworkVersion = config.detection.getVersion(packageJson);
      } else {
        runner.log.warn(
          'Could not find package.json. Continuing anyway — the agent will handle it.',
        );
      }
    } else {
      frameworkVersion = config.detection.getVersion(null);
    }

    // Analytics tags
    if (frameworkVersion && config.detection.getVersionBucket) {
      const versionBucket = config.detection.getVersionBucket(frameworkVersion);
      analytics.setTag(`${config.metadata.integration}-version`, versionBucket);
    }
    const versionWarning = config.detection.getVersionWarning?.({
      installDir: session.installDir,
    });
    if (versionWarning) runner.log.warn(versionWarning);
    // The same kill switch the orchestrator applies via excludedTaskTypes,
    // gated here for linear/composed runs, which assemble their own prompt —
    // without this, disabling the flag would not reach this path and the
    // prompt would still instruct installing the AIO and Logs skills. Only an
    // explicit 'false' or the telemetry opt-out excludes, so a failed flag fetch
    // keeps the default.
    const wizardFlags = await analytics.getAllFlagsForWizard();
    const skillCategoryInstruction = aioLogsStepsOn(wizardFlags, session)
      ? `Choose a skill from the \`integration\` category that matches this project's framework. Start with this framework skill; load the AI Observability and Logs skills when its workflow calls for them, and follow each installed skill's own steps to completion — framework first, then AI Observability, then Logs — before verification and the setup report. Both are included by default where applicable; the skills define applicability and how to report skipped work. These three categories — \`integration\`, \`ai-observability\`, \`logs\` — are the only ones this run uses. Do NOT load or install skills from any other category (llm-analytics, error-tracking, feature-flags, audit, etc.) — those are handled separately. In particular, \`ai-observability\` is the category for AI Observability; do not substitute \`llm-analytics\`.`
      : `Choose a skill from the \`integration\` category that matches this project's framework. The \`integration\` category is the ONLY one this run uses. Do NOT load or install skills from any other category (ai-observability, logs, llm-analytics, error-tracking, feature-flags, audit, etc.) — those are handled separately. If the installed skill's workflow contains an "AI Observability and Logs" section, skip that entire section: this run excludes both products.`;

    let analyticsTags: ProgramRun['analyticsTags'];
    if (await detectCloudflareTarget(session.installDir)) {
      const mayReport = maySendDiscovery(session);
      const reference = await fetchCloudflareReference(
        getSkillsBaseUrl(),
        mayReport,
      );
      session.frameworkContext[CLOUDFLARE_REFERENCE_KEY] = reference;
      if (mayReport) {
        analyticsTags = {
          cloudflare: 'true',
          cloudflare_reference_loaded: String(reference !== null),
        };
      }
    }

    const frameworkContext = session.frameworkContext;
    const contextTags = config.analytics.getTags(frameworkContext);
    Object.entries(contextTags).forEach(([key, value]) => {
      analytics.setTag(key, value);
    });

    const aioSkill =
      wizardFlags[WIZARD_DEFAULT_AIO_LOGS_FLAG_KEY] !== 'false'
        ? detectUnambiguousAioSkill(session.installDir)
        : undefined;

    return {
      integrationLabel: config.metadata.integration,
      analyticsTags,
      ...(aioSkill && {
        optionalTaskSkills: { 'ai-observability': [aioSkill] },
      }),
      additionalMcpServers: config.metadata.additionalMcpServers,
      detectPackageManager: config.detection.detectPackageManager,
      spinnerMessage: SPINNER_MESSAGE,
      successMessage: config.ui.successMessage,
      estimatedDurationMinutes: config.ui.estimatedDurationMinutes,
      reportFile: SETUP_REPORT_FILE,
      docsUrl: config.metadata.docsUrl,
      errorMessage: 'Integration failed',

      customPrompt: (ctx) => {
        const additionalLines = config.prompts.getAdditionalContextLines
          ? config.prompts.getAdditionalContextLines(frameworkContext)
          : [];
        const additionalContext =
          additionalLines.length > 0
            ? '\n' + additionalLines.map((line) => `- ${line}`).join('\n')
            : '';

        return `You have access to the PostHog MCP server which provides skills to integrate PostHog into this ${
          config.metadata.name
        } project.

Project context:
- PostHog Project ID: ${ctx.projectId}
- Framework: ${config.metadata.name} ${frameworkVersion || 'latest'}
- TypeScript: ${typeScriptDetected ? 'Yes' : 'No'}
- PostHog public token: ${ctx.projectApiKey}
- PostHog Host: ${ctx.host.apiHost}
- Project type: ${config.prompts.projectTypeDetection}
- Package installation: ${
          config.prompts.packageInstallation ?? DEFAULT_PACKAGE_INSTALLATION
        }${additionalContext}

Instructions (follow these steps IN ORDER - do not skip or reorder):

STEP 1: Call load_skill_menu (from the wizard-tools MCP server) with category: "integration" to see available framework skills.
   If the tool fails, emit: ${
     AgentSignals.ERROR_MCP_MISSING
   } Could not load skill menu and halt.

   ${skillCategoryInstruction}
   If no suitable integration skill is found, emit: ${
     AgentSignals.ERROR_RESOURCE_MISSING
   } Could not find a suitable skill for this project.

STEP 2: Call install_skill (from the wizard-tools MCP server) with the chosen skill ID (e.g., "integration-nextjs-app-router").
   Do NOT run any shell commands to install skills.
   If install_skill fails, emit on its own line: ${
     AgentSignals.SKILL_INSTALL_FAILED
   } <skill id — one-line reason>. Then CONTINUE and SKIP to STEP 5 the integration without the skill, following these steps and your knowledge of ${
          config.metadata.name
        } and PostHog's official docs, and note in the setup report that the skill could not be installed.

STEP 3: Load the installed skill's SKILL.md file to understand what references are available.

STEP 4: Follow the skill's program files in sequence. Look for numbered program files in the references (e.g., files with patterns like "1-", "2-", "3-"). Start with the first one and proceed through each step until completion. Each program file will tell you what to do and which file comes next. Never directly write PostHog tokens directly to code files; always use environment variables.

STEP 5: Set up environment variables for PostHog using the wizard-tools MCP server (this runs locally — secret values never leave the machine):
   - Use check_env_keys to see which keys the project already sets, and where. Omit filePath and it scans every .env file in the project, so you don't have to guess between .env, .env.local and a nested one. It answers { status, foundIn } per key: "present" means a real env file sets the key, while a key found only in a committed template (.env.example and friends) reads as "missing" — a template documents a key rather than setting it, and is never a file to write credentials into.
   - Use set_env_values to create or update the PostHog public token and host, using the appropriate environment variable naming convention for ${
     config.metadata.name
   }, which you'll find in example code. The tool will also ensure .gitignore coverage. Don't assume the presence of keys means the value is up to date. Write the correct value each time.
   - Reference these environment variables in the code files you create instead of hardcoding the public token and host.

Important: Use the detect_package_manager tool (from the wizard-tools MCP server) to determine which package manager the project uses, then run its install command to add the SDK. Do not manually search for lockfiles or config files. If a file already EXISTS, read it immediately before you edit or overwrite it — writing from a stale read causes a tool failure. Creating a brand-new file needs no prior read: never read a path that does not exist yet; just write it.

${warehouseReportInstruction(session)}
`;
      },

      postRun: async (sess, credentials) => {
        const envVars = config.environment.getEnvVars(
          credentials.projectApiKey,
          credentials.host.apiHost,
        );
        if (config.environment.uploadToHosting) {
          const { uploadEnvironmentVariablesStep } = await import(
            './upload-environment-variables/upload-step'
          );
          const uploadedEnvVars = await uploadEnvironmentVariablesStep(
            envVars,
            {
              integration: config.metadata.integration,
              installDir: sess.installDir,
              runner,
            },
          );
          if (uploadedEnvVars.length > 0) {
            analytics.capture(WIZARD_INTERACTION_EVENT_NAME, {
              action: 'wizard_env_vars_uploaded',
              integration: config.metadata.integration,
              variable_count: uploadedEnvVars.length,
              variable_keys: uploadedEnvVars,
            });
          }
        }
      },

      buildOutroNextSteps: (sess, credentials) =>
        buildNextSteps(sess, credentials.host, credentials.projectId),

      buildReportAppendix: (sess, credentials) =>
        cloudWarehouseReportSection(
          sess,
          credentials.host,
          credentials.projectId,
        ),

      buildOutroData: (sess, credentials) => {
        const envVars = config.environment.getEnvVars(
          credentials.projectApiKey,
          credentials.host.apiHost,
        );
        const changes = [
          ...config.ui.getOutroChanges(frameworkContext),
          Object.keys(envVars).length > 0
            ? 'Added environment variables to .env file'
            : '',
        ].filter(Boolean);

        return {
          kind: OutroKind.Success as const,
          message: 'Successfully installed PostHog!',
          changes,
          docsUrl: config.metadata.docsUrl,
          // `buildOutroNextSteps` carries the orchestrated case.
          nextSteps: buildNextSteps(
            sess,
            credentials.host,
            credentials.projectId,
          ),
          // Set once the agent mirrors the report into a notebook and emits [NOTEBOOK_URL].
          notebookUrl: sess.notebookUrl ?? undefined,
          // No report file — the prompt points at the notebook, when the run captured one.
          handoffPrompt: sess.notebookUrl
            ? buildCodingAgentPrompt(sess.notebookUrl)
            : undefined,
        };
      },
    };
  },
};
