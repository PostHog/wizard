/**
 * PostHog destination — pushes wizard run state to the PostHog backend
 * via `POST /api/projects/{project_id}/wizard/sessions/`, and attaches the
 * run's discovery report via `POST /api/projects/{project_id}/wizard/discovery/`.
 *
 * The endpoint is an upsert keyed by `(team, session_id)`: 201 means
 * the row was created, 200 means it was updated. Both are success.
 *
 * Failure handling is fail-silent: never throws to the caller, never
 * writes to stdout/stderr, never blocks the agent. Errors flow through
 * the optional `onError` callback for the wizard's debug log.
 *
 * Retry policy:
 *   5xx / network    → exponential backoff base 500ms cap 8s, max 3 attempts
 *   429              → honour `Retry-After` (seconds), single retry
 *   401 / 403        → disable session pushes for the rest of the run;
 *                      a rejected scan never disables them
 *   400              → give up for this push, do not disable
 *   other 4xx        → give up for this push, do not disable
 */

import type {
  DiscoveryReportPayload,
  TaskStreamDestination,
  TaskStreamUpdate,
  StreamEvent,
} from '../types';
import type { Credentials } from '@shared/api';
import { logToFile } from '@utils/debug';

export interface PostHogDestinationOptions {
  /**
   * Lazy credential resolver — called on every send. Returns null
   * before authentication has completed; in that case the send is a
   * no-op (no HTTP request).
   */
  getCredentials: () => Credentials | null;
  /** Receives every error for the wizard's internal logfile. */
  onError?: (err: Error) => void;
  /** Override for tests. Defaults to global fetch. */
  fetchImpl?: typeof fetch;
  /** Override for tests. Defaults to setTimeout. */
  sleep?: (ms: number) => Promise<void>;
}

/** PostHog endpoints this destination posts to, under `/api/projects/{project_id}/`. */
enum WizardEndpoint {
  Sessions = 'wizard/sessions',
  Discovery = 'wizard/discovery',
  /** The report's route before `wizard/discovery`, which an older PostHog still answers on. */
  Scans = 'wizard/scans',
}

/** How a POST ended, after its retries. */
enum PostOutcome {
  Sent = 'sent',
  /** 401 or 403: the token can't write here. */
  AuthRejected = 'auth_rejected',
  /** 404: this PostHog has no such route. */
  NotFound = 'not_found',
  GaveUp = 'gave_up',
}

const MAX_ATTEMPTS = 3;
const BASE_BACKOFF_MS = 500;
const MAX_BACKOFF_MS = 8000;
const DEFAULT_RETRY_AFTER_MS = 1000;
// setTimeout silently clamps anything above 2^31-1 ms to fire
// immediately, so any Retry-After-derived sleep must be capped.
const MAX_RETRY_AFTER_MS = 60_000;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseRetryAfter(value: string | null): number {
  if (!value) return DEFAULT_RETRY_AFTER_MS;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.ceil(seconds * 1000), MAX_RETRY_AFTER_MS);
  }
  // HTTP-date form — best-effort.
  const date = Date.parse(value);
  if (Number.isFinite(date)) {
    return Math.min(Math.max(0, date - Date.now()), MAX_RETRY_AFTER_MS);
  }
  return DEFAULT_RETRY_AFTER_MS;
}

/**
 * Strip the internal-only `timestamp` field before sending. The
 * backend schema in the RFC does not define it.
 */
function toWirePayload(
  payload: TaskStreamUpdate,
): Omit<TaskStreamUpdate, 'timestamp'> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { timestamp: _unused, ...rest } = payload;
  return rest;
}

export class PostHogDestination implements TaskStreamDestination {
  readonly name = 'posthog';

  private readonly getCredentials: () => Credentials | null;
  private readonly onError: (err: Error) => void;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  private disabled = false;

  constructor(opts: PostHogDestinationOptions) {
    this.getCredentials = opts.getCredentials;
    this.onError = opts.onError ?? (() => undefined);
    this.fetchImpl = opts.fetchImpl ?? ((...args) => fetch(...args));
    this.sleep = opts.sleep ?? defaultSleep;
  }

  async send(_event: StreamEvent, payload: TaskStreamUpdate): Promise<void> {
    if (this.disabled) return;
    const creds = this.getCredentials();
    if (!creds) return;

    const outcome = await this.postSession(creds, toWirePayload(payload));
    if (outcome === PostOutcome.AuthRejected) this.disabled = true;
  }

  async sendDiscovery(payload: DiscoveryReportPayload): Promise<void> {
    const creds = this.getCredentials();
    if (!creds) return;

    // A rejected scan, such as a token without `wizard_session:write`,
    // leaves session pushes on.
    await this.postScan(creds, payload);
  }

  private postSession(
    creds: Credentials,
    body: Omit<TaskStreamUpdate, 'timestamp'>,
  ): Promise<PostOutcome> {
    return this.postWithRetry(creds, WizardEndpoint.Sessions, body);
  }

  private async postScan(
    creds: Credentials,
    body: DiscoveryReportPayload,
  ): Promise<PostOutcome> {
    const outcome = await this.postWithRetry(
      creds,
      WizardEndpoint.Discovery,
      body,
    );
    if (outcome !== PostOutcome.NotFound) return outcome;
    // An older PostHog has only the earlier route, and stores the report as it always did.
    return this.postWithRetry(creds, WizardEndpoint.Scans, body);
  }

  private buildRequest(
    creds: Credentials,
    path: WizardEndpoint,
    body: object,
  ): { url: string; init: Parameters<typeof fetch>[1] } {
    const url = `${creds.host.apiHost.replace(/\/$/, '')}/api/projects/${
      creds.projectId
    }/${path}/`;
    return {
      url,
      init: {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${creds.accessToken}`,
        },
        body: JSON.stringify(body),
      },
    };
  }

  /** POST with the retry policy above. Never throws. */
  private async postWithRetry(
    creds: Credentials,
    path: WizardEndpoint,
    body: object,
  ): Promise<PostOutcome> {
    const { url, init } = this.buildRequest(creds, path, body);
    let attempt = 0;
    let backoff = BASE_BACKOFF_MS;
    let retriedAfter429 = false;

    while (attempt < MAX_ATTEMPTS) {
      attempt += 1;
      let response: Response;
      try {
        response = await this.fetchImpl(url, init);
      } catch (err) {
        if (attempt >= MAX_ATTEMPTS) {
          this.onError(err instanceof Error ? err : new Error(String(err)));
          return PostOutcome.GaveUp;
        }
        await this.sleep(backoff);
        backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
        continue;
      }

      if (response.ok) {
        logToFile(`[task-stream] ${path} push ok: ${response.status}`);
        return PostOutcome.Sent;
      }

      const status = response.status;

      if (status === 401 || status === 403) {
        this.onError(new Error(`${path} auth failed: ${status}`));
        return PostOutcome.AuthRejected;
      }

      if (status === 429) {
        if (retriedAfter429) {
          this.onError(new Error(`${path} rate limited`));
          return PostOutcome.GaveUp;
        }
        retriedAfter429 = true;
        const wait = parseRetryAfter(response.headers.get('Retry-After'));
        await this.sleep(wait);
        // Don't count this against the 5xx attempt budget.
        attempt -= 1;
        continue;
      }

      if (status >= 500) {
        if (attempt >= MAX_ATTEMPTS) {
          this.onError(new Error(`${path} server error: ${status}`));
          return PostOutcome.GaveUp;
        }
        await this.sleep(backoff);
        backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
        continue;
      }

      if (status === 404) {
        this.onError(new Error(`${path} not found (404)`));
        return PostOutcome.NotFound;
      }

      if (status === 400) {
        let detail = '';
        try {
          detail = await response.text();
        } catch {
          // ignore
        }
        this.onError(new Error(`${path} bad request (400): ${detail}`));
        return PostOutcome.GaveUp;
      }

      this.onError(new Error(`${path} unexpected status: ${status}`));
      return PostOutcome.GaveUp;
    }
    return PostOutcome.GaveUp;
  }
}
