import { vi, it, expect, afterEach } from 'vitest';
import { render, cleanup } from 'ink-testing-library';

vi.mock('ink', () => vi.importActual<typeof import('ink')>('ink-actual'));
vi.mock(import('@utils/analytics'), () => ({
  analytics: {
    capture: vi.fn(),
    wizardCapture: vi.fn(),
    captureException: vi.fn(),
    setTag: vi.fn(),
    shutdown: vi.fn().mockResolvedValue(undefined),
  } as never,
  sessionProperties: vi.fn(() => ({})),
}));

import { Program } from '@programs';
import { WizardReadiness } from '@shared/health-checks/readiness';
import { ServiceHealthStatus } from '@shared/health-checks/types';
import { OutroKind } from '@shared/outro';
import { KeyboardHintsProvider } from '../hooks/useKeyboardHints';
import { HealthCheckScreen } from '../screens/health/HealthCheckScreen';
import { WizardStore } from '../store';
import { press } from './helpers/press.no-jest';

afterEach(cleanup);

it.each([
  ['enter', '\r'],
  ['escape', '\u001b'],
])('%s ends the run with 1 when skills are unavailable', async (_name, key) => {
  const store = new WizardStore(Program.PostHogIntegration);
  store.setReadinessResult({
    decision: WizardReadiness.No,
    health: { skillsOrigin: { status: ServiceHealthStatus.Down } },
    reasons: ['Skill downloads are unavailable.'],
  });
  const screen = render(
    <KeyboardHintsProvider>
      <HealthCheckScreen store={store} />
    </KeyboardHintsProvider>,
  );
  await vi.waitFor(() => expect(screen.lastFrame()).toContain('Exit [Esc]'));

  await press(screen, key);

  await vi.waitFor(() =>
    expect(store.session.outroData).toMatchObject({
      kind: OutroKind.Error,
      message: 'Exited due to service outage.',
    }),
  );
  store.setOutroDismissed();
  await vi.waitFor(() => expect(store.exitRequest).toBe(1));
});
