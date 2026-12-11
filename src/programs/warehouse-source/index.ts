import { WIZARD_TOOL_NAMES } from '@agent';
import type { ProgramConfig } from '@programs/program-contract';
import type { ProgramRun } from '@programs/program-contract';
import type { ProgramSession } from '@programs/program-contract';
import { LONGER_ASK_TIMEOUT_MS } from '@shared/ask-policy';
import {
  CATALOG_HINTS_SCOPE_ADDITIONS,
  WAREHOUSE_SOURCE_POSTHOG_TOOLS,
  WAREHOUSE_SOURCE_SCOPE_ADDITIONS,
} from '../shared/program-scopes';
import {
  detectWarehousePrerequisites,
  WAREHOUSE_ABORT_CASES,
} from './detect.js';
import { getDetectedWarehouseSources } from '@services/warehouse-sources';
import {
  CATALOG_HINTS_POSTHOG_TOOLS,
  CATALOG_HINTS_TOOL,
  JOIN_CANDIDATES_TOOL,
  catalogHintsSection,
  wantsCatalogHints,
} from './catalog-hints.js';

function buildPrompt(session: ProgramSession): string {
  return [sourcesPrompt(session), catalogHintsSection(session)].join('\n\n');
}

/** Inject the detected sources and the connect-page rule, which is stated here because it must hold whatever the skill release says. */
function sourcesPrompt(session: ProgramSession): string {
  const sources = getDetectedWarehouseSources(session);
  if (sources.length === 0) {
    return 'Set up a data warehouse source for this project.';
  }

  const lines = sources.map(
    (s) => `- ${s.label} (kind: ${s.kind}) — ${s.matchedSignal}`,
  );

  return [
    'The wizard detected the following data warehouse sources in this project:',
    ...lines,
    '',
    'Each signal names the file it came from. Trust that path — the wizard ' +
      'read it. To confirm a key is set, call `check_env_keys` with the key ' +
      'names and no `filePath`; it scans every `.env` file in the project.',
    '',
    'Set these up in PostHog. Credentials never pass through the terminal: ' +
      'this overrides any instruction to collect a credential from the user ' +
      'or to create a source with a tool call. After the code work, call ' +
      '`connect_sources` once with the `kinds` of every source above. The ' +
      'wizard fetches each PostHog connect page and shows it to the user, ' +
      'who connects the sources in the browser; the page creates the source ' +
      'when the user saves it. The tool returns which pages the user opened ' +
      'and which sources PostHog lists as connected, and never a link: do ' +
      'not write a URL for any source. Report a source as connected only ' +
      'when the tool marks it connected; when its `connectedChecked` is ' +
      'false, call `external-data-sources-list` to see which sources exist. ' +
      'Never ' +
      'ask the user to paste a password, API key, token or connection ' +
      'string, and never put one in a tool argument; the tools that create a ' +
      'source from a tool argument are refused. Every source, OAuth ones ' +
      'included, goes to the connect page; this overrides any skill rule ' +
      'about source modes or deep links.',
    'Pass each `kind` string exactly as printed above — PostHog rejects ' +
      'the display label.',
  ].join('\n');
}

export const config: ProgramConfig = {
  rankWith: ['decisions'],
  decisions: ['owns_database'],
  command: 'warehouse',
  description: 'Detect and connect Data Warehouse sources',
  id: 'warehouse-source',
  skillId: 'data-warehouse-source-setup',
  onReady: (ctx) =>
    detectWarehousePrerequisites(ctx.session, ctx.setFrameworkContext),
  oauthScopeAdditions: WAREHOUSE_SOURCE_SCOPE_ADDITIONS,
  optionalScopeAdditions: (session) =>
    wantsCatalogHints(session) ? CATALOG_HINTS_SCOPE_ADDITIONS : [],
  posthogTools: WAREHOUSE_SOURCE_POSTHOG_TOOLS,
  // Only a run where the user chose the catalog step may read the connected tables and send hints.
  optionalPosthogTools: (session) =>
    wantsCatalogHints(session) ? CATALOG_HINTS_POSTHOG_TOOLS : [],
  // Subagents send the catalog hints of the tables they read. The parent drops most items when it has to copy them.
  subagentPosthogTools: (session) =>
    wantsCatalogHints(session)
      ? [CATALOG_HINTS_TOOL, JOIN_CANDIDATES_TOOL]
      : [],
  refuseTextAsks: true,
  // No health-check screen in the TUI flow; the run skips the readiness check.
  healthCheck: false,
  reportFile: 'posthog-warehouse-report.md',
  allowedTools: ['Agent', WIZARD_TOOL_NAMES.connectSources],
  disallowedTools: [WIZARD_TOOL_NAMES.wizardAsk],
  run: (session: ProgramSession): Promise<ProgramRun> =>
    Promise.resolve({
      skillId: 'data-warehouse-source-setup',
      integrationLabel: 'data-warehouse-source-setup',
      customPrompt: () => buildPrompt(session),
      successMessage: 'Data warehouse setup finished',
      reportFile: 'posthog-warehouse-report.md',
      docsUrl: 'https://posthog.com/docs/data-warehouse',
      spinnerMessage: 'Connecting your data source...',
      estimatedDurationMinutes: 5,
      // The user leaves the terminal to enter credentials in the browser.
      askTimeoutMs: LONGER_ASK_TIMEOUT_MS,
      // Rich links let the user open or copy the connect page URL whole.
      richLinks: true,
      abortCases: WAREHOUSE_ABORT_CASES,
    }),
  requires: ['posthog-integration'],
};

export {
  detectWarehousePrerequisites,
  WAREHOUSE_ABORT_CASES,
  type WarehouseDetectError,
} from './detect.js';
export {
  CATALOG_HINTS_CHOICE_KEY,
  CATALOG_HINTS_KEY,
  getCatalogHints,
  type CatalogHints,
  type CatalogHintsChoice,
} from './catalog-hints.js';
export {
  getDetectedWarehouseSources,
  DETECTED_WAREHOUSE_SOURCES_KEY,
} from '@services/warehouse-sources';
