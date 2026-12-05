import { describe, expect, it } from 'vitest';
import { PROGRAM_REGISTRY } from '@programs';
import { AGENT_SKILL_STEPS } from '../shared/skill-flow';
import { getTuiProgram } from '../index';

describe('program flows', () => {
  it('shows a health-check screen exactly for programs whose run checks readiness', () => {
    for (const config of PROGRAM_REGISTRY) {
      if (!config.run) continue;
      const hasScreen = getTuiProgram(config.id).flow.some(
        (step) => step.screenId === 'health-check',
      );
      expect(hasScreen, config.id).toBe(config.healthCheck !== false);
    }
  });

  it('shows the shared project picker after login for every program that picks its project', () => {
    for (const config of PROGRAM_REGISTRY) {
      if (!config.run || !config.appliesTo) continue;
      const ids = getTuiProgram(config.id).flow.map((step) => step.screenId);
      // The run waits on this step for the pick, so a flow without it would hang.
      expect(
        ids.filter((id) => id === 'project-picker'),
        config.id,
      ).toHaveLength(1);
      expect(ids.indexOf('auth'), config.id).toBeLessThan(
        ids.indexOf('project-picker'),
      );
    }
  });

  it('metrics uses the agent-skill flow with its own intro', () => {
    const [intro, ...rest] = getTuiProgram('metrics').flow;
    expect(intro.id).toBe('intro');
    expect(intro.screenId).toBe('metrics-intro');
    expect(rest).toEqual(AGENT_SKILL_STEPS.slice(1));
  });

  it('error-tracking shows its intro and the shared project picker after login, before the run', () => {
    const flow = getTuiProgram('error-tracking').flow;
    const step = (id: string) => flow.find((s) => s.id === id);
    expect(step('intro')?.screenId).toBe('error-tracking-intro');
    const ids = flow.map((s) => s.id);
    expect(ids.indexOf('auth')).toBeLessThan(ids.indexOf('project-selection'));
    expect(ids.indexOf('project-selection')).toBeLessThan(ids.indexOf('run'));
    expect(step('project-selection')?.screenId).toBe('project-picker');
  });

  it('posthog-integration adds no steps for the warehouse suggestion', () => {
    expect(getTuiProgram('posthog-integration').flow.map((s) => s.id)).toEqual([
      'intro',
      'health-check',
      'setup',
      'auth',
      'project-selection',
      'run',
      'outro',
      'mcp',
      'email-provider-offer',
      'hog-install',
    ]);
  });
});
