import type { AbortCase } from '@agent/types';
import { ErrorCodes } from '@shared/errors';
import { createSkillProgram } from '../shared/skill-program';
import { firstEligible } from '../shared/project-exclusions';
import { MCP_ANALYTICS_POSTHOG_TOOLS } from '../shared/program-scopes';
import type {
  ProgramConfig,
  ProgramRun,
  ProgramSession,
} from '@programs/program-contract';
import type { Credentials } from '@shared/api';
import { OutroKind, type OutroData } from '@shared/outro';
import { relative } from 'path';
import { detectMcpServer } from '@services/detection';
import { McpDiscoveryHint } from '@services/mcp-servers';
import {
  MCP_SCAN_ERROR_KEY,
  MCP_SCAN_KEY,
  mcpAnalyticsTargetDir,
  mcpScan,
  mcpTarget,
  scanMcpAnalyticsProject,
} from './setup';
import { wizardCommand } from '@shared/launcher';

const MCP_ANALYTICS_REPORT_FILE = 'posthog-mcp-analytics-report.md';

/**
 * `[ABORT]` reasons the mcp-analytics skill emits when the project can't be
 * instrumented. Kept in sync with the stop conditions in the skill's
 * `description.md` (context-mill `context/skills/mcp-analytics`).
 */
export const MCP_ANALYTICS_ABORT_CASES: AbortCase[] = [
  {
    match: /^unsupported language for mcp analytics$/i,
    errorCode: ErrorCodes.DetectUnsupportedPlatform,
    message: 'Unsupported language for MCP analytics',
    body:
      'MCP analytics supports TypeScript/JavaScript (`@posthog/mcp`), Python ' +
      '(`posthog.mcp`, shipped inside the `posthog` package), Go ' +
      '(`posthogmcpsdk`, for servers built on the official go-sdk), Ruby ' +
      '(`PostHog::MCP`, shipped inside the `posthog-ruby` gem, experimental), ' +
      'and Rust (`posthog::mcp`, shipped inside the `posthog` crate, ' +
      'for servers built on rmcp, experimental). ' +
      "This project doesn't look like any of them, so there's nothing to " +
      'instrument. ' +
      'See https://posthog.com/docs/mcp-analytics for the supported setups.',
  },
  {
    match: /^no mcp server found$/i,
    message: 'No MCP server found',
    body:
      'This command instruments an existing MCP server with PostHog analytics, ' +
      'but no MCP server was found in this project. If you just want PostHog ' +
      `product analytics, run \`${wizardCommand()}\` instead.`,
  },
  {
    match: /^go mcp server is not built on the official go-sdk$/i,
    message: 'Go MCP server not built on the official go-sdk',
    body:
      'The Go SDK instruments servers built on the official ' +
      '`github.com/modelcontextprotocol/go-sdk`. This server uses another ' +
      'library, so there is no one-line setup. See ' +
      'https://posthog.com/docs/mcp-analytics/installation/go for the supported setup.',
  },
  {
    match: /^go toolchain older than 1\.25$/i,
    message: 'Go toolchain older than 1.25',
    body:
      '`posthogmcpsdk` needs Go 1.25 or later, and the installed toolchain ' +
      "couldn't switch to a newer one. Upgrade Go, then run the command again.",
  },
  {
    match: /^ruby mcp server is not built on the official mcp gem$/i,
    message: 'Ruby MCP server not built on the official mcp gem',
    body:
      'The Ruby SDK instruments servers built on the official `mcp` gem, or ' +
      'a custom dispatcher through `PostHog::MCP::Client`. This server uses ' +
      'another library. See https://posthog.com/docs/mcp-analytics/installation/ruby ' +
      'for the supported setups.',
  },
  {
    match: /^ruby older than 3\.0$/i,
    message: 'Ruby older than 3.0',
    body:
      '`PostHog::MCP` needs Ruby 3.0 or later. Upgrade Ruby, then run the ' +
      'command again.',
  },
  {
    match: /^ruby mcp gem older than 1\.4$/i,
    message: 'Ruby mcp gem older than 1.4',
    body:
      '`PostHog::MCP.instrument` needs the `mcp` gem at 1.4 or later. The ' +
      "wizard doesn't change your `mcp` version. Upgrade it, then run the " +
      'command again.',
  },
  {
    match: /^rust mcp server is not built on rmcp$/i,
    message: 'Rust MCP server not built on rmcp',
    body:
      'The Rust SDK instruments servers built on `rmcp`, the official Rust ' +
      'MCP SDK. This server uses another library or its own JSON-RPC router. ' +
      'See https://posthog.com/docs/mcp-analytics/installation/rust for the ' +
      'supported setups.',
  },
  {
    match: /^rmcp older than 3\.7$/i,
    message: 'rmcp older than 3.7',
    body:
      "`posthog::mcp` needs `rmcp` 3.7 or later. The wizard doesn't " +
      'change your `rmcp` version. Upgrade it, then run the command again.',
  },
  {
    match: /^rust toolchain older than 1\.88$/i,
    message: 'Rust toolchain older than 1.88',
    body:
      '`posthog` with the `mcp` feature needs Rust 1.88 or later. ' +
      'Upgrade Rust, then run the command again.',
  },
  {
    match: /^could not locate the server entry point$/i,
    message: 'Could not locate the MCP server entry point',
    body:
      "This project has MCP signals, but the agent couldn't find where the " +
      "server is constructed or requests are dispatched, so there's nowhere " +
      'safe to add instrumentation. See https://posthog.com/docs/mcp-analytics ' +
      'for the supported server styles, or point the wizard at the package ' +
      "that defines the server if it's in a monorepo subdirectory.",
  },
];

/**
 * `wizard mcp-analytics` — flat skill command.
 *
 * Instruments the user's own MCP server with the PostHog MCP SDK for its
 * language (TypeScript, Python, Go, Ruby, or Rust) so it reports `$mcp_*` analytics about
 * itself. This is the opposite of `wizard mcp add` (which installs the
 * PostHog MCP *server* into a coding agent) — keep the two distinct.
 *
 * Flat while instrumenting is the only action. If an uninstrument / `remove`
 * leaf ever lands, restructure into a family with `familyCommandFactory` and
 * publish each leaf as a `cliEntries` entry with `parentCommand:
 * 'mcp-analytics'` from context-mill — a deliberate breaking change, done then,
 * not pre-emptively.
 */
const skillProgram = createSkillProgram({
  skillId: 'mcp-analytics',
  command: 'mcp-analytics',
  id: 'mcp-analytics',
  posthogTools: MCP_ANALYTICS_POSTHOG_TOOLS,
  description: 'Add PostHog MCP Analytics to your MCP server',
  integrationLabel: 'mcp-analytics',
  customPrompt:
    "Instrument this project's MCP server with PostHog MCP analytics. Run the " +
    '`mcp-analytics` skill end-to-end: detect the language and server ' +
    'style, install the PostHog MCP SDK for that language (`@posthog/mcp` for ' +
    'TypeScript, `posthog` for Python, `posthogmcpsdk` for Go, `posthog-ruby` ' +
    'for Ruby, `posthog` (with `mcp` feature) for Rust), wrap the server ' +
    '(or use the custom-dispatcher client where the skill says so), wire the ' +
    'project API key and host, and verify. ' +
    'Make only additive changes — do not alter tool behavior. For a Ruby or ' +
    'Rust server, the report must open by saying that SDK is experimental ' +
    'and not officially supported. The final report ' +
    `is written to ./${MCP_ANALYTICS_REPORT_FILE}.`,
  successMessage: 'MCP analytics installed. Send your first tool call next.',
  reportFile: MCP_ANALYTICS_REPORT_FILE,
  docsUrl: 'https://posthog.com/docs/mcp-analytics',
  spinnerMessage: 'Setting up MCP analytics...',
  estimatedDurationMinutes: 5,
  abortCases: MCP_ANALYTICS_ABORT_CASES,
});
const skillRun = skillProgram.run as ProgramRun;

function outroData(reportFile: string, credentials: Credentials): OutroData {
  return {
    kind: OutroKind.Success,
    message: 'MCP analytics installed. Send your first tool call next.',
    reportFile,
    primaryLink: {
      label: 'Open MCP analytics',
      url: `${credentials.host.appHost.replace(/\/$/, '')}/project/${
        credentials.projectId
      }/mcp-analytics`,
    },
    nextSteps: {
      heading: 'Get your first data',
      items: [
        'Set the environment variables listed in the setup report, then start or redeploy your server.',
        'Connect your agent and invoke a tool that is safe to run.',
        'Open MCP analytics in the selected project to check that the tool call arrived.',
      ],
    },
    docsUrl: 'https://posthog.com/docs/mcp-analytics/installation',
  };
}

/** What the user selected before setup, and what the scan found when they left it to the agent. */
function targetGuidance(session: ProgramSession): string[] {
  const target = mcpTarget(session);
  // The run works in the project the wizard started in; a server below it is named by its path.
  const directory = relative(
    session.installDir,
    mcpAnalyticsTargetDir(session),
  );
  const workIn =
    directory === ''
      ? []
      : [
          `The server's application directory is ${JSON.stringify(
            directory,
          )}. Run its package manager and build commands there.`,
        ];
  if (target?.entryPoint) {
    return [
      ...workIn,
      `The user selected this server entry point: ${JSON.stringify(
        relative(session.installDir, target.entryPoint),
      )}. Verify it and instrument this server.`,
    ];
  }
  const guidance =
    target && !target.agentSearch
      ? [
          ...workIn,
          'The user selected this application directory. Resolve its launch and deployment entry points and follow local workspace imports. Keep instrumentation scoped to this application; do not instrument every consumer of a shared factory.',
        ]
      : [];
  const hint = mcpScan(session)?.discoveryHint;
  if (hint === McpDiscoveryHint.Launcher) {
    guidance.push(
      'This project appears to be an MCP launcher. Trace its imports and package metadata to locate the implementation source. Do not edit node_modules or generated dependency code. If the implementation is outside this checkout, explain where its source lives and what is needed to instrument it; do not report that no MCP server exists merely because this checkout delegates to a dependency.',
    );
  } else if (hint === McpDiscoveryHint.SharedLibrary) {
    guidance.push(
      'The quick scan found shared MCP library code, not an unambiguous server application. Find the runnable consumer before choosing where to instrument. Do not treat the shared constructor as consent to instrument all consumers.',
    );
  }
  return guidance;
}

export const config: ProgramConfig = {
  // A project that holds an MCP server.
  appliesTo: (traits) => (traits.mcpServers?.length ?? 0) > 0,
  exclusion: () => ({ reason: 'no-mcp-server', label: 'no MCP server found' }),
  defaultProject: firstEligible,
  rankWith: ['decisions'],
  decisions: ['is_mcp_server'],
  ...skillProgram,
  sdkFeature: 'mcpAnalytics',
  // Before setup, suggest server apps so a monorepo root doesn't instrument a shared helper.
  onReady: async (ctx) => {
    try {
      const scan = await scanMcpAnalyticsProject(ctx.session.installDir);
      ctx.setFrameworkContext(MCP_SCAN_KEY, scan);
      // The rule reads the servers from the same scan, so the picker and the program agree.
      await detectMcpServer(ctx, ctx.session.installDir, scan.candidates);
    } catch (error) {
      ctx.setFrameworkContext(
        MCP_SCAN_ERROR_KEY,
        error instanceof Error
          ? error.message
          : 'Could not read this directory.',
      );
    }
  },
  // Headless runs have no screen to offer the scan's suggestions, but the rule still reads its servers.
  ciPreRun: (session) =>
    detectMcpServer(
      {
        setMcpServerCandidates: (candidates) => {
          session.mcpServerCandidates = candidates;
        },
      },
      session.installDir,
    ),
  run: (session) =>
    Promise.resolve({
      ...skillRun,
      customPrompt: (ctx) =>
        [skillRun.customPrompt?.(ctx), ...targetGuidance(session)]
          .filter(Boolean)
          .join('\n'),
      buildOutroData: (_runSession, credentials) =>
        outroData(MCP_ANALYTICS_REPORT_FILE, credentials),
    }),
};

export {
  McpDiscoveryHint,
  type McpPackageSuggestions,
} from '@services/mcp-servers';
export {
  findMcpServers,
  resolveMcpTarget,
  type McpServerScan,
  type McpTarget,
} from '@services/mcp-servers';
export {
  MCP_SCAN_ERROR_KEY,
  MCP_SCAN_KEY,
  MCP_TARGET_KEY,
  mcpScan,
  scanMcpAnalyticsProject,
} from './setup';
