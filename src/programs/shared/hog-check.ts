/**
 * The hog check shared by the programs whose symbol upload runs hog, the
 * PostHog command line (error-tracking and error-tracking-upload-source-maps).
 *
 * The person chooses whether to install hog: the TUI offers it before the run,
 * and a headless run never installs anything. So the run only warns, once per
 * process, when hog is missing: capture still works, and only the release
 * build's upload needs hog.
 */

import type { RunnerContext } from '@programs/program-contract';
import {
  HOG_INSTALL_SCRIPT_COMMAND,
  hogIsInstalled,
} from '@shared/hog-project/hog-install';
import { analytics } from '@utils/analytics';

let checked = false;

export function warnWithoutHogOnce(
  missingEvent: string,
  properties: Record<string, string>,
  installDir: string,
  log: RunnerContext['log'],
): void {
  if (checked) return;
  checked = true;

  if (hogIsInstalled(installDir)) return;

  // A machine without hog is the person's choice, not a wizard bug: an event, never captureException.
  analytics.wizardCapture(missingEvent, properties);
  log.warn(
    "hog, the PostHog command line, isn't installed. Your release build " +
      `will fail to upload debug symbols until it is: ${HOG_INSTALL_SCRIPT_COMMAND}`,
  );
}

/** Test seam: forget that the check ran. */
export function resetHogCheckForTests(): void {
  checked = false;
}
