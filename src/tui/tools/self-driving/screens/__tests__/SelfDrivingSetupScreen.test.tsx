import { stripVTControlCharacters } from 'node:util';
import { vi, it, expect, afterEach, beforeEach, describe } from 'vitest';
import { render, cleanup } from 'ink-testing-library';
import type { ApiProject } from '@shared/api';
import { HostResolution } from '@shared/host-resolution';
import { OutroKind } from '@shared/outro';
import type { QuickSetupPlan } from '@tools';
import { applyQuickSetup, fetchQuickSetupPlan, findProjectDoubt } from '@tools';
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
  findProjectDoubt: vi.fn(),
  fetchQuickSetupPlan: vi.fn(),
  applyQuickSetup: vi.fn(),
}));

const ENTER = '\r';
const DOWN = '\u001B[B';
const tick = (ms = 40) => new Promise((r) => setTimeout(r, ms));

const fetchPlan = vi.mocked(fetchQuickSetupPlan);
const apply = vi.mocked(applyQuickSetup);
const doubt = vi.mocked(findProjectDoubt);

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

function storeAtSetup(missingScopes: string[] = []): WizardStore {
  const store = new WizardStore('self-driving');
  store.completeSetup();
  store.sessions.setLogin({
    posthog: {
      accessToken: 'token',
      projectApiKey: 'phc_example',
      host: HostResolution.fromApiHost('https://us.posthog.com'),
      projectId: 42,
      missingScopes,
    },
    project: { id: 42, name: 'Acme web' } as ApiProject,
    apiUser: null,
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
  doubt.mockReset();
  doubt.mockResolvedValue(null);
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

  it('stops without asking or applying when quick setup is not available', async () => {
    fetchPlan.mockResolvedValue(plan({ scouts: [] }));
    const store = storeAtSetup();
    mount(store);

    await vi.waitFor(() =>
      expect(store.session.outroData).toMatchObject({
        kind: OutroKind.Error,
        body: 'Quick setup is not available for this project.',
      }),
    );
    expect(apply).not.toHaveBeenCalled();
  });

  it('stops before reading the project when a permission setup needs was declined', async () => {
    fetchPlan.mockResolvedValue(plan());
    const store = storeAtSetup(['inbox:write', 'task:write']);
    mount(store);

    await vi.waitFor(() =>
      expect(store.session.outroData?.kind).toBe(OutroKind.Error),
    );
    expect(store.session.outroData?.body).toContain('inbox:write');
    expect(store.session.outroData?.body).not.toContain('task:write');
    expect(fetchPlan).not.toHaveBeenCalled();
  });

  it('stops at the GitHub step when the login cannot see the connection', async () => {
    fetchPlan.mockResolvedValue(plan({ github_repository: 'missing' }));
    const store = storeAtSetup(['integration:read']);
    mount(store);

    await vi.waitFor(() =>
      expect(store.session.outroData?.body).toContain('integration:read'),
    );
  });

  it('offers only "No" for automatic PRs when task:write was declined', async () => {
    fetchPlan.mockResolvedValue(plan());
    const store = storeAtSetup(['task:write']);
    const { stdin, lastFrame } = mount(store);
    const frame = () => stripVTControlCharacters(lastFrame() ?? '');

    await vi.waitFor(() => expect(frame()).toContain('Open draft PRs'));
    expect(frame()).toContain('task:write permission was not approved');
    expect(frame()).not.toContain('Yes, open draft PRs');
    stdin.write(DOWN);
    await tick();
    stdin.write(ENTER);

    await vi.waitFor(() => expect(apply).toHaveBeenCalled());
    expect(apply.mock.calls[0][1]).toEqual({ automatic_implementation: false });
  });

  it.each([
    [
      'another project is named',
      { kind: 'mismatch' as const, file: '.env.local' },
      '.env.local belongs to another project',
    ],
    [
      'the repo could not be checked',
      { kind: 'incomplete' as const },
      'could not read enough of this repo',
    ],
  ])(
    'stops without reading or changing setup on Enter when %s',
    async (_name, found, text) => {
      doubt.mockResolvedValue(found);
      fetchPlan.mockResolvedValue(plan({ completed: true }));
      const store = storeAtSetup();
      const { stdin, lastFrame } = mount(store);

      await vi.waitFor(() =>
        expect(stripVTControlCharacters(lastFrame() ?? '')).toContain(text),
      );
      stdin.write(ENTER);

      await vi.waitFor(() =>
        expect(stripVTControlCharacters(lastFrame() ?? '')).toContain(
          'choose the project this repo uses',
        ),
      );
      expect(fetchPlan).not.toHaveBeenCalled();
      expect(apply).not.toHaveBeenCalled();
    },
  );

  it('goes on with setup when the person keeps the project they picked', async () => {
    doubt.mockResolvedValue({ kind: 'mismatch', file: '.env.local' });
    fetchPlan.mockResolvedValue(plan());
    const { stdin, lastFrame } = mount(storeAtSetup());
    const shows = (text: string) =>
      vi.waitFor(() =>
        expect(stripVTControlCharacters(lastFrame() ?? '')).toContain(text),
      );

    await shows('belongs to another project');
    stdin.write(DOWN);
    await tick();
    stdin.write(ENTER);
    await shows('Set up PostHog Self-driving in Acme web');
  });

  it('does not credit an agent on the final screen', async () => {
    fetchPlan.mockResolvedValue(plan());
    const { stdin, lastFrame } = mount(storeAtSetup());
    const frame = () => stripVTControlCharacters(lastFrame() ?? '');

    await vi.waitFor(() => expect(frame()).toContain('Open draft PRs'));
    stdin.write(ENTER);

    await vi.waitFor(() => expect(frame()).toContain('What changed:'));
    expect(frame()).not.toContain('LLM agent');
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

  it('reads the plan again on retry and drops a pick it no longer offers', async () => {
    const offered = plan({
      suggestions: [
        {
          id: 's-1',
          kind: 'custom',
          skill_name: 'signals-scout-checkout',
          title: 'Watch checkout',
          description: 'Flags checkout drops.',
        },
      ],
    });
    fetchPlan.mockResolvedValueOnce(offered).mockResolvedValueOnce(plan());
    apply.mockRejectedValueOnce(new Error('Setup was interrupted.'));
    const store = storeAtSetup();
    const { stdin, lastFrame } = mount(store);
    const shows = (text: string) =>
      vi.waitFor(() =>
        expect(stripVTControlCharacters(lastFrame() ?? '')).toContain(text),
      );

    await shows('Open draft PRs');
    stdin.write(ENTER);
    await shows('Watch checkout');
    stdin.write(DOWN);
    await tick();
    stdin.write(ENTER);
    await tick();
    stdin.write(DOWN);
    await tick();
    stdin.write(ENTER);
    await shows('Setup was interrupted.');
    stdin.write(ENTER);

    await vi.waitFor(() =>
      expect(store.session.outroData?.kind).toBe(OutroKind.Success),
    );
    expect(apply.mock.calls.map((call) => call[1])).toEqual([
      { automatic_implementation: false, suggestion_ids: ['s-1'] },
      { automatic_implementation: false },
    ]);
  });

  it('sends only the picked suggestion when another shares its title', async () => {
    const suggestion = {
      kind: 'custom' as const,
      skill_name: 'signals-scout-checkout',
      title: 'None',
      description: 'Flags checkout drops.',
    };
    fetchPlan.mockResolvedValue(
      plan({
        suggestions: [
          { ...suggestion, id: 's-1' },
          { ...suggestion, id: 's-2' },
        ],
      }),
    );
    const { stdin, lastFrame } = mount(storeAtSetup());
    const shows = (text: string) =>
      vi.waitFor(() =>
        expect(stripVTControlCharacters(lastFrame() ?? '')).toContain(text),
      );

    await shows('Open draft PRs');
    stdin.write(ENTER);
    await shows('Flags checkout drops.');
    for (const key of [DOWN, ENTER, DOWN, DOWN, ENTER]) {
      stdin.write(key);
      await tick();
    }

    await vi.waitFor(() => expect(apply).toHaveBeenCalled());
    expect(apply.mock.calls[0][1]).toEqual({
      automatic_implementation: false,
      suggestion_ids: ['s-1'],
    });
  });

  it('does not promise a first report while billing is paused', async () => {
    fetchPlan.mockResolvedValue(
      plan({ billing_pause_detail: 'Your trial has ended.' }),
    );
    const store = storeAtSetup();
    const { stdin, lastFrame } = mount(store);

    await vi.waitFor(() =>
      expect(stripVTControlCharacters(lastFrame() ?? '')).toContain(
        'Your trial has ended.',
      ),
    );
    stdin.write(ENTER);

    await vi.waitFor(() =>
      expect(store.session.outroData?.kind).toBe(OutroKind.Success),
    );
    expect(store.session.outroData?.body).toContain(
      'No first report was started',
    );
    expect(store.session.outroData?.body).not.toContain('being prepared');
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
