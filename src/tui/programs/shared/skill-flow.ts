/**
 * Generic agent skill step list.
 *
 * Minimal flow: intro → health-check → auth → project-selection → run → outro.
 * No detection, no setup, no MCP. The project picker shows only when the run
 * offers several projects.
 */

import type { FlowStep } from '../../flow.js';
import { RunPhase } from '@shared/run-state';
import { HEALTH_CHECK_STEP } from './health-check-step.js';
import { PROJECT_SELECTION_STEP } from './project-selection-step.js';
import { SkillScreenId } from './screen-ids.js';

export const AGENT_SKILL_STEPS: FlowStep[] = [
  {
    id: 'intro',
    label: 'Welcome',
    screenId: SkillScreenId.Intro,
    gate: (tui) => tui.setupConfirmed,
  },
  HEALTH_CHECK_STEP,
  {
    id: 'auth',
    label: 'Authentication',
    screenId: 'auth',
    isComplete: ({ session }) => session.credentials !== null,
  },
  PROJECT_SELECTION_STEP,
  {
    id: 'run',
    label: 'Running',
    screenId: 'run',
    isComplete: ({ session }) =>
      session.runPhase === RunPhase.Completed ||
      session.runPhase === RunPhase.Error,
  },
  {
    id: 'outro',
    label: 'Done',
    screenId: 'outro',
    isComplete: (tui) => tui.outroDismissed,
  },
];
