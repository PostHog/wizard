import { describe, expect, it } from 'vitest';
import { buildSession } from '@programs';
import type { WizardSession } from '@programs/types';
import { initialTuiState, type TuiState } from '@tui/tui-state';
import { TUI_PROGRAMS } from '../index';

const selfDriving = TUI_PROGRAMS['self-driving'];
if (!selfDriving) throw new Error('self-driving declares its TUI program');

/** A step predicate's input: a fresh session and the TUI's defaults, both writable. */
const tuiView = (): TuiState & { session: WizardSession } => ({
  ...initialTuiState({}),
  session: buildSession({}),
});

describe('self-driving TUI program', () => {
  it('ships its own Learn deck', () => {
    const blocks = selfDriving.deck?.() ?? [];
    expect(blocks.length).toBeGreaterThan(0);
  });

  it('ends on the outro', () => {
    const stepIds = selfDriving.flow.map((s) => s.id);
    expect(stepIds).toEqual([
      'intro',
      'integration-check',
      'health-check',
      'auth',
      'project-selection',
      'integrate-run',
      'self-driving-handoff',
      'self-driving-github',
      'run',
      'outro',
    ]);
  });
});

describe('integrate-run step', () => {
  const step = selfDriving.flow.find((s) => s.id === 'integrate-run');

  it('shows while the person chose to integrate and the project has no PostHog', () => {
    const view = tuiView();
    view.integrate = true;
    expect(step?.show?.(view)).toBe(true);
  });

  it('hides once the picked project already has PostHog, so the run goes straight to Self-driving', () => {
    const view = tuiView();
    view.integrate = true;
    view.session.frameworkContext.postHogPresent = true;
    expect(step?.show?.(view)).toBe(false);
  });
});
