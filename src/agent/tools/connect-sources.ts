import { randomUUID } from 'node:crypto';
import axios from 'axios';
import { ZodError } from 'zod';
import { fetchConnectLink, type Credentials } from '@shared/api';
import { isOnAppHost } from '@shared/host-resolution';
import {
  oauthCredentials,
  rotateAfterUnauthorized,
} from '@shared/oauth-session';
import { makeMutex } from '@utils/atomic-ledger';
import { logToFile } from '@utils/debug';
import type {
  AgentInteraction,
  ConnectResult,
  ConnectSourceLink,
} from '../progress';
import { WIZARD_TOOL_NAMES } from './tools';

export const CONNECT_SOURCES_TOOL_NAME = 'connect_sources';

export const MAX_CONNECT_SOURCE_KINDS = 12;

const CONNECT_LINK_SCOPE = 'external_data_source:read';

export function allowsConnectSources(
  allowedTools: readonly string[] | undefined,
): boolean {
  return (allowedTools ?? []).some(
    (name) =>
      name === WIZARD_TOOL_NAMES.connectSources ||
      name === CONNECT_SOURCES_TOOL_NAME,
  );
}

export const CONNECT_SOURCES_DESCRIPTION =
  'Show the user the PostHog page where each detected warehouse source is connected, and wait while they open them. ' +
  'Pass only the source kinds (PostHog source types such as "Postgres" or "Stripe"); the wizard fetches each link from PostHog and shows it, so you never see, write or repeat a URL. ' +
  'The result says whether the user finished or skipped, which sources they opened, and which kinds failed and why. ' +
  'Opening a page does not mean the source was saved; never claim a source is connected. ' +
  'An "unavailable" outcome means nobody can answer in this run: list the sources in your report instead.';

export const CONNECT_SOURCES_KINDS_DESCRIPTION = `The PostHog source types to connect, 1 to ${MAX_CONNECT_SOURCE_KINDS}, each once.`;

export type ConnectSourcesAnswerer = NonNullable<
  AgentInteraction['connectSources']
>;

export type ConnectSourcesOutcome = {
  outcome: ConnectResult['outcome'] | 'unavailable';
  sources: Array<{ kind: string; opened: boolean }>;
  failed: Array<{ kind: string; reason: string }>;
};

const SKIPPED_ANSWER: ConnectResult = { outcome: 'skipped', opened: [] };

const SOURCE_KIND = /^[A-Za-z0-9]{1,64}$/;
const WAREHOUSE_PATH = /^\/project\/\d+\/data-warehouse(\/|$)/;

function appHostHref(url: string, appHost: string): string | undefined {
  if (!isOnAppHost(url, appHost)) return undefined;
  const link = new URL(url);
  if (link.username || link.password) return undefined;
  if (!WAREHOUSE_PATH.test(link.pathname)) return undefined;
  return link.href;
}

export function connectSourcesRefusal(kinds: readonly string[]): string | null {
  if (kinds.length === 0 || kinds.length > MAX_CONNECT_SOURCE_KINDS) {
    return `Error: pass between 1 and ${MAX_CONNECT_SOURCE_KINDS} source kinds.`;
  }
  if (kinds.some((kind) => kind.trim() === '')) {
    return 'Error: a source kind is empty.';
  }
  if (kinds.some((kind) => !SOURCE_KIND.test(kind))) {
    return 'Error: a source kind is a PostHog source type name, letters and digits only.';
  }
  if (new Set(kinds).size !== kinds.length) {
    return 'Error: each source kind may appear only once.';
  }
  return null;
}

export function createConnectSourcesAnswerer(
  interaction: AgentInteraction | undefined,
  options: { timeoutMs: number; beforeShow?: () => void },
): ConnectSourcesAnswerer | undefined {
  const connect = interaction?.connectSources;
  if (!connect) return undefined;
  const oneScreenAtATime = makeMutex();
  const showUntilAnsweredOrAbandoned: ConnectSourcesAnswerer = async (
    request,
    { signal },
  ) => {
    options.beforeShow?.();
    const controller = new AbortController();
    const abandon = () => controller.abort();
    const abandoned = new Promise<ConnectResult>((resolve) => {
      controller.signal.addEventListener(
        'abort',
        () => resolve(SKIPPED_ANSWER),
        { once: true },
      );
    });
    const timer = setTimeout(abandon, options.timeoutMs);
    signal.addEventListener('abort', abandon, { once: true });
    if (signal.aborted) abandon();
    try {
      return await Promise.race([
        connect(request, { signal: controller.signal }),
        abandoned,
      ]);
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abandon);
    }
  };
  return (request, context) =>
    oneScreenAtATime(() => showUntilAnsweredOrAbandoned(request, context));
}

const statusOf = (error: unknown): number | undefined =>
  axios.isAxiosError(error) ? error.response?.status : undefined;

function describeFailure(error: unknown): string {
  if (error instanceof ZodError) return 'unexpected response from PostHog';
  const status = statusOf(error);
  if (status === 401) return 'PostHog rejected the login';
  if (status === 403) return 'PostHog denied access';
  if (status === 400) return 'unknown source kind';
  if (status !== undefined) return `PostHog returned HTTP ${status}`;
  return 'the request to PostHog failed';
}

const everyKindFailed = (
  kinds: readonly string[],
  reason: string,
): ConnectSourcesOutcome => ({
  outcome: 'skipped',
  sources: [],
  failed: kinds.map((kind) => ({ kind, reason })),
});

export async function connectSources(
  kinds: readonly string[],
  deps: { answerer?: ConnectSourcesAnswerer; signal?: AbortSignal },
): Promise<ConnectSourcesOutcome> {
  if (!deps.answerer) {
    return { outcome: 'unavailable', sources: [], failed: [] };
  }
  const signal = deps.signal ?? new AbortController().signal;
  const login = await oauthCredentials();
  if (!login) return everyKindFailed(kinds, 'not logged in to PostHog');
  if (login.missingScopes?.includes(CONNECT_LINK_SCOPE)) {
    return everyKindFailed(
      kinds,
      `the login lacks the ${CONNECT_LINK_SCOPE} permission`,
    );
  }

  let credentials: Credentials = login;
  let hasRotated = false;
  const fetchAsCurrentLogin = (kind: string) =>
    fetchConnectLink(
      credentials.accessToken,
      credentials.projectId,
      credentials.host.apiHost,
      kind,
      signal,
    );
  const fetchWithOneRotation = async (kind: string) => {
    try {
      return await fetchAsCurrentLogin(kind);
    } catch (error) {
      if (hasRotated || statusOf(error) !== 401) throw error;
      hasRotated = true;
      const recovery = await rotateAfterUnauthorized(credentials, {
        requireRefreshToken: false,
      });
      if (recovery.kind !== 'rotated') throw error;
      credentials = recovery.credentials;
      return fetchAsCurrentLogin(kind);
    }
  };

  const links: ConnectSourceLink[] = [];
  const failed: ConnectSourcesOutcome['failed'] = [];
  let indexUrl: string | undefined;
  for (const kind of kinds) {
    try {
      const link = await fetchWithOneRotation(kind);
      const appHost = credentials.host.appHost;
      const connectUrl = appHostHref(link.connect_url, appHost);
      const linkIndexUrl = appHostHref(link.index_url, appHost);
      if (!connectUrl || !linkIndexUrl) {
        failed.push({ kind, reason: 'unexpected link' });
        continue;
      }
      links.push({ kind, authMethod: link.auth_method, connectUrl });
      indexUrl ??= linkIndexUrl;
    } catch (error) {
      failed.push({ kind, reason: describeFailure(error) });
    }
  }
  logToFile(
    `[connect_sources] fetched ${links.length} link(s), ${failed.length} failed`,
  );
  if (links.length === 0 || indexUrl === undefined) {
    return { outcome: 'skipped', sources: [], failed };
  }

  const answer = await deps.answerer(
    { id: randomUUID(), sources: links, indexUrl },
    { signal },
  );
  const openedKinds = new Set(answer.opened);
  logToFile(
    `[connect_sources] ${answer.outcome}, opened ${openedKinds.size} of ${links.length}`,
  );
  return {
    outcome: answer.outcome,
    sources: links.map((link) => ({
      kind: link.kind,
      opened: openedKinds.has(link.kind),
    })),
    failed,
  };
}
