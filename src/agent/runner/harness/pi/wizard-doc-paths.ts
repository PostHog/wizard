import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
// TODO(wizard#594): invert this dependency. The document names are shared
// constants now, so nothing here imports a program, but this file still knows
// which programs write PII-shaped reports: every new one has to be added.
// Proper fix is inverted — programs declare their own doc paths and the hooks
// read a generic registry. Land that before adding a fourth entry.
import {
  EVENTS_AUDIT_REPORT_FILE,
  EVENT_INVENTORY_FILE,
  EVENT_INVENTORY_PART_PATTERN,
  EVENT_PLAN_FILE,
} from '@shared/constants';
import { AUDIT_REPORT_FILE } from '@shared/audit-ledger';

/** A pi tool path as pi opens it: its `resolveToCwd` strips a leading `@` and decodes `file://`. */
export function piToolPath(v: unknown): string {
  const raw = typeof v === 'string' ? v : '';
  const unprefixed = raw.startsWith('@') ? raw.slice(1) : raw;
  const p =
    unprefixed === '~' || unprefixed.startsWith('~/')
      ? path.join(os.homedir(), unprefixed.slice(1))
      : unprefixed;
  if (!p.startsWith('file://')) return p;
  try {
    return fileURLToPath(p);
  } catch {
    return p; // pi fails to open it too
  }
}

// ─── Wizard-documentation allowlist ───────────────────────────────
//
// Files the wizard's own programs write to describe events the user's
// codebase already captures, or events the integration program is
// proposing to add. When the agent copies a literal
// `posthog.capture('event', { email: ... })` snippet (or a property
// list including PII-shaped keys) into one of these files, the
// `pii_in_capture_call` rule (category: posthog_pii) fires even though
// the wizard is documenting / planning, not introducing, the pattern.
// Suppress posthog_pii matches on these paths only; every other rule
// (secrets, prompt injection, supply chain, destructive ops) still
// fires normally so the file cannot be used as a smuggling vector for
// actual violations.

const WIZARD_DOC_BASENAMES = new Set([
  EVENT_INVENTORY_FILE,
  EVENTS_AUDIT_REPORT_FILE,
  AUDIT_REPORT_FILE,
  EVENT_PLAN_FILE,
]);

const WIZARD_DOC_PATTERNS: RegExp[] = [EVENT_INVENTORY_PART_PATTERN];

const PI_REWRITTEN_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/;
const WINDOWS_SHELL_DRIVE = /^@?\/(?:mnt\/|cygdrive\/)?[a-z](?:\/|$)/i;
const FILE_WRITERS = new Set(['write', 'edit']);

function piRewritesDifferently(raw: string): boolean {
  return (
    PI_REWRITTEN_SPACES.test(raw) ||
    (process.platform === 'win32' && WINDOWS_SHELL_DRIVE.test(raw))
  );
}

function isPlainFileOrMissing(target: string): boolean {
  const found = fs.lstatSync(target, { throwIfNoEntry: false });
  return !found || (found.isFile() && found.nlink === 1);
}

export function writesWizardDocumentation(
  toolName: string,
  toolPath: unknown,
  { workingDirectory }: { workingDirectory?: string },
): boolean {
  const raw = typeof toolPath === 'string' ? toolPath : '';
  if (!FILE_WRITERS.has(toolName) || !raw || !workingDirectory) return false;
  if (piRewritesDifferently(raw)) return false;
  const projectDir = path.resolve(workingDirectory);
  const target = path.resolve(projectDir, piToolPath(raw));
  const basename = path.basename(target);
  const named =
    WIZARD_DOC_BASENAMES.has(basename) ||
    WIZARD_DOC_PATTERNS.some((re) => re.test(basename));
  return (
    named && path.dirname(target) === projectDir && isPlainFileOrMissing(target)
  );
}
