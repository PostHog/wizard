import { stripVTControlCharacters } from 'node:util';
import { vi, it, expect, afterEach, beforeEach, describe } from 'vitest';
import { render, cleanup } from 'ink-testing-library';
import { HostResolution } from '@shared/host-resolution';
import { OutroKind } from '@shared/outro';
import { WizardReadiness } from '@shared/health-checks/readiness';
import type { QuickSetupPlan } from '@tools';
import { applyQuickSetup, fetchQuickSetupPlan } from '@tools';
import { ScreenContainer } from '@tui/primitives/ScreenContainer';
import { createScreens, createServices } from '@tui/screen-registry';
import { WizardStore } from '@tui/store';

vi.mock('ink', () => vi.importActual<typeof import('ink')>('ink-actual'));
vi.mock(import('@utils/analytics'), () => ({
  analytics: {
    capture: vi.fn(),
    wizardCapture: vi.fn(),
    captureException: vi.fn(),
    setTag: vi.fn(),
  } as never,
  sessionProperties: vi.fn(() => ({})),
}));
vi.mock(import('@tools'), async (actual) => ({
  ...(await actual()),
  fetchQuickSetupPlan: vi.fn(),
  applyQuickSetup: vi.fn(),
}));

const ENTER = '\r';
const DOWN = '\u001B[B';
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const fetchPlan = vi.mocked(fetchQuickSetupPlan);
const apply = vi.mocked(applyQuickSetup);

const plan = (overrides: Partial<QuickSetupPlan> = {}): QuickSetupPlan => ({
  completed: false,
  github_repository: 'connected',
  ai_data_processing_approved: true,
  billing_pause_detail: null,
  sources: [
    {
      source_product: 'error_tracking',
      source_type: 'issue_created',
      label: 'Error tracking',
    },
  ],
  scouts: [{ skill_name: 'signals-scout-general', display_name: 'General' }],
  suggestions: [],
  automatic_implementation_default: false,
  ...overrides,
});

function storeAtSetup(): WizardStore {
  const store = new WizardStore('self-driving');
  store.completeSetup();
  store.setReadinessResult({
    decision: WizardReadiness.Yes,
    health: {} as never,
    reasons: [],
  });
  store.setCredentials({
    accessToken: 'token',
    projectApiKey: 'phc_example',
    host: HostResolution.fromApiHost('https://us.posthog.com'),
    projectId: 42,
  });
  return store;
}

function mount(store: WizardStore) {
  const app = render(
    <ScreenContainer
      store={store}
      screens={createScreens(store, createServices(store))}
    />,
  );
  for (const [key, value] of Object.entries({ columns: 120, rows: 40 })) {
    Object.defineProperty(app.stdout, key, { value, configurable: true });
  }
  app.stdout.emit('resize');
  return app;
}

beforeEach(() => {
  fetchPlan.mockReset();
  apply.mockReset();
  apply.mockResolvedValue({
    completed_at: '2026-12-21T00:00:00Z',
    first_report: { status: 'pending' },
  });
});

afterEach(cleanup);

describe('SelfDrivingSetupScreen', () => {
  it('ends on the inbox link without applying when setup is already done', async () => {
    fetchPlan.mockResolvedValue(plan({ completed: true }));
    const store = storeAtSetup();
    mount(store);

    await vi.waitFor(() =>
      expect(store.session.outroData?.message).toBe(
        'Self-driving is already set up for this project.',
      ),
    );
    expect(store.session.outroData?.primaryLink?.url).toBe(
      'https://us.posthog.com/project/42/inbox',
    );
    expect(apply).not.toHaveBeenCalled();
  });

  it('applies with automatic PRs off when Enter takes the default', async () => {
    fetchPlan.mockResolvedValue(plan());
    const store = storeAtSetup();
    const { stdin, lastFrame } = mount(store);

    await vi.waitFor(() =>
      expect(stripVTControlCharacters(lastFrame() ?? '')).toMatch(
        /▸ +No, I'll start PRs myself/,
      ),
    );
    stdin.write(ENTER);

    await vi.waitFor(() =>
      expect(store.session.outroData?.kind).toBe(OutroKind.Success),
    );
    expect(apply).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: 42 }),
      { automatic_implementation: false },
      expect.anything(),
    );
    expect(store.session.outroData?.changes).toContain(
      'Automatic draft PRs: off',
    );
  });

  it('sends the picked suggestion ids', async () => {
    fetchPlan.mockResolvedValue(
      plan({
        suggestions: [
          {
            id: 's-1',
            kind: 'canonical',
            skill_name: 'signals-scout-apm',
            title: 'Watch slow endpoints',
            description: 'Flags endpoints whose latency climbs.',
          },
        ],
      }),
    );
    const store = storeAtSetup();
    const { stdin, lastFrame } = mount(store);

    await vi.waitFor(() =>
      expect(stripVTControlCharacters(lastFrame() ?? '')).toContain(
        'Open draft PRs',
      ),
    );
    stdin.write(DOWN);
    await tick();
    stdin.write(ENTER);
    await vi.waitFor(() =>
      expect(stripVTControlCharacters(lastFrame() ?? '')).toMatch(/None/),
    );
    // None, then the suggestion: tick it, then walk down to the confirm button.
    stdin.write(DOWN);
    await tick();
    stdin.write(ENTER);
    await tick();
    stdin.write(DOWN);
    await tick();
    stdin.write(ENTER);

    await vi.waitFor(() => expect(apply).toHaveBeenCalled());
    expect(apply.mock.calls[0][1]).toEqual({
      automatic_implementation: true,
      suggestion_ids: ['s-1'],
    });
  });
});
