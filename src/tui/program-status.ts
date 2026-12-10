/**
 * The run's status as terminal records (OSC 7501), derived from the store.
 *
 * The root record follows the run: blocked on the user, working, done or
 * failed, titled with the program. Each started task adds a child record under
 * `tasks/`. The window title carries the same title. Nothing reports a status
 * directly; it is read from what the screens read.
 */

import { createHash } from 'node:crypto';
import { OutroKind } from '@shared/outro';
import { RunPhase } from '@shared/run-state';
import { TaskStatus } from '@shared/task-status';
import {
  ttyStatusTerminal,
  type StatusReport,
  type StatusTerminal,
} from '@utils/terminal-status';
import type { TaskItem } from '@programs/types';
import type { TuiView } from './tui-state.js';
import type { ProgramId } from './store.js';
import { failureCopy } from './mint-failure.js';
import { getTuiTool } from '@tui/tools/index';

const APP = 'posthog-wizard';
const ROOT = '';
const TASKS = 'tasks';

export type StatusView = TuiView & {
  readonly tasks: readonly TaskItem[];
  readonly statusMessages: readonly string[];
  readonly router: { readonly activeProgram: ProgramId };
  readonly exitRequest: number | null;
};

/** Every record the run should show, keyed by record id; the root is `''`. */
export function programStatusOf(view: StatusView): Map<string, StatusReport> {
  const records = new Map<string, StatusReport>([[ROOT, rootStatus(view)]]);
  for (const task of view.tasks) {
    const state = TASK_STATE[task.status];
    if (!state) continue;
    const id = taskRecordId(task.id ?? task.label);
    records.set(id, { state, id, title: task.label });
  }
  return records;
}

/** Report the store's status as it changes; the returned stop sends the final report. */
export function reportProgramStatus(
  store: StatusView & { subscribe(callback: () => void): () => void },
  terminal: StatusTerminal = ttyStatusTerminal,
): () => void {
  const sent = new Map<string, string>();
  let shownTitle: string | null = null;
  const sync = () => {
    const title = titleOf(store);
    if (title !== shownTitle) {
      if (shownTitle === null) terminal.saveTitle();
      terminal.setTitle(title);
      shownTitle = title;
    }
    const records = programStatusOf(store);
    for (const id of sent.keys()) {
      if (records.has(id)) continue;
      terminal.report({ state: 'clear', id });
      sent.delete(id);
    }
    for (const [id, report] of records) {
      const key = JSON.stringify(report);
      if (sent.get(id) === key) continue;
      terminal.report(report);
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
    // A finished run keeps its result in the terminal; an interrupted one leaves nothing.
    const final = runStatus(store);
    if (final.state === 'done' || final.state === 'error') {
      terminal.report(final);
      terminal.report({ state: 'clear', id: TASKS });
    } else {
      terminal.report({ state: 'clear' });
    }
    if (shownTitle !== null) terminal.restoreTitle();
  };
}

/** The run's title: the window title and the root record's label. */
export function titleOf({ programLabel }: Pick<StatusView, 'programLabel'>) {
  return programLabel ? `PostHog Wizard · ${programLabel}` : 'PostHog Wizard';
}

const TASK_STATE: Partial<Record<TaskStatus, 'working' | 'done' | 'error'>> = {
  [TaskStatus.InProgress]: 'working',
  [TaskStatus.Completed]: 'done',
  [TaskStatus.Failed]: 'error',
};

/** The root record: what the user must answer, else where the run is. */
function rootStatus(view: StatusView): StatusReport {
  const run = runStatus(view);
  // Once the run has a result, the optional screens after it don't make the run wait again.
  if (run.state === 'done' || run.state === 'error') return run;
  const blocked = blockedOn(view);
  if (!blocked) return run;
  return {
    state: 'blocked',
    app: APP,
    title: titleOf(view),
    progress: progressOf(view.tasks),
    ...blocked,
  };
}

function blockedOn({
  session,
  loginUrl,
  awaitingAnswer,
}: StatusView): Pick<
  StatusReport & { state: 'blocked' },
  'kind' | 'msg'
> | null {
  // A failed login aborts without clearing its URL.
  if (loginUrl && session.runPhase !== RunPhase.Error) {
    return { kind: 'auth', msg: 'Log in to PostHog in your browser' };
  }
  if (session.pendingQuestion) {
    const { questions } = session.pendingQuestion;
    const sensitive = questions.some((q) => q.sensitive);
    return {
      kind: 'question',
      msg: sensitive ? undefined : questions[0]?.prompt,
    };
  }
  if (session.taskNotice) {
    return { kind: 'permission', msg: session.taskNotice.title };
  }
  if (session.pendingConnect) {
    return { kind: 'question', msg: 'Connect your data sources in PostHog' };
  }
  return awaitingAnswer;
}

/** Where the run is, leaving out anything it waits on the user for. */
function runStatus(view: StatusView): StatusReport {
  const { session, tasks, statusMessages } = view;
  const root = { app: APP, title: titleOf(view) };
  if (getTuiTool(view.router.activeProgram)) return toolStatus(view);
  switch (session.runPhase) {
    case RunPhase.Running: {
      const active = tasks.find((t) => t.status === TaskStatus.InProgress);
      return {
        state: 'working',
        ...root,
        progress: progressOf(tasks),
        msg: active?.activeForm ?? active?.label ?? statusMessages.at(-1),
      };
    }
    case RunPhase.Completed:
    case RunPhase.Error:
      // The exit line's headline, never the raw diagnostic.
      if (session.outroData?.kind === OutroKind.Error) {
        const { headline } = failureCopy(session, view.router.activeProgram);
        return { state: 'error', ...root, msg: headline };
      }
      if (session.runPhase === RunPhase.Completed) {
        return { state: 'done', ...root, msg: session.outroData?.message };
      }
      // Cancelled, or interrupted with no outro.
      return { state: 'idle', ...root };
    default:
      return { state: 'idle', ...root };
  }
}

/** A tool sets no run phase: it works until a screen asks to exit, then reports what its registry entry says it achieved. */
function toolStatus(view: StatusView): StatusReport {
  const { session, exitRequest } = view;
  const root = { app: APP, title: titleOf(view) };
  const outro = session.outroData;
  if (outro?.kind === OutroKind.Error) return { state: 'error', ...root };
  // No status history line: it can hold text from outside the wizard, such as an OAuth error.
  if (exitRequest === null) return { state: 'working', ...root };
  if (exitRequest !== 0) return { state: 'error', ...root };
  const result = getTuiTool(view.router.activeProgram)?.result?.(view);
  if (result === 'done') {
    const msg = outro?.kind === OutroKind.Success ? outro.message : undefined;
    return { state: 'done', ...root, msg };
  }
  if (result === 'error') return { state: 'error', ...root };
  return { state: 'idle', ...root };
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

/** A task's key as a protocol id segment, which allows 32 characters and no colon. */
function taskRecordId(key: string): string {
  const digest = createHash('sha1').update(key).digest('hex');
  return `${TASKS}/${digest.slice(0, 12)}`;
}
