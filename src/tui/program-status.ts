/**
 * The run's status as terminal records (OSC 7501), derived from the store.
 *
 * The root record follows the run: blocked on the user, working, done or
 * failed. An orchestrator run adds one child record per task under `tasks/`.
 * Nothing reports a status directly; it is read from what the screens read.
 */

import { createHash } from 'node:crypto';
import { Sequence } from '@shared/constants';
import { OutroKind } from '@shared/outro';
import { RunPhase } from '@shared/run-state';
import { TaskStatus } from '@shared/task-status';
import { writeStatusReport, type StatusReport } from '@utils/terminal-status';
import type { TaskItem } from '@programs/types';
import type { TuiView } from './tui-state.js';

const APP = 'posthog-wizard';
const ROOT = '';
const TASKS = 'tasks';

export type StatusView = Pick<
  TuiView,
  'session' | 'loginUrl' | 'runSequence'
> & { readonly tasks: readonly TaskItem[] };

/** Every record the run should show, keyed by record id; the root is `''`. */
export function programStatusOf(view: StatusView): Map<string, StatusReport> {
  const records = new Map<string, StatusReport>([[ROOT, rootStatus(view)]]);
  if (view.runSequence !== Sequence.orchestrator) return records;
  for (const task of view.tasks) {
    const state = TASK_STATE[task.status];
    if (!state || !task.id) continue;
    const id = taskRecordId(task.id);
    records.set(id, { state, id, title: task.label });
  }
  return records;
}

/** Report the store's status as it changes; the returned stop sends the final report. */
export function reportProgramStatus(
  store: StatusView & { subscribe(callback: () => void): () => void },
  write: (report: StatusReport) => void = writeStatusReport,
): () => void {
  const sent = new Map<string, string>();
  const sync = () => {
    const records = programStatusOf(store);
    for (const id of sent.keys()) {
      if (records.has(id)) continue;
      write({ state: 'clear', id });
      sent.delete(id);
    }
    for (const [id, report] of records) {
      const key = JSON.stringify(report);
      if (sent.get(id) === key) continue;
      write(report);
      sent.set(id, key);
    }
  };
  sync();
  const unsubscribe = store.subscribe(sync);
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    unsubscribe();
    sync();
    // A finished run keeps its result in the terminal; an interrupted one leaves nothing.
    const { state } = programStatusOf(store).get(ROOT) as StatusReport;
    if (state === 'done' || state === 'error') {
      write({ state: 'clear', id: TASKS });
    } else {
      write({ state: 'clear' });
    }
  };
}

const TASK_STATE: Partial<Record<TaskStatus, 'working' | 'done' | 'error'>> = {
  [TaskStatus.InProgress]: 'working',
  [TaskStatus.Completed]: 'done',
  [TaskStatus.Failed]: 'error',
};

function rootStatus({ session, loginUrl, tasks }: StatusView): StatusReport {
  const progress = progressOf(tasks);
  if (loginUrl) {
    return {
      state: 'blocked',
      kind: 'auth',
      app: APP,
      msg: 'Log in to PostHog in your browser',
    };
  }
  if (session.pendingQuestion) {
    return {
      state: 'blocked',
      kind: 'question',
      app: APP,
      progress,
      msg: session.pendingQuestion.questions[0]?.prompt,
    };
  }
  if (session.taskNotice) {
    return {
      state: 'blocked',
      kind: 'permission',
      app: APP,
      progress,
      msg: session.taskNotice.title,
    };
  }
  switch (session.runPhase) {
    case RunPhase.Running: {
      const active = tasks.find((t) => t.status === TaskStatus.InProgress);
      return {
        state: 'working',
        app: APP,
        progress,
        msg: active?.activeForm ?? active?.label,
      };
    }
    case RunPhase.Completed:
      return {
        state: session.outroData?.kind === OutroKind.Error ? 'error' : 'done',
        app: APP,
        msg: session.outroData?.message,
      };
    case RunPhase.Error:
      return { state: 'error', app: APP, msg: session.outroData?.message };
    default:
      return { state: 'idle', app: APP };
  }
}

/** Percent of tasks finished; undefined with no tasks. */
function progressOf(tasks: readonly TaskItem[]): number | undefined {
  if (tasks.length === 0) return undefined;
  const finished = tasks.filter(
    (t) =>
      t.status !== TaskStatus.Pending && t.status !== TaskStatus.InProgress,
  ).length;
  return Math.round((finished / tasks.length) * 100);
}

/** A task id as a protocol id segment, which allows 32 characters and no colon. */
function taskRecordId(taskId: string): string {
  const digest = createHash('sha1').update(taskId).digest('hex');
  return `${TASKS}/${digest.slice(0, 12)}`;
}
