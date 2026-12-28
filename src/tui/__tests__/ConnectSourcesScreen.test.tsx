import { vi, it, expect, afterEach } from 'vitest';
import { render, cleanup } from 'ink-testing-library';
import { WizardStore } from '../store';
import { ConnectSourcesScreen } from '../screens/ConnectSourcesScreen';
import { KeyboardHintsProvider } from '../hooks/useKeyboardHints';
import type { ConnectResult } from '@agent/types';

vi.mock('ink', () => vi.importActual<typeof import('ink')>('ink-actual'));
vi.mock('@utils/clipboard', () => ({
  copyToClipboard: vi.fn().mockResolvedValue(true),
  openInBrowser: vi.fn().mockResolvedValue(true),
}));

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

const renderScreen = (store: WizardStore) =>
  render(
    <KeyboardHintsProvider>
      <ConnectSourcesScreen store={store} />
    </KeyboardHintsProvider>,
  );

afterEach(() => {
  cleanup();
});

it('keeps a copied source opened after another overlay covers the screen and closes', async () => {
  const store = new WizardStore();
  const finished: Promise<ConnectResult> = store.requestConnect({
    id: 'connect-1',
    indexUrl: 'https://us.posthog.com/project/1/data-warehouse/sources',
    sources: [
      {
        kind: 'Stripe',
        authMethod: 'oauth',
        connectUrl:
          'https://us.posthog.com/project/1/data-warehouse/connect/Stripe',
      },
    ],
  });

  const firstMount = renderScreen(store);
  await settle();
  firstMount.stdin.write('c');
  await settle();
  firstMount.unmount();

  const secondMount = renderScreen(store);
  await settle();
  secondMount.stdin.write('\u001b');

  await expect(finished).resolves.toEqual({
    outcome: 'done',
    opened: ['Stripe'],
  });
});

it('ignores a late open from an earlier connect request', () => {
  const store = new WizardStore();
  const sourceFor = (kind: string) => ({
    kind,
    authMethod: 'oauth' as const,
    connectUrl: `https://us.posthog.com/project/1/data-warehouse/connect/${kind}`,
  });
  void store.requestConnect({
    id: 'connect-1',
    indexUrl: 'https://us.posthog.com/project/1/data-warehouse/sources',
    sources: [sourceFor('Stripe')],
  });
  store.resolvePendingConnect({ outcome: 'skipped', opened: [] });
  void store.requestConnect({
    id: 'connect-2',
    indexUrl: 'https://us.posthog.com/project/1/data-warehouse/sources',
    sources: [sourceFor('Hubspot')],
  });
  store.markConnectSourceOpened('connect-2', 'Hubspot');

  store.markConnectSourceOpened('connect-1', 'Stripe');

  expect(store.connectOpenedKinds('connect-2')).toEqual(['Hubspot']);
});
