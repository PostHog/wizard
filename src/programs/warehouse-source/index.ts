import type { ProgramConfig } from '@programs/program-contract';
import type { ProgramRun } from '@programs/program-contract';
import type { ProgramSession } from '@programs/program-contract';
import { LONGER_ASK_TIMEOUT_MS } from '@shared/ask-policy';
import { WAREHOUSE_SOURCE_SCOPE_ADDITIONS } from '../shared/program-scopes';
import { WAREHOUSE_SOURCE_POSTHOG_TOOLS } from './scopes.js';
import {
  detectWarehousePrerequisites,
  WAREHOUSE_ABORT_CASES,
} from './detect.js';
import { getDetectedWarehouseSources } from '@services/warehouse-sources';

/** Inject the detected sources and the connect-page rule, which is stated here because it must hold whatever the skill release says. */
function buildPrompt(session: ProgramSession): string {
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
      'this overrides any instruction to collect a credential with ' +
      '`wizard_ask` or to create a source with a tool call. For each ' +
      'source, call `data-warehouse-source-connect-link` with its ' +
      '`source_type` and append `&return_to=index` to the `connect_url` it ' +
      'returns; with that parameter the page creates the source when the ' +
      'user saves it. Share every one of those links in one `wizard_ask`, ' +
      'plus the `index_url` as the place to connect several in a row, and ' +
      'ask the user to answer when they are done. Then you may call ' +
      '`external-data-sources-list` to report what was created. Never ask ' +
      'the user to paste a password, API key, token or connection string, ' +
      'and never put one in a tool argument; the tools that create a source ' +
      'from a tool argument are refused. Every source, OAuth ones included, ' +
      'goes to the connect page; this overrides any skill rule about source ' +
      'modes or deep links.',
    'Use the `kind` string exactly as printed above for `source_type` — ' +
      'PostHog rejects the display label.',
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
  posthogTools: WAREHOUSE_SOURCE_POSTHOG_TOOLS,
  // No health-check screen in the TUI flow; the run skips the readiness check.
  healthCheck: false,
  reportFile: 'posthog-warehouse-report.md',
  allowedTools: ['Agent'],
  run: (session: ProgramSession): Promise<ProgramRun> =>
    Promise.resolve({
      skillId: 'data-warehouse-source-setup',
      integrationLabel: 'data-warehouse-source-setup',
      customPrompt: () => buildPrompt(session),
      successMessage: 'Data warehouse source connected!',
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
  getDetectedWarehouseSources,
  DETECTED_WAREHOUSE_SOURCES_KEY,
} from '@services/warehouse-sources';
