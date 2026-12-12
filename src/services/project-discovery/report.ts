/**
 * The one place discovery is cleared to leave the machine. Runs only
 * when the user granted sharing (CI and headless runs grant it) and telemetry
 * is on.
 *
 * Called when consent resolves (the intro's Continue), after login, and once
 * the project is picked. Each part latches, so a run reports once:
 *   - the `warehouse sources detected` event, which needs no login
 *   - the report, which needs the login for its fingerprint and the pick for
 *     its discovery data. This hands it to the task stream, which posts it and
 *     puts the discovery data on the run's row, and sends the email providers
 *     it found on one event.
 */

import path from 'path';
import { mayReportDiscovery } from '@shared/run-state';
import { VERSION } from '@shared/version';
import { analytics } from '@utils/analytics';
import { logToFile } from '@utils/debug';
import type { WizardSession } from '../session/wizard-session';
import { detectedEmailProviders } from './email-providers';
import { workspaceFingerprint } from './fingerprint';
import { getDiscovery, type Discovery } from './discover';
import {
  buildDiscoveryData,
  MAX_PROJECT_PATH_LENGTH,
  type ProjectPick,
} from './discovery-data';
import { applyDiscoveryTags } from './tags';
import { toolsUnder } from './tools';
import { summarizePosthogSdks } from './traits/sdks';
import type { DiscoveryReport } from '../session/task-stream/types';
import type { DiscoveryData } from '@programs/program-contract';

/** The store surface reporting needs; `SessionStore` provides it. */
export type DiscoveryReportStore = {
  readonly session: WizardSession;
  markWarehouseSourcesReportedIfNeeded(): void;
  shareDiscovery(report: DiscoveryReport): void;
};

/** The deepest project that holds `file`, as a path from the workspace root. */
function projectOf(
  file: string | null,
  projectPaths: readonly string[],
): string | undefined {
  if (file === null) return undefined;
  let deepest: string | undefined;
  for (const projectPath of projectPaths) {
    if (projectPath.length > MAX_PROJECT_PATH_LENGTH) continue;
    const holds = projectPath === '.' || file.startsWith(`${projectPath}/`);
    if (
      holds &&
      (deepest === undefined || projectPath.length > deepest.length)
    ) {
      deepest = projectPath;
    }
  }
  return deepest;
}

export function buildDiscoveryReport(
  discovery: Discovery,
  projectId: number,
  /** The repo's projects and the pick. Each tool then names the project it sits in. */
  data?: DiscoveryData,
): DiscoveryReport {
  const projectPaths = discovery.projects.projects.map(
    (project) => project.path,
  );
  return {
    program: discovery.program,
    wizard_version: VERSION,
    // The folder the run started in, in every flag mode. A CI run's install dir may no longer be it.
    workspace_fingerprint: workspaceFingerprint(
      projectId,
      path.resolve(discovery.runDir),
    ),
    scanned_at: discovery.discoveredAt,
    complete: discovery.tools.complete,
    // Only the run project's tools: a sibling's never travel under this fingerprint.
    tools: toolsUnder(discovery.tools.tools, discovery.runProject).map(
      (tool) => {
        const project = data
          ? projectOf(tool.signals[0]?.file ?? null, projectPaths)
          : undefined;
        return {
          kind: tool.kind,
          signals: tool.signals,
          ...(project !== undefined && { app: project }),
        };
      },
    ),
    ...(data && { discovery: data }),
  };
}

/**
 * Report what the run may share. With `pick`, the project is settled: the
 * report is built with the discovery data and handed to the task stream.
 * `null` is the pick of a program that picks no project. Without it only the
 * tags and the events that need no pick go out.
 */
export function reportDiscovery(
  store: DiscoveryReportStore,
  pick?: ProjectPick | null,
): void {
  const { session } = store;
  if (session.noTelemetry) return;
  // Synchronous on purpose: callers rely on the event and its tags landing
  // before whatever they capture next.
  applyDiscoveryTags(session);
  store.markWarehouseSourcesReportedIfNeeded();

  if (!mayReportDiscovery(session)) return;
  const discovery = getDiscovery(session);
  let sdkSummary: ReturnType<typeof summarizePosthogSdks> | null = null;
  if (discovery) {
    try {
      sdkSummary = summarizeRunSdks(session, discovery);
    } catch (error) {
      logToFile('[discovery] sdk summary failed:', error);
    }
  }
  if (sdkSummary) applySdkTags(sdkSummary);

  const { credentials } = session;
  if (!credentials) return;

  // The report waits for the pick, so its discovery data names the project the run works in.
  if (pick === undefined || session.discoveryReport) return;
  // A failed tool match found nothing because it could not look. Posting its
  // empty list would read as "every tool was removed".
  if (!discovery || discovery.tools.failed) return;
  if (session.apiUser) reportEmailProviders(discovery);
  if (sdkSummary) analytics.wizardCapture('posthog sdks detected', sdkSummary);
  let data: DiscoveryData | undefined;
  try {
    data = buildDiscoveryData(session, pick);
  } catch (error) {
    // The report still goes out as it did, without the new part.
    logToFile('[discovery] discovery data failed:', error);
  }
  store.shareDiscovery(
    buildDiscoveryReport(discovery, credentials.projectId, data),
  );
}

function summarizeRunSdks(session: WizardSession, discovery: Discovery) {
  const prefix = session.runProject === '.' ? '' : `${session.runProject}/`;
  return summarizePosthogSdks(
    discovery.files.manifests.filter(
      (m) =>
        m.dir !== null &&
        (prefix === '' ||
          m.dir === session.runProject ||
          m.dir.startsWith(prefix)),
    ),
  );
}

function applySdkTags(summary: ReturnType<typeof summarizePosthogSdks>): void {
  analytics.setTag('has_existing_sdk', summary.has_existing_sdk);
  analytics.setTag('detected_sdk_count', summary.detected_sdk_count);
  if (summary.sdk_version_found) {
    analytics.setTag('sdk_version_found', summary.sdk_version_found);
  }
  if (summary.sdk_version_pin) {
    analytics.setTag('sdk_version_pin', summary.sdk_version_pin);
  }
}

function reportEmailProviders(discovery: Discovery): void {
  const providers = detectedEmailProviders(discovery);
  if (providers.length === 0) return;
  analytics.wizardCapture('email providers detected', {
    email_provider_kinds: providers.map((provider) => provider.kind),
  });
}
