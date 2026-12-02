/**
 * Shared project-selection step: the picker every program that picks its
 * project shows after login. It stays hidden until the run offers several
 * projects, so a run with one never opens it.
 *
 * A program whose config sets `appliesTo` needs this step in its flow: the
 * run waits on the picker's answer, and a flow without the step never shows it.
 */

import type { FlowStep } from '../../flow.js';

export const PROJECT_SELECTION_STEP: FlowStep = {
  id: 'project-selection',
  label: 'Project',
  screenId: 'project-picker',
  show: (tui) => tui.projectSelection !== null,
  isComplete: (tui) => tui.projectSelection?.confirmedProjectPath != null,
};
