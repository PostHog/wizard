/**
 * A cloud run asks PostHog which project to work in. The run's row holds the
 * question; the app answers it. The ask never fails a run: an answer names
 * the project, and a refused ask, an expired question or the run's own wait
 * leaves the run on its default.
 */
import { validate as isUUID } from 'uuid';
import { currentCredentials } from '@shared/oauth-session';
import { logToFile } from '@utils/debug';
import {
  projectOptionsData,
  type ProjectSelection,
} from '../../project-discovery';
import type { WizardSession } from '../wizard-session';

/** How long the run waits for an answer when nothing sets it. */
export const DEFAULT_PROJECT_PICK_TIMEOUT_SECONDS = 300;
/** The longest wait the server keeps a question open for. */
export const MAX_PROJECT_PICK_TIMEOUT_SECONDS = 900;
const POLL_MS = 3_000;
const REQUEST_TIMEOUT_MS = 10_000;

export type ProjectSelectionAskOptions = {
  /** The run's row, as `POSTHOG_WIZARD_RUN_ID` names it. */
  runId: string;
  getSession: () => WizardSession;
  /** Seconds to wait for an answer. Defaults to {@link DEFAULT_PROJECT_PICK_TIMEOUT_SECONDS}. */
  timeoutSeconds?: number;
  /** Told once the question is asked, with the seconds the run will wait. */
  onAsked?: (timeoutSeconds: number) => void;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  now?: () => number;
};

/** The seconds a run waits: a positive number, at most what the server keeps a question open for. */
export function projectPickTimeoutSeconds(value: unknown): number {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return DEFAULT_PROJECT_PICK_TIMEOUT_SECONDS;
  }
  return Math.min(Math.floor(seconds) || 1, MAX_PROJECT_PICK_TIMEOUT_SECONDS);
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    if (signal.aborted) done();
  });
}

/** The state every `project_selection` request returns, as far as the wizard reads it. */
function readState(body: unknown): { status: string; selected: string | null } {
  const state = (body ?? {}) as Record<string, unknown>;
  return {
    status: typeof state.status === 'string' ? state.status : 'unknown',
    selected:
      typeof state.selected_project === 'string'
        ? state.selected_project
        : null,
  };
}

/**
 * The host's answer to a project selection, from the run's row: ask, then
 * poll until the app answers. Resolves with an eligible project the app
 * picked. Resolves null on a refused ask, as an older PostHog or a finished
 * run answers, on an expired question, on the run's own timeout and on a
 * cancel. A poll that fails is tried again until that timeout: polling shares
 * a rate limit with the app, so one refusal says nothing about the answer.
 */
export function createProjectSelectionAsk(
  options: ProjectSelectionAskOptions,
): (
  ask: { programId: string; projectSelection: ProjectSelection },
  context: { signal: AbortSignal },
) => Promise<string | null> {
  const fetchImpl = options.fetchImpl ?? ((...args) => fetch(...args));
  const sleep = options.sleep ?? defaultSleep;
  const now = options.now ?? (() => Date.now());
  const timeoutSeconds = projectPickTimeoutSeconds(options.timeoutSeconds);

  return async ({ programId, projectSelection }, { signal }) => {
    const creds = options.getSession().credentials;
    if (!creds || !isUUID(options.runId)) return null;
    // The run's row takes only the wizard's OAuth access token, never a personal API key.
    if (!creds.accessToken.startsWith('pha_')) return null;
    const url = `${creds.host.appHost.replace(/\/$/, '')}/api/projects/${
      creds.projectId
    }/wizard/runs/${options.runId}/project_selection/`;
    const eligible = new Set(
      projectSelection.projects
        .filter((project) => project.eligible)
        .map((project) => project.path),
    );

    const request = async (
      method: 'PUT' | 'GET',
      body?: string,
    ): Promise<unknown> => {
      // One request never holds the run longer than its own timeout.
      const bounded = new AbortController();
      const abort = (): void => bounded.abort();
      const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);
      signal.addEventListener('abort', abort, { once: true });
      try {
        // The run's OAuth session owns refresh, so a rotated token is read here too.
        const current = await currentCredentials(creds);
        const response = await fetchImpl(url, {
          method,
          body,
          signal: bounded.signal,
          headers: {
            Authorization: `Bearer ${current.accessToken}`,
            'Content-Type': 'application/json',
          },
        });
        if (!response.ok) {
          throw new Error(`${method} answered ${response.status}`);
        }
        const state: unknown = await response.json();
        return state;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
      }
    };

    try {
      let state = readState(
        await request(
          'PUT',
          JSON.stringify({
            program_id: programId,
            projects: projectOptionsData(
              projectSelection,
              projectSelection.selectedProjectPath,
            ),
            default_project: projectSelection.selectedProjectPath,
            timeout_seconds: timeoutSeconds,
          }),
        ),
      );
      options.onAsked?.(timeoutSeconds);
      const deadline = now() + timeoutSeconds * 1000;
      // Only a project the program is offered can be the answer.
      const answer = (): string | null =>
        state.status === 'answered' &&
        state.selected !== null &&
        eligible.has(state.selected)
          ? state.selected
          : null;
      let readAt = now();
      for (;;) {
        if (state.status !== 'pending') return answer();
        if (now() >= deadline) {
          // PostHog takes an answer until the wait ends, so a read from before then can miss one.
          if (readAt >= deadline) return null;
          state = readState(await request('GET'));
          return answer();
        }
        await sleep(POLL_MS, signal);
        if (signal.aborted) return null;
        try {
          const sentAt = now();
          state = readState(await request('GET'));
          readAt = sentAt;
        } catch (error) {
          // A rate limit or a dropped request: the question is still open, so the next poll asks again.
          logToFile(`[project-selection] poll failed: ${String(error)}`);
        }
      }
    } catch (error) {
      logToFile(`[project-selection] ask failed: ${String(error)}`);
      return null;
    }
  };
}
