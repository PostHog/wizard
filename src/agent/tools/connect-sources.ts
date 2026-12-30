import { randomUUID } from 'node:crypto';
import axios from 'axios';
import { ZodError } from 'zod';
import {
  fetchConnectLink,
  fetchWarehouseSources,
  type Credentials,
  type WarehouseSource,
} from '@shared/api';
import { isOnAppHost } from '@shared/host-resolution';
import {
  oauthCredentials,
  rotateAfterUnauthorized,
} from '@shared/oauth-session';
import { analytics } from '@utils/analytics';
import { makeMutex } from '@utils/atomic-ledger';
import { logToFile } from '@utils/debug';
import type {
  AgentInteraction,
  ConnectResult,
  ConnectSourceLink,
  PendingConnect,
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
  'The result says which sources the user opened, which kinds failed and why, and an outcome: "done" when they opened a source or the all-sources page or a source was connected, otherwise "skipped". ' +
  'Each source carries connected: true only when PostHog lists a new source of that kind created while the screen was open; opening a page does not mean it was saved, so call a source connected only when connected is true. ' +
  'When connectedChecked is false the wizard could not read the source list: check which sources exist in PostHog before reporting. ' +
  'An "unavailable" outcome means nobody can answer in this run: list the sources in your report instead.';

export const CONNECT_SOURCES_KINDS_DESCRIPTION = `The PostHog source types to connect, 1 to ${MAX_CONNECT_SOURCE_KINDS}, each once.`;

type ShowConnectScreen = NonNullable<AgentInteraction['connectSources']>;

export type ConnectSourcesAnswerer = {
  show: (
    request: PendingConnect,
    context: Parameters<ShowConnectScreen>[1],
  ) => Promise<{ answer: ConnectResult; timedOut: boolean }>;
  /** Whether an event may name the source kinds, which come from local detection. */
  mayReportKinds: () => boolean;
};

export type ConnectSourcesOutcome = {
  outcome: 'done' | 'skipped' | 'unavailable';
  sources: Array<{ kind: string; opened: boolean; connected: boolean }>;
  connectedChecked?: boolean;
  failed: Array<{ kind: string; reason: string }>;
};

const ABANDONED_ANSWER: ConnectResult = {
  opened: [],
  openedAllSources: false,
};

const SOURCE_POLL_INTERVAL_MS = 5000;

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
  options: {
    timeoutMs: number;
    untouchedTimeoutMs?: number; // closes a screen no source was opened from; `timeoutMs` counts from the first open
    beforeShow?: () => void;
    mayReportKinds?: () => boolean;
  },
): ConnectSourcesAnswerer | undefined {
  const connect = interaction?.connectSources;
  if (!connect) return undefined;
  const oneScreenAtATime = makeMutex();
  const showUntilAnsweredOrAbandoned: ConnectSourcesAnswerer['show'] = async (
    request,
    { signal, onConnectedChange },
  ) => {
    options.beforeShow?.();
    const controller = new AbortController();
    const abandon = () => controller.abort();
    const abandoned = new Promise<ConnectResult>((resolve) => {
      controller.signal.addEventListener(
        'abort',
        () => resolve(ABANDONED_ANSWER),
        { once: true },
      );
    });
    let timedOut = false;
    const closeAfter = (ms: number) =>
      setTimeout(() => {
        timedOut = true;
        abandon();
      }, ms);
    let isUntouched = options.untouchedTimeoutMs !== undefined;
    let timer = closeAfter(options.untouchedTimeoutMs ?? options.timeoutMs);
    const onOpened = () => {
      if (!isUntouched || controller.signal.aborted) return;
      isUntouched = false;
      clearTimeout(timer);
      timer = closeAfter(options.timeoutMs);
    };
    signal.addEventListener('abort', abandon, { once: true });
    if (signal.aborted) abandon();
    try {
      const answer = await Promise.race([
        connect(request, {
          signal: controller.signal,
          onConnectedChange,
          onOpened,
        }),
        abandoned,
      ]);
      return { answer, timedOut };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abandon);
    }
  };
  return {
    show: (request, context) =>
      oneScreenAtATime(() => showUntilAnsweredOrAbandoned(request, context)),
    mayReportKinds: options.mayReportKinds ?? (() => false),
  };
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
  const withOneRotation = async <T>(request: () => Promise<T>): Promise<T> => {
    try {
      return await request();
    } catch (error) {
      if (hasRotated || statusOf(error) !== 401) throw error;
      hasRotated = true;
      const recovery = await rotateAfterUnauthorized(credentials, {
        requireRefreshToken: false,
      });
      if (recovery.kind !== 'rotated') throw error;
      credentials = recovery.credentials;
      return request();
    }
  };
  const fetchWithOneRotation = (kind: string) =>
    withOneRotation(() => fetchAsCurrentLogin(kind));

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

  const linkedKinds = links.map((link) => link.kind);
  const listSourcesOfLinkedKinds = async (readSignal: AbortSignal) => {
    const listed: WarehouseSource[] = [];
    for (const kind of linkedKinds) {
      const sourcesOfKind = await withOneRotation(() =>
        fetchWarehouseSources(
          credentials.accessToken,
          credentials.projectId,
          credentials.host.apiHost,
          kind,
          readSignal,
        ),
      );
      listed.push(...sourcesOfKind);
    }
    return listed;
  };
  const watch = await watchNewSourceKinds(
    linkedKinds,
    listSourcesOfLinkedKinds,
    signal,
  );
  const shownAt = Date.now();
  let shown: { answer: ConnectResult; timedOut: boolean };
  try {
    shown = await deps.answerer.show(
      { id: randomUUID(), sources: links, indexUrl },
      { signal, onConnectedChange: watch.onConnectedChange },
    );
  } finally {
    watch.stop();
  }
  const { answer } = shown;
  const finalCheck = await watch.readFinal(signal);
  const connectedKinds = new Set(finalCheck.connectedKinds);
  const openedKinds = new Set(answer.opened);
  const hasProgress =
    openedKinds.size > 0 || answer.openedAllSources || connectedKinds.size > 0;
  const outcome = hasProgress ? 'done' : 'skipped';
  logToFile(
    `[connect_sources] ${outcome}, opened ${openedKinds.size}, connected ${connectedKinds.size} of ${links.length}`,
  );
  const sources = links.map((link) => ({
    kind: link.kind,
    opened: openedKinds.has(link.kind),
    connected: connectedKinds.has(link.kind),
  }));
  captureScreenEnd(sources, {
    outcome,
    timedOut: shown.timedOut,
    durationMs: Date.now() - shownAt,
    connectedChecked: finalCheck.isChecked,
    mayReportKinds: deps.answerer.mayReportKinds(),
  });
  return {
    outcome,
    sources,
    connectedChecked: finalCheck.isChecked,
    failed,
  };
}

function captureScreenEnd(
  sources: ConnectSourcesOutcome['sources'],
  end: {
    outcome: 'done' | 'skipped';
    timedOut: boolean;
    durationMs: number;
    connectedChecked: boolean;
    mayReportKinds: boolean;
  },
): void {
  const kindsWhere = (picked: (source: (typeof sources)[number]) => boolean) =>
    sources.filter(picked).map((source) => source.kind);
  const openedKinds = kindsWhere((source) => source.opened);
  const connectedKinds = kindsWhere((source) => source.connected);
  analytics.wizardCapture('connect sources finished', {
    timed_out: end.timedOut,
    duration_ms: end.durationMs,
    connected_checked: end.connectedChecked,
    // What happened to each detected source is discovery data, so a user who declined sharing
    // gets only the screen's own lifecycle. The outcome depends on opened and connected sources.
    ...(end.mayReportKinds && {
      outcome: end.outcome,
      source_count: sources.length,
      opened_count: openedKinds.length,
      connected_count: connectedKinds.length,
      kinds: sources.map((source) => source.kind),
      opened_kinds: openedKinds,
      connected_kinds: connectedKinds,
    }),
  });
}

function newKindsIn(
  sources: WarehouseSource[],
  kinds: readonly string[],
  baselineIds: ReadonlySet<string>,
): string[] {
  const newTypes = new Set(
    sources
      .filter((source) => !baselineIds.has(source.id))
      .map((source) => source.source_type.toLowerCase()),
  );
  return kinds.filter((kind) => newTypes.has(kind.toLowerCase()));
}

const isLastingFailure = (error: unknown): boolean =>
  error instanceof ZodError || [401, 403, 404].includes(statusOf(error) ?? 0);

type FinalCheck = { connectedKinds: string[]; isChecked: boolean };

async function watchNewSourceKinds(
  kinds: readonly string[],
  listSources: (signal: AbortSignal) => Promise<WarehouseSource[]>,
  signal: AbortSignal,
) {
  const controller = new AbortController();
  let connectedKinds: string[] = [];
  let hasLastingFailure = false;
  let hasStarted = false;
  let listener: ((connectedKinds: string[]) => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const listOrFailure = async (
    readSignal: AbortSignal,
  ): Promise<WarehouseSource[] | undefined> => {
    try {
      return await listSources(readSignal);
    } catch (error) {
      if (readSignal.aborted) return undefined;
      hasLastingFailure ||= isLastingFailure(error);
      logToFile(
        `[connect_sources] reading the source list failed: ${describeFailure(
          error,
        )}`,
      );
      return undefined;
    }
  };

  const baseline = await listOrFailure(signal);
  const baselineIds = new Set(baseline?.map((source) => source.id));
  const canWatch = baseline !== undefined;

  const read = async (readSignal: AbortSignal): Promise<boolean> => {
    const listed = await listOrFailure(readSignal);
    if (!listed) return false;
    const next = newKindsIn(listed, kinds, baselineIds);
    if (next.join() === connectedKinds.join()) return true;
    connectedKinds = next;
    listener?.(next);
    return true;
  };
  const poll = async (): Promise<void> => {
    await read(controller.signal);
    if (hasLastingFailure || controller.signal.aborted) return;
    timer = setTimeout(() => void poll(), SOURCE_POLL_INTERVAL_MS);
  };

  return {
    onConnectedChange: canWatch
      ? (onChange: (connectedKinds: string[]) => void) => {
          listener = onChange;
          if (!hasStarted) {
            hasStarted = true;
            timer = setTimeout(() => void poll(), SOURCE_POLL_INTERVAL_MS);
          }
          return () => {
            listener = undefined;
          };
        }
      : undefined,
    stop: (): void => {
      clearTimeout(timer);
      controller.abort();
    },
    readFinal: async (finalSignal: AbortSignal): Promise<FinalCheck> => {
      if (!canWatch || hasLastingFailure || finalSignal.aborted) {
        return { connectedKinds, isChecked: false };
      }
      const isChecked = await read(finalSignal);
      return { connectedKinds, isChecked };
    },
  };
}
