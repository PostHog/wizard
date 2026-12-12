import { appendFileSync, mkdirSync } from 'fs';
import path from 'path';
import { inspect } from 'node:util';
import { IS_DEV, runtimeEnv } from '@env';
import { WIZARD_LOG_FILE } from './paths';

// Dev builds may redirect the log so concurrent runs don't interleave one file.
let logFilePath =
  (IS_DEV && process.env.POSTHOG_WIZARD_LOG_FILE) || WIZARD_LOG_FILE;
let fileLoggingEnabled = true;
// An explicit --log-file wins over every later path change while pinned.
let logFilePinned = false;

function stringify(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Error) return value.stack ?? String(value);
  try {
    // JSON.stringify throws on cycles and skips some values — fall back to
    // inspect so a crash log line is never dropped.
    return JSON.stringify(value, null, 2) ?? inspect(value, { depth: 3 });
  } catch {
    return inspect(value, { depth: 3 });
  }
}

/** One log line from `logToFile`-style arguments: strings as they are, errors as their stack, the rest as JSON. */
export function formatLogLine(...args: readonly unknown[]): string {
  return args.map(stringify).join(' ');
}

export function getLogFilePath(): string {
  return logFilePath;
}

export function configureLogFile(opts: {
  path?: string;
  enabled?: boolean;
  pin?: boolean;
}): void {
  if (opts.pin === false) logFilePinned = false;
  if (opts.path !== undefined && !logFilePinned) {
    logFilePath = opts.path;
    ensuredLogDir = false;
  }
  if (opts.pin === true) logFilePinned = true;
  if (opts.enabled !== undefined) fileLoggingEnabled = opts.enabled;
}

let ensuredLogDir = false;
let reportedLogFailure = false;

// Failed log writes go to error tracking, once per process. Dynamic import:
// analytics logs through this module, so a static import would be a cycle.
function reportLogFailureOnce(err: unknown): void {
  if (reportedLogFailure) return;
  reportedLogFailure = true;
  void import('./analytics')
    .then(({ analytics }) =>
      analytics.captureException(
        err instanceof Error ? err : new Error(String(err)),
        {
          source: 'log-file-write',
          log_path: logFilePath,
          platform: process.platform,
        },
      ),
    )
    .catch(() => {
      // Reporting must never crash the wizard either.
    });
}

// Every run appends to one shared file, so a failure report reads this process's own lines from memory.
const PROCESS_LOG_TAIL_CHARS = 64 * 1024;
const OVERSIZED_LINE_NOTE = '[log line over 64K left out]\n';
let processLogTail = '';

export function getProcessLogTail(): string {
  return processLogTail;
}

function keepInProcessTail(text: string): void {
  processLogTail += text;
  if (processLogTail.length <= PROCESS_LOG_TAIL_CHARS) return;
  const kept = processLogTail.slice(-PROCESS_LOG_TAIL_CHARS);
  const firstBreak = kept.indexOf('\n');
  // A cut line can keep a secret's value without the name that gets it masked, so a line too long to keep whole is left out.
  processLogTail =
    firstBreak >= 0 && firstBreak < kept.length - 1
      ? kept.slice(firstBreak + 1)
      : OVERSIZED_LINE_NOTE;
}

// The log's directory isn't guaranteed to exist (Windows %TEMP%,
// POSTHOG_WIZARD_LOG_DIR) — create it on first failure.
function appendLine(text: string): void {
  keepInProcessTail(text);
  try {
    appendFileSync(logFilePath, text, { mode: 0o600 });
  } catch (err) {
    if (ensuredLogDir) {
      reportLogFailureOnce(err);
      return;
    }
    ensuredLogDir = true;
    try {
      mkdirSync(path.dirname(logFilePath), { recursive: true, mode: 0o700 });
      appendFileSync(logFilePath, text, { mode: 0o600 });
    } catch (retryErr) {
      reportLogFailureOnce(retryErr);
    }
  }
}

export function configureLogFileFromEnvironment(): void {
  const dir = runtimeEnv('POSTHOG_WIZARD_LOG_DIR');
  if (dir) {
    configureLogFile({ path: path.join(dir, 'posthog-wizard.log') });
  }
}

export function initLogFile(): void {
  if (!fileLoggingEnabled) return;
  const divider = '='.repeat(60);
  appendLine(
    `\n${divider}\nPostHog Wizard Run: ${new Date().toISOString()}\n${divider}\n`,
  );
}

export function logToFile(...args: unknown[]): void {
  if (!fileLoggingEnabled) return;
  const ts = new Date().toISOString();
  appendLine(`[${ts}] ${formatLogLine(...args)}\n`);
}
