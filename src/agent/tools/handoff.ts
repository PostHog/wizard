/**
 * publish_handoff — the agent publishes the run's handoff doc (the report
 * markdown) in one explicit call, replacing the report file + watcher path.
 * It leaves the tool as a `handoff` progress event; the host projects it.
 */

import type { ProgressEmitter } from '../progress';
import { analytics } from '@utils/analytics';
import { logToFile } from '@utils/debug';
import { runtimeEnv } from '@env';
import { syncHandoffNotebook, type NotebookResult } from './handoff-notebook';
import {
  addNeedsAttention,
  NEEDS_ATTENTION_HEADING,
  readNeedsAttention,
} from '@utils/needs-attention';
import { NotRegularFileError, writeFileAtomic } from '@utils/atomic-write';
import fs from 'node:fs';
import path from 'node:path';
import { exposedSecretFiles, type EnvWriteRun } from './tools';

// Cap matching the backend serializer (MAX_HANDOFF_TEXT_LENGTH); an oversized push would 400.
export const MAX_HANDOFF_TEXT_CHARS = 64 * 1024;

export const PUBLISH_HANDOFF_TOOL_NAME = 'publish_handoff';

/**
 * Shared between the MCP server and the pi facade so the contract can't drift.
 *
 * Naming who publishes is the load-bearing part: every task of an orchestrated
 * run holds this tool, and "call it at the end of the run to deliver the
 * report" is an instruction all of them can follow — so a run published one
 * full report per step, each replaced by the next, and a step that read the
 * call as its own finish skipped `complete_task` and was restarted.
 */
export const PUBLISH_HANDOFF_DESCRIPTION =
  'Publish the handoff document — the full markdown report of what the whole run did — to the wizard session. ' +
  'A run publishes once: call it only when your own instructions ask you to write that report, passing the complete report as `content`, and never write the report to a file yourself. ' +
  `When anything is left for the user to do, open the report, right under the H1, with a \`> ⚠️ **${NEEDS_ATTENTION_HEADING}**\` block quote, one \`> - \` bullet per item. ` +
  'It is not how you report your own work — in a run made of several tasks each step finishes with complete_task, and a step that was not asked for the run report leaves this one uncalled, because the section it owns travels in its handoff. ' +
  'When the result names a PostHog notebook, the wizard already mirrored the report there: never create a notebook yourself.';

/** Appended for a task agent: the reminder lands as it decides it has finished. */
export const TASK_REPORTING_NOTE =
  ' Your task is not reported yet. Stop here: your next action must be exactly one complete_task tool call with your structured handoff. Do not send a closing message before you call complete_task.';

export const PUBLISH_HANDOFF_CONTENT_DESCRIPTION =
  'The complete handoff report as markdown, starting with an H1 heading.';

export interface PublishHandoffResult {
  ok: boolean;
  message: string;
}

/** Write outcome: success, or failure with an agent-safe reason + log-only detail. */
export type HostFileWrite =
  | { ok: true }
  | { ok: false; reason: string; detail: string };

/**
 * Write agent-authored text (the handoff report, the run result) to the
 * host-designated `targetPath`.
 *
 * The destination comes from the host (`POSTHOG_HANDOFF_OUTPUT_PATH`,
 * process-env only — the agent can neither set nor see it) while the bytes come
 * from the agent, so the write is treated as a trust-boundary crossing:
 * - relative paths are refused (a relative destination would silently resolve
 *   against whatever CWD the wizard happens to run in);
 * - `writeFileAtomic` refuses a pre-existing non-regular destination and
 *   writes through a no-follow temp file, so a primed symlink can't redirect
 *   the write, and the rename is atomic for a polling reader;
 * - the final file is chmod'd to 0o600 even when the host pre-created it with
 *   looser permissions (the report quotes the user's code).
 *
 * `reason` is safe to surface to the agent (it names no path); `detail` carries
 * the specifics for the local log only.
 */
export function writeHostFileAtomically(
  targetPath: string,
  text: string,
): HostFileWrite {
  if (!path.isAbsolute(targetPath)) {
    return {
      ok: false,
      reason: 'destination is not an absolute path',
      detail: `relative destination refused: ${targetPath}`,
    };
  }

  try {
    writeFileAtomic(targetPath, text, { mode: 0o600 });
    return { ok: true };
  } catch (err) {
    if (err instanceof NotRegularFileError) {
      return {
        ok: false,
        reason: 'destination is not a regular file',
        detail: `non-regular destination refused: ${targetPath}`,
      };
    }
    const errno =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as NodeJS.ErrnoException).code)
        : undefined;
    return {
      ok: false,
      reason: errno ?? 'write error',
      detail: err instanceof Error ? err.message : String(err),
    };
  }
}

const notebookNote = (notebook: NotebookResult): string => {
  switch (notebook.outcome) {
    case 'skipped':
      return `Notebook not created: ${notebook.description}.`;
    case 'not_updated':
      return `Notebook not updated: ${notebook.description}. It still holds the earlier report: ${notebook.url}.`;
    default:
      return `Notebook ${notebook.outcome}: ${notebook.url}. Do not create another notebook.`;
  }
};

export async function publishHandoff(
  content: string,
  emit: ProgressEmitter | undefined,
  opts: {
    /** Set by both facades when the caller is one task of an orchestrated run. */
    taskAgent?: boolean;
    /** Set when the program mirrors the report into a PostHog notebook; without it no notebook is made. */
    handoffNotebook?: boolean;
    /** The program publishing, so programs sharing a process keep separate notebooks. */
    programId?: string;
  } = {},
): Promise<PublishHandoffResult> {
  if (content.trim() === '') {
    analytics.wizardCapture('handoff published', {
      handoff_ok: false,
      handoff_reject_reason: 'blank_content',
    });
    return {
      ok: false,
      message:
        'Error: `content` must be the complete report markdown (a non-empty string).',
    };
  }
  const truncated = content.length > MAX_HANDOFF_TEXT_CHARS;
  const text = truncated ? content.slice(0, MAX_HANDOFF_TEXT_CHARS) : content;
  emit?.({ kind: 'handoff', text });

  const handoffOutputPath = runtimeEnv('POSTHOG_HANDOFF_OUTPUT_PATH');
  let handoffOutputWritten: boolean | undefined;
  let handoffOutputError: string | undefined;

  if (handoffOutputPath) {
    // Fail-open on purpose: a broken host path must never take the
    // user-facing handoff down with it. But the failure is surfaced to the
    // agent and the log instead of vanishing into a telemetry boolean.
    const write = writeHostFileAtomically(handoffOutputPath, text);
    handoffOutputWritten = write.ok;
    if (!write.ok) {
      handoffOutputError = write.reason;
      logToFile(
        `[publish_handoff] host output write failed (${write.reason}): ${write.detail}`,
      );
    }
  }

  // The notebook gets the text the security gate already cleared; it never fails the handoff.
  const notebookRequested = opts.handoffNotebook === true;
  const notebook = notebookRequested
    ? await syncHandoffNotebook(text, opts.programId)
    : undefined;
  if (notebook?.outcome === 'created' || notebook?.outcome === 'updated') {
    emit?.({ kind: 'url', which: 'notebook', url: notebook.url });
  }

  // Size and truncation only — never the report itself, which quotes the user's code.
  analytics.wizardCapture('handoff published', {
    handoff_ok: true,
    handoff_chars: text.length,
    handoff_truncated: truncated,
    handoff_output_written: handoffOutputWritten,
    notebook_requested: notebookRequested,
    notebook_outcome: notebook?.outcome,
    notebook_skip_reason:
      notebook?.outcome === 'skipped' || notebook?.outcome === 'not_updated'
        ? notebook.reason
        : undefined,
  });
  const notes: string[] = [];
  if (truncated) notes.push('truncated to the 64 KB limit');
  if (handoffOutputError) {
    notes.push(`host output write failed: ${handoffOutputError}`);
  }
  return {
    ok: true,
    message: `Handoff published (${text.length} chars${
      notes.length > 0 ? `, ${notes.join('; ')}` : ''
    }).${notebook ? ` ${notebookNote(notebook)}` : ''}${
      opts.taskAgent ? TASK_REPORTING_NOTE : ''
    }`,
  };
}

/** At a run's end: warn atop the report (the published handoff, else `reportPath`) when Git stopped ignoring an env file the run wrote a secret to. */
export function warnOfExposedSecrets(
  run: EnvWriteRun,
  handoffText: string | undefined,
  reportPath: string,
  emit: ProgressEmitter,
): void {
  const exposed = exposedSecretFiles(run);
  if (exposed.length === 0) return;
  logToFile(`[env] secret no longer ignored: ${exposed.join(', ')}`);
  const warn = (markdown: string) =>
    exposed.reduce(
      (text, file) =>
        addNeedsAttention(
          text,
          `The wizard wrote a secret to ${file}, and Git no longer ignores that file. Add it back to .gitignore, and untrack it if it was added, before you commit.`,
        ),
      markdown,
    );
  if (handoffText !== undefined) {
    const text = warn(handoffText);
    emit({ kind: 'handoff', text });
    const hostPath = runtimeEnv('POSTHOG_HANDOFF_OUTPUT_PATH');
    if (hostPath) writeHostFileAtomically(hostPath, text);
  } else if (fs.existsSync(reportPath)) {
    writeFileAtomic(reportPath, warn(fs.readFileSync(reportPath, 'utf8')));
  } else {
    for (const message of readNeedsAttention(warn(''))) {
      emit({ kind: 'log', level: 'warn', message });
    }
  }
}
