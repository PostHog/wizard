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
import { NEEDS_ATTENTION_HEADING } from '@utils/needs-attention';
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  constants as fsConstants,
  fchmodSync,
  lstatSync,
  openSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import path from 'node:path';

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
 * - a pre-existing non-regular destination (symlink, directory, FIFO, device)
 *   is refused, so a primed symlink can't redirect the write at another file;
 * - content lands in a unique sibling temp file opened with O_NOFOLLOW |
 *   O_EXCL and is then rename()d over the destination — atomic for a polling
 *   reader, and rename replaces the *link* rather than following it;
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

  let stat;
  try {
    stat = lstatSync(targetPath);
  } catch {
    stat = undefined; // ENOENT — the write creates it below.
  }
  if (stat && !stat.isFile()) {
    return {
      ok: false,
      reason: 'destination is not a regular file',
      detail: `non-regular destination refused: ${targetPath}`,
    };
  }

  const tmpPath = `${targetPath}.tmp-${process.pid}-${randomBytes(6).toString(
    'hex',
  )}`;
  let fd: number | undefined;
  try {
    fd = openSync(
      tmpPath,
      fsConstants.O_WRONLY |
        fsConstants.O_CREAT |
        fsConstants.O_TRUNC |
        fsConstants.O_NOFOLLOW |
        fsConstants.O_EXCL,
      0o600,
    );
    writeSync(fd, text, null, 'utf8');
    fchmodSync(fd, 0o600);
    closeSync(fd);
    fd = undefined;
    renameSync(tmpPath, targetPath);
    return { ok: true };
  } catch (err) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // The write already failed; a close error on top is noise.
      }
    }
    try {
      unlinkSync(tmpPath);
    } catch {
      // Nothing was created at tmpPath, or the rename already consumed it.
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
    /**
     * Program text appended to the report. The report is trimmed to leave room
     * for it, so a report at the size limit still ends with the whole appendix.
     */
    appendix?: () => string | undefined;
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
  const appendix = opts.appendix?.()?.trim();
  const suffix =
    appendix && appendix.length + 2 < MAX_HANDOFF_TEXT_CHARS
      ? `\n\n${appendix}`
      : '';
  const body = suffix ? content.trimEnd() : content;
  const room = MAX_HANDOFF_TEXT_CHARS - suffix.length;
  const truncated = body.length > room;
  const text = (truncated ? body.slice(0, room) : body) + suffix;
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
    handoff_appendix_chars: suffix ? suffix.length : undefined,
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
