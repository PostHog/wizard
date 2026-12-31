/**
 * Task-stream push — subscribes to SessionStore, builds payloads,
 * and fans out async to all registered destinations.
 *
 * Behaviour:
 *   - `attach(store)`            subscribe to store changes
 *   - task updates               debounced 250ms (trailing edge)
 *   - phase transitions          flush immediately, bypass debounce
 *   - RunPhase.Idle              skipped (no push)
 *   - enabled === false          destination delivery is disabled
 *   - shutdown(timeoutMs)        cancel pending, flush terminal phase
 *                                with timeout, never throw
 *
 * Concurrency: only one fan-out at a time. Emits during an in-flight
 * push are coalesced — at most one follow-up push fires with the
 * latest state once the current one settles.
 */

import type { SessionStore, TaskItem } from '../session-store';
import { TaskStatus } from '@shared/task-status';
import { RunPhase } from '@shared/run-state';
import { OutroKind } from '@shared/outro';
import {
  type OutroData,
  type PendingConnect,
  type PendingQuestion,
} from '@agent/types';
import {
  type TaskStreamDestination,
  type TaskStreamUpdate,
  type StreamTask,
  type TaskStreamError,
  type StreamPendingInput,
  StreamTaskStatus,
  StreamEvent,
} from './types';
import { EventPlanWatcher } from './event-plan-watcher';
import { rollUpAuditAreas } from './audit-areas';
import type { WizardRunSync, TaskStreamOutcome } from './wizard-run-sync';
import { logToFile } from '@utils/debug';
import { WIZARD_RUN_SYNC_FLAG_KEY } from '@shared/constants';
import { sanitizeErrorDetail } from '@shared/errors';
import { redactSecrets } from '@shared/mcp-clients/results';

/** Trailing-edge debounce window for non-phase-change emits. */
const DEBOUNCE_MS = 250;
/** Default shutdown timeout for the final terminal flush. */
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 2000;

const STATUS_MAP: Record<TaskStatus, StreamTaskStatus> = {
  [TaskStatus.Pending]: StreamTaskStatus.Pending,
  [TaskStatus.InProgress]: StreamTaskStatus.InProgress,
  [TaskStatus.Completed]: StreamTaskStatus.Completed,
  [TaskStatus.Failed]: StreamTaskStatus.Failed,
  // The stream has no skipped state; skipped is terminal, so report it resolved.
  [TaskStatus.Skipped]: StreamTaskStatus.Completed,
};

function buildTasks(items: TaskItem[]): StreamTask[] {
  return items.map((item, i) => ({
    id: String(i),
    title: item.label,
    status: STATUS_MAP[item.status] ?? StreamTaskStatus.Pending,
  }));
}

/** Drop ".SSSZ" → "Z" so session_id segments stay routing-safe. */
function secondPrecisionIso(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * `workflow_id` and `skill_id` end up unescaped in Redis pub/sub
 * channel names, so the backend rejects anything outside
 * `^[A-Za-z0-9_.-]{1,255}$` with a 400. All current values already
 * comply; this is defence in depth in case a future caller passes
 * something with `:`, spaces, or other separators.
 */
function sanitizeChannelId(value: string): string {
  return value.replace(/[^A-Za-z0-9_.-]/g, '-').slice(0, 255);
}

function buildError(
  phase: RunPhase,
  outroData: OutroData | null,
): TaskStreamError | undefined {
  if (phase !== RunPhase.Error) return undefined;
  if (outroData?.kind === OutroKind.Error) {
    const message = outroData.message ?? outroData.body ?? 'Wizard run failed';
    const error: TaskStreamError = { type: 'wizard_error', message };
    if (outroData.errorCode) error.code = outroData.errorCode;
    const safeDetail = sanitizeErrorDetail(outroData.errorDetail);
    if (safeDetail) error.detail = safeDetail;
    return error;
  }
  return { type: 'wizard_error', message: 'Wizard run failed' };
}

/**
 * Sensitive asks (secrets, API keys) publish only the fact that input is
 * required — never the prompt text. The session row is team-visible and
 * outlives the prompt.
 */
function buildPendingInput(
  question: PendingQuestion | null | undefined,
): StreamPendingInput | undefined {
  if (!question) return undefined;
  const sensitive = question.questions.some((q) => q.sensitive === true);
  return {
    id: question.id,
    asked_at: question.askedAt ?? new Date().toISOString(),
    question_count: question.questions.length,
    sensitive,
    prompts: sensitive ? undefined : question.questions.map((q) => q.prompt),
  };
}

function buildConnectPendingInput(
  pendingConnect: PendingConnect | null | undefined,
): StreamPendingInput | undefined {
  if (!pendingConnect) return undefined;
  return {
    id: pendingConnect.id,
    asked_at: new Date().toISOString(),
    question_count: pendingConnect.sources.length,
    sensitive: false,
    prompts: ['Connect your data sources in PostHog'],
  };
}

export interface TaskStreamPushOptions {
  store: SessionStore;
  runSync?: WizardRunSync;
  getFlags?: () => Readonly<Record<string, string>> | null;
  programId: string;
  destinations: TaskStreamDestination[];
  /** Optional absolute event-plan path to load into the store once. A function follows a run whose directory moves. */
  eventPlanPath?: string | (() => string);
  /** The run's audit ledger, when it has one. The runner owns the watcher. */
  auditChecks?: () => unknown;
  /** When false, destination subscription/delivery remains disabled. */
  enabled?: boolean;
}

export class TaskStreamPush {
  private readonly store: SessionStore;
  private readonly destinations: TaskStreamDestination[];
  private readonly startedAt: string;
  private readonly programId: string;
  private readonly sessionId: string;
  private readonly eventPlanWatcher: EventPlanWatcher | null;
  private unfollowEventPlan: (() => void) | null = null;
  private readonly auditChecks: (() => unknown) | null;

  private readonly runSync?: WizardRunSync;
  private readonly getFlags?: TaskStreamPushOptions['getFlags'];
  private remoteSync?: 'wizard-session' | 'wizard-run';
  private shutdownPromise?: Promise<void>;
  private enabled: boolean;
  private created = false;
  private lastPushedPhase: RunPhase | null = null;
  private lastPushedQuestionId: string | null = null;

  private unsubscribe: (() => void) | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlight: Promise<void> | null = null;
  /** The scan send, once the user agreed to share. Shutdown waits for it. */
  private scanInFlight: Promise<void> | null = null;
  private needsAnotherPush = false;
  private shuttingDown = false;

  constructor(opts: TaskStreamPushOptions) {
    this.store = opts.store;
    this.runSync = opts.runSync;
    this.getFlags = opts.getFlags;
    this.remoteSync = !opts.runSync
      ? 'wizard-session'
      : opts.getFlags
      ? undefined
      : 'wizard-run';
    this.programId = sanitizeChannelId(opts.programId);
    this.destinations = opts.destinations;
    this.enabled = opts.enabled ?? true;
    const startedAt = new Date();
    this.eventPlanWatcher = opts.eventPlanPath
      ? new EventPlanWatcher(this.store, opts.eventPlanPath)
      : null;
    this.auditChecks = opts.auditChecks ?? null;
    this.startedAt = secondPrecisionIso(startedAt);
    // skillId may not be set yet — fall back to programId so the
    // session_id is stable for the whole run regardless of when the
    // program metadata is populated.
    const skillId = sanitizeChannelId(
      this.store.session.skillId ?? this.programId,
    );
    this.sessionId = `${this.programId}-${skillId}-${this.startedAt}`;
  }

  /**
   * Load the event plan and subscribe to store changes. Destination delivery
   * remains disabled when `enabled === false`, but the plan still populates the
   * store for local and headless consumers.
   */
  attach(store?: SessionStore): void {
    this.eventPlanWatcher?.start();
    if (this.eventPlanWatcher && !this.unfollowEventPlan) {
      // The run can move to another project's directory after the stream attaches.
      this.unfollowEventPlan = (store ?? this.store).subscribe(() =>
        this.eventPlanWatcher?.follow(),
      );
    }
    if (!this.enabled) return;
    if (this.unsubscribe) return;
    const target = store ?? this.store;
    this.unsubscribe = target.subscribe(() => this.onStoreChange());
    this.sendDiscoveryIfShared();
  }

  /** Stop subscribing. Does not flush. */
  detach(): void {
    this.eventPlanWatcher?.stop();
    this.unfollowEventPlan?.();
    this.unfollowEventPlan = null;
    if (this.unsubscribe) {
      this.unsubscribe();
      this.unsubscribe = null;
    }
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  // Finalize execution while the legacy session continues through the outro.
  async finishRun(
    outcome: TaskStreamOutcome,
    timeoutMs = DEFAULT_SHUTDOWN_TIMEOUT_MS,
  ): Promise<void> {
    await this.runSync?.shutdown(outcome, timeoutMs);
  }

  shutdown(
    timeoutMs: number = DEFAULT_SHUTDOWN_TIMEOUT_MS,
    outcome: TaskStreamOutcome = this.store.session.runPhase ===
    RunPhase.Completed
      ? 'completed'
      : 'failed',
  ): Promise<void> {
    this.shutdownPromise ??= Promise.all([
      this.runSync?.shutdown(outcome, timeoutMs),
      this.shutdownLegacy(timeoutMs),
    ]).then(() => undefined);
    return this.shutdownPromise;
  }

  private async shutdownLegacy(timeoutMs: number): Promise<void> {
    this.shuttingDown = true;
    this.eventPlanWatcher?.refresh();
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.detach();
    if (!this.enabled) return;

    const phase = this.store.session.runPhase;
    const isTerminal = phase === RunPhase.Completed || phase === RunPhase.Error;
    // A cancelled run still drains its scan, so a pending retry isn't lost on exit.
    const flush = Promise.all([
      isTerminal ? this.flush() : undefined,
      this.scanInFlight,
    ]);
    if (timeoutMs <= 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        flush,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Imperative push — fires immediately regardless of phase. Kept as
   * the building block for both subscription-driven and direct calls.
   */
  async push(): Promise<void> {
    await this.flush();
  }

  // ── Internal ────────────────────────────────────────────────────

  private onStoreChange(): void {
    if (!this.enabled || this.shuttingDown) return;
    this.sendDiscoveryIfShared();
    const phase = this.store.session.runPhase;
    if (phase === RunPhase.Idle) return;
    this.selectRemoteSync();
    if (this.remoteSync === 'wizard-run') {
      this.runSync?.capture(this.store.tasks);
    }

    // A push is already in flight — coalesce. The in-flight push's
    // settle handler will trigger one follow-up with the latest state.
    if (this.inFlight) {
      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer);
        this.debounceTimer = null;
      }
      this.needsAnotherPush = true;
      return;
    }

    const phaseChanged = phase !== this.lastPushedPhase;
    const questionId =
      this.store.session.pendingQuestion?.id ??
      this.store.session.pendingConnect?.id ??
      null;
    const questionChanged = questionId !== this.lastPushedQuestionId;
    if (phaseChanged || questionChanged) {
      // Phase transitions bypass the debounce: the web app needs to
      // see Running → Completed as soon as it lands. A wizard_ask
      // opening or closing is the same shape — the whole point of
      // publishing it is that the user is looking at the web app, so
      // a 250ms-stale "needs your input" defeats the purpose.
      if (this.debounceTimer) {
        clearTimeout(this.debounceTimer);
        this.debounceTimer = null;
      }
      void this.flush();
      return;
    }

    // Task updates can arrive faster than we want to push. Debounce
    // them — the last update in a burst wins.
    if (this.debounceTimer) return;
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.flush();
    }, DEBOUNCE_MS);
  }

  /**
   * Fan out the current state to every destination. Serialized — if
   * a flush is already running, mark "needs another" and let the
   * in-flight one schedule the follow-up when it settles.
   */
  private flush(): Promise<void> {
    if (this.inFlight) {
      this.needsAnotherPush = true;
      return this.inFlight;
    }

    const run = async (): Promise<void> => {
      try {
        await this.sendOnce();
      } finally {
        this.inFlight = null;
        if (this.needsAnotherPush) {
          this.needsAnotherPush = false;
          // Re-enter to push the latest snapshot.
          await this.flush();
        }
      }
    };

    this.inFlight = run();
    return this.inFlight;
  }

  private async sendOnce(): Promise<void> {
    this.selectRemoteSync();
    if (!this.remoteSync) return;
    const { session, tasks, eventPlan, handoffText } = this.store;
    const skillId = sanitizeChannelId(session.skillId ?? this.programId);
    const phase = session.runPhase;

    // Program rows carry the phase; the area rows carry the audit's progress.
    const programTasks = buildTasks(tasks);
    const auditAreas = this.auditChecks
      ? rollUpAuditAreas(this.auditChecks(), programTasks.length)
      : [];

    const payload: TaskStreamUpdate = {
      session_id: this.sessionId,
      workflow_id: this.programId,
      skill_id: skillId,
      started_at: this.startedAt,
      run_phase: phase,
      tasks: [...programTasks, ...auditAreas],
      event_plan: eventPlan.length > 0 ? { events: eventPlan } : undefined,
      error: buildError(phase, session.outroData),
      pending_input: this.shuttingDown
        ? undefined
        : buildPendingInput(session.pendingQuestion) ??
          buildConnectPendingInput(session.pendingConnect),
      // Included on every push once captured; the backend keeps it sticky, so
      // pushes that raced the capture cannot un-set it.
      handoff_text:
        handoffText === null ? undefined : redactSecrets(handoffText),
      timestamp: new Date().toISOString(),
    };
    logToFile(
      `[task-stream-push] push phase=${phase} handoff_text=${
        handoffText === null ? 'absent' : `${handoffText.length} chars`
      }`,
    );

    let event: StreamEvent;
    if (!this.created) {
      this.created = true;
      event = StreamEvent.Create;
    } else if (phase === RunPhase.Completed) {
      event = StreamEvent.Complete;
    } else if (phase === RunPhase.Error) {
      event = StreamEvent.Error;
    } else {
      event = StreamEvent.Update;
    }

    this.lastPushedPhase = phase;
    this.lastPushedQuestionId = payload.pending_input?.id ?? null;

    await Promise.all(
      this.destinations
        .filter(
          (d) => d.name !== 'posthog' || this.remoteSync === 'wizard-session',
        )
        .map((d) =>
          // eslint-disable-next-line @typescript-eslint/no-empty-function
          d.send(event, payload).catch(() => {}),
        ),
    );
  }

  /**
   * Attach the shared scan to this session, once. It carries the stream's
   * `session_id`, so PostHog can join the scan to the session row.
   */
  private sendDiscoveryIfShared(): void {
    if (this.scanInFlight) return;
    const report = this.store.session.discoveryReport;
    if (!report) return;
    const payload = { ...report, session_id: this.sessionId };
    this.scanInFlight = Promise.all(
      this.destinations.map((d) =>
        // eslint-disable-next-line @typescript-eslint/no-empty-function
        d.sendDiscovery?.(payload).catch(() => {}),
      ),
    ).then(() => undefined);
  }

  private selectRemoteSync(): void {
    if (this.remoteSync || !this.store.session.credentials) return;
    if (this.store.session.runPhase === RunPhase.Idle) return;
    const flags = this.getFlags?.();
    if (!flags) return;
    this.remoteSync =
      flags[WIZARD_RUN_SYNC_FLAG_KEY] === 'wizard-run'
        ? 'wizard-run'
        : 'wizard-session';
  }
}
