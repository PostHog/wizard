import { vi, it, expect, afterEach } from 'vitest';
import { render, cleanup } from 'ink-testing-library';

vi.mock('ink', () => vi.importActual<typeof import('ink')>('ink-actual'));
// Screens capture events, and a test must never send them.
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
vi.mock(import('@tools'), async (actual) => ({
  ...(await actual()),
  fetchHealthIssues: vi.fn(),
}));

import { ApiError } from '@shared/api';
import { HostResolution } from '@shared/host-resolution';
import { OutroKind } from '@shared/outro';
import { fetchHealthIssues, type HealthIssue } from '@tools';
import { KeyboardHintsProvider } from '@tui/hooks/useKeyboardHints';
import { WizardStore } from '@tui/store';
import { press } from './helpers/press.no-jest';
import { DoctorReportScreen } from '@tui/tools/doctor/screens/DoctorReportScreen';

const HEALTH_URL = 'https://us.posthog.com/project/42/health';

const issue = (id: string): HealthIssue => ({
  id,
  kind: 'sdk_outdated',
  severity: 'warning',
  status: 'active',
  dismissed: false,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
});

const showReport = () => {
  const store = new WizardStore();
  store.setCredentials({
    accessToken: 'token',
    projectApiKey: 'phc_test',
    host: HostResolution.fromApiHost('https://us.i.posthog.com'),
    projectId: 42,
  });
  const screen = render(
    <KeyboardHintsProvider>
      <DoctorReportScreen store={store} />
    </KeyboardHintsProvider>,
  );
  return { store, screen };
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("asks once for the logged-in project's issues", async () => {
  vi.mocked(fetchHealthIssues).mockResolvedValue([]);
  const { store, screen } = showReport();
  await vi.waitFor(() => expect(screen.lastFrame()).toContain('Continue'));

  store.pushStatus('an unrelated change');
  await vi.waitFor(() => expect(screen.lastFrame()).toContain('Continue'));

  expect(fetchHealthIssues).toHaveBeenCalledExactlyOnceWith(
    'token',
    'https://us.i.posthog.com',
    42,
  );
});

it.each<[string, () => void, object]>([
  [
    'the number of issues and where to fix them',
    () =>
      vi.mocked(fetchHealthIssues).mockResolvedValue([issue('a'), issue('b')]),
    {
      kind: OutroKind.Success,
      message: 'Found 2 active issues.',
      continueUrl: HEALTH_URL,
    },
  ],
  [
    'a healthy project',
    () => vi.mocked(fetchHealthIssues).mockResolvedValue([]),
    {
      kind: OutroKind.Success,
      message: 'No active issues — your project looks healthy.',
      continueUrl: HEALTH_URL,
    },
  ],
  [
    'an expired login as an error',
    () =>
      vi
        .mocked(fetchHealthIssues)
        .mockRejectedValue(new ApiError('Unauthorized', 401)),
    {
      kind: OutroKind.Error,
      body: expect.stringContaining('session has expired') as string,
    },
  ],
])('ends on %s', async (_name, arrange, outro) => {
  arrange();
  const { store, screen } = showReport();
  await vi.waitFor(() => expect(screen.lastFrame()).toContain('Continue'));

  await press(screen, '\r');

  await vi.waitFor(() => expect(store.session.outroData).toMatchObject(outro));
});
