/**
 * Generic agent skill program factory.
 *
 * Creates a ProgramConfig for any context-mill skill. Provide a
 * skill ID and basic UI config — the factory handles the rest.
 *
 * Usage:
 *   createSkillProgram({
 *     skillId: 'error-tracking-setup',
 *     command: 'errors',
 *     id: 'error-tracking',
 *     description: 'Set up PostHog error tracking',
 *     integrationLabel: 'error-tracking',
 *     successMessage: 'Error tracking configured!',
 *     reportFile: 'posthog-error-tracking-report.md',
 *     docsUrl: 'https://posthog.com/docs/error-tracking',
 *     spinnerMessage: 'Setting up error tracking...',
 *     estimatedDurationMinutes: 5,
 *   })
 */

import type { ProgramConfig } from '@programs/program-contract';
import type { AbortCase } from '@agent/types';
import type { ProgramRun } from '@programs/program-contract';

export interface SkillProgramOptions {
  /** Context-mill skill ID to install */
  skillId: string;
  /** CLI subcommand name */
  command: string;
  /** Unique flow key — must match a Program enum entry */
  id: string;
  /** CLI description shown in --help */
  description: string;
  /** Analytics integration label */
  integrationLabel: string;
  /** Custom prompt instruction. Appended after default project prompt. */
  customPrompt?: string;
  successMessage: string;
  reportFile: string;
  docsUrl: string;
  spinnerMessage: string;
  estimatedDurationMinutes: number;
  /** Other program ids that must be satisfied first */
  requires?: string[];
  /** Override the default outro. Receives the same args as ProgramRun.buildOutroData. */
  buildOutroData?: ProgramRun['buildOutroData'];
  /** Outro bullets on the orchestrated sequence. Same args as ProgramRun.buildOutroNextSteps. */
  buildOutroNextSteps?: ProgramRun['buildOutroNextSteps'];
  /** Known `[ABORT] <reason>` cases the skill can emit. */
  abortCases?: AbortCase[];
  posthogTools: readonly string[];
}

export function createSkillProgram(opts: SkillProgramOptions): ProgramConfig {
  return {
    command: opts.command,
    description: opts.description,
    id: opts.id,
    skillId: opts.skillId,
    reportFile: opts.reportFile,
    posthogTools: opts.posthogTools,
    run: {
      skillId: opts.skillId,
      integrationLabel: opts.integrationLabel,
      customPrompt: opts.customPrompt ? () => opts.customPrompt! : undefined,
      successMessage: opts.successMessage,
      reportFile: opts.reportFile,
      docsUrl: opts.docsUrl,
      spinnerMessage: opts.spinnerMessage,
      estimatedDurationMinutes: opts.estimatedDurationMinutes,
      buildOutroData: opts.buildOutroData,
      buildOutroNextSteps: opts.buildOutroNextSteps,
      abortCases: opts.abortCases,
    },
    requires: opts.requires,
  };
}
