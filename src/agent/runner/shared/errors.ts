/**
 * Shared error helpers for the runner pipeline.
 */

import type { InstallSkillResult } from '@shared/skill-install';
import { ErrorCodes, skillErrorCode } from '@shared/errors';
import { AgentErrorType } from '@agent/signals';
import { AGENT_ERROR_CODE } from '../../error-map';
import {
  TRIAGE_CAP_MESSAGE,
  triageBudgetSpent,
  type TriageProvider,
} from '../../triage-classifier';
import { RunOutcome, type AgentFailure, type SequenceResult } from './types';

export const failed = (failure: AgentFailure): SequenceResult => ({
  outcome: RunOutcome.Failed,
  failure,
});

/** The terminal failure when the run's decision triage budget ran out. */
export function triageCapFailure(): AgentFailure {
  return {
    code: AGENT_ERROR_CODE[AgentErrorType.YARA_VIOLATION],
    message: TRIAGE_CAP_MESSAGE,
  };
}

/** The failure a skill install error decides. The caller reports and exits. */
export function installFailure(
  integrationLabel: string,
  result: Exclude<InstallSkillResult, { kind: 'ok' }>,
  triageProvider?: TriageProvider,
): AgentFailure {
  // A spent decision budget fails every scan closed, so the refusal is the budget's, not the skill's.
  if (triageBudgetSpent(triageProvider)) {
    return triageCapFailure();
  }
  const code = skillErrorCode(result) ?? ErrorCodes.InternalUnhandled;

  const message = (() => {
    switch (result.kind) {
      case 'menu-fetch-failed':
        return 'Could not fetch the skill menu from context-mill.\nCheck your network connection and try again.';
      case 'skill-not-found':
        return `Could not find the "${result.skillId}" skill in the context-mill menu.\nPlease try again later.`;
      case 'download-failed':
        return `Failed to install skill: ${result.message}\nPlease try again.`;
    }
  })();

  return {
    message,
    code,
    detail: {
      integration: integrationLabel,
      error_type: result.kind,
      platform: process.platform,
      ...(result.kind === 'download-failed'
        ? { error_detail: result.message.slice(0, 500) }
        : {}),
    },
  };
}
