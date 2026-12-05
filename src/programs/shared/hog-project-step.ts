/**
 * The step that records a run's PostHog project for hog, the PostHog command
 * line: `posthog.json` and the PostHog section of `AGENTS.md`, as `hog setup`
 * writes them. The agent writes both files from these instructions; the wizard
 * doesn't check them afterwards.
 */

import type { Credentials } from '@shared/api';
import type { AgentRunDefinition } from '@agent/types';
import STEP from './hog-project-step.md';

/** The orchestrator task that runs the step. */
export const HOG_PROJECT_TASK = 'hog-project';

const LABEL = 'Save the PostHog project for hog';

export interface HogProject {
  host: string;
  projectId: number;
}

/** The project as hog stores it: the app's origin and any path, without a trailing slash. */
export function hogProjectFor(
  credentials: Pick<Credentials, 'host' | 'projectId'>,
): HogProject {
  const url = new URL(credentials.host.appHost);
  return {
    host: `${url.origin}${url.pathname.replace(/\/+$/, '')}`,
    projectId: credentials.projectId,
  };
}

/** The step's instructions, with the run's host and project filled in. */
export function hogProjectStep(project: HogProject): string {
  return STEP.replaceAll('{{host}}', project.host)
    .replaceAll('{{projectId}}', String(project.projectId))
    .trimEnd();
}

/**
 * The step as an orchestrator task. The wizard queues it itself, so it runs
 * after the planned tasks, and a failure leaves the run's own work standing.
 */
export function hogProjectTaskPrompt(project: HogProject): string {
  return [
    '---',
    `type: ${HOG_PROJECT_TASK}`,
    `label: ${LABEL}`,
    'runnerSeeded: true',
    'optional: true',
    'skills: []',
    'allowedTools: [Read, Write, Edit, Glob, Grep]',
    'disallowedTools: [Bash, enqueue_task]',
    'dependsOn: []',
    '---',
    '',
    hogProjectStep(project),
  ].join('\n');
}

/** The task's entry in a program's `seedTasks`. */
export const HOG_PROJECT_SEED_TASK = { type: HOG_PROJECT_TASK, label: LABEL };

/** A linear run's prompt with the step after the program's own instructions. */
export function withHogProjectStep(
  run: AgentRunDefinition,
  project: HogProject,
): AgentRunDefinition {
  const own = run.customPrompt;
  return {
    ...run,
    customPrompt: (ctx) =>
      [
        own?.(ctx),
        `When the rest of the work is done, before you write the report, do this last step.\n\n${hogProjectStep(
          project,
        )}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
  };
}
