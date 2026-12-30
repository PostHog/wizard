import { vi, it, expect, afterEach } from 'vitest';
import { render, cleanup } from 'ink-testing-library';
import { WizardStore } from '../store';
import { ConnectSourcesScreen } from '../screens/ConnectSourcesScreen';
import { KeyboardHintsProvider } from '../hooks/useKeyboardHints';
import type { ConnectResult } from '@agent/types';
import { copyToClipboard, openInBrowser } from '@utils/clipboard';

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

const UP = '\u001b[A';
const DOWN = '\u001b[B';
const INDEX_URL = 'https://us.posthog.com/project/1/data-warehouse/connect';

const requestStripeAndHubspot = (store: WizardStore): Promise<ConnectResult> =>
  store.requestConnect({
    id: 'connect-1',
    indexUrl: INDEX_URL,
    sources: ['Stripe', 'Hubspot'].map((kind) => ({
      kind,
      authMethod: 'oauth' as const,
      connectUrl: `${INDEX_URL}/${kind}`,
    })),
  });

const press = async (
  screen: ReturnType<typeof renderScreen>,
  ...keys: string[]
) => {
  for (const key of keys) {
    screen.stdin.write(key);
    await settle();
  }
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it.each([
  ['enter', '\r'],
  ['o', 'o'],
])(
  '%s opens the focused source and keeps the screen up',
  async (_name, key) => {
    const store = new WizardStore();
    void requestStripeAndHubspot(store);
    const screen = renderScreen(store);
    await settle();

    await press(screen, DOWN, key);

    expect(openInBrowser).toHaveBeenCalledExactlyOnceWith(
      `${INDEX_URL}/Hubspot`,
    );
    expect(store.connectOpenedKinds('connect-1')).toEqual(['Hubspot']);
    expect(store.session.pendingConnect).not.toBeNull();
    expect(screen.lastFrame()).toContain('● waiting');
  },
);

it('reports the all sources page as opened without marking a source opened', async () => {
  const store = new WizardStore();
  const finished = requestStripeAndHubspot(store);
  const screen = renderScreen(store);
  await settle();

  await press(screen, DOWN, DOWN, '\r', 'c');

  expect(openInBrowser).toHaveBeenCalledExactlyOnceWith(INDEX_URL);
  expect(copyToClipboard).toHaveBeenCalledExactlyOnceWith(INDEX_URL);
  await press(screen, DOWN, '\r');
  await expect(finished).resolves.toEqual({
    opened: [],
    openedAllSources: true,
  });
});

it.each([
  ['Continue', [UP, '\r']],
  ['esc', ['\u001b']],
])('%s reports nothing opened', async (_name, keys) => {
  const store = new WizardStore();
  const finished = requestStripeAndHubspot(store);
  const screen = renderScreen(store);
  await settle();

  await press(screen, ...keys);

  await expect(finished).resolves.toEqual({
    opened: [],
    openedAllSources: false,
  });
});

it('esc finishes with the opened sources', async () => {
  const store = new WizardStore();
  const finished = requestStripeAndHubspot(store);
  const screen = renderScreen(store);
  await settle();

  await press(screen, '\r', '\u001b');

  await expect(finished).resolves.toEqual({
    opened: ['Stripe'],
    openedAllSources: false,
  });
});

it('o does nothing on Continue', async () => {
  const store = new WizardStore();
  void requestStripeAndHubspot(store);
  const screen = renderScreen(store);
  await settle();

  await press(screen, UP, 'o');

  expect(openInBrowser).not.toHaveBeenCalled();
  expect(store.session.pendingConnect).not.toBeNull();
});

it('marks only the sources the scan detected as found', async () => {
  const store = new WizardStore();
  store.setFrameworkContext('detectedWarehouseSources', [
    {
      kind: 'Stripe',
      label: 'Stripe',
      mode: 'deep-link',
      matchedSignal: 'found `stripe` in `package.json`',
    },
  ]);
  void requestStripeAndHubspot(store);
  const screen = renderScreen(store);
  await settle();

  const rowFor = (label: string) =>
    screen
      .lastFrame()
      ?.split('\n')
      .find((line) => line.includes(`${label} `));
  expect(rowFor('Stripe')).toContain('found');
  expect(rowFor('Hubspot')).toContain('not connected');
  expect(rowFor('Hubspot')).not.toContain('found');
});

it('fills the count once every source is connected', async () => {
  const store = new WizardStore();
  void requestStripeAndHubspot(store);
  const screen = renderScreen(store);
  await settle();

  store.sessions.markConnectSourcesConnected('connect-1', ['Stripe']);
  await settle();
  expect(screen.lastFrame()).toContain('○ 1/2 connected');

  store.sessions.markConnectSourcesConnected('connect-1', [
    'Stripe',
    'Hubspot',
  ]);
  await settle();
  expect(screen.lastFrame()).toContain('● 2/2 connected');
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
  await press(secondMount, UP, '\r');

  await expect(finished).resolves.toEqual({
    opened: ['Stripe'],
    openedAllSources: false,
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
  store.resolvePendingConnect({ opened: [], openedAllSources: false });
  void store.requestConnect({
    id: 'connect-2',
    indexUrl: 'https://us.posthog.com/project/1/data-warehouse/sources',
    sources: [sourceFor('Hubspot')],
  });
  store.markConnectSourceOpened('connect-2', 'Hubspot');

  store.markConnectSourceOpened('connect-1', 'Stripe');

  expect(store.connectOpenedKinds('connect-2')).toEqual(['Hubspot']);
});

it('reports each page the user opens, so the screen stays open longer', () => {
  const store = new WizardStore();
  const onUsed = vi.fn();
  void store.sessions.requestConnect(
    { id: 'connect-1', sources: [], indexUrl: INDEX_URL },
    onUsed,
  );
  store.markConnectSourceOpened('connect-1', 'Stripe');
  store.markConnectSourceOpened('connect-1', 'Stripe');
  store.markAllConnectSourcesOpened('connect-1');
  expect(onUsed).toHaveBeenCalledTimes(2);

  store.resolvePendingConnect({ opened: [], openedAllSources: false });
  store.sessions.noteConnectUsed();
  expect(onUsed).toHaveBeenCalledTimes(2);
});

it.each([
  ['a key press', [DOWN], true],
  ['an open that fails', ['o'], false],
  ['a copy that fails', ['c'], false],
])('counts %s as using the screen', async (_name, keys, opens) => {
  vi.mocked(openInBrowser).mockResolvedValue(opens);
  vi.mocked(copyToClipboard).mockResolvedValue(opens);
  const store = new WizardStore();
  const onUsed = vi.fn();
  void store.sessions.requestConnect(
    {
      id: 'connect-1',
      indexUrl: INDEX_URL,
      sources: [
        {
          kind: 'Stripe',
          authMethod: 'oauth',
          connectUrl: `${INDEX_URL}/Stripe`,
        },
      ],
    },
    onUsed,
  );
  const screen = renderScreen(store);
  await settle();

  await press(screen, ...keys);

  expect(onUsed).toHaveBeenCalled();
  expect(store.connectOpenedKinds('connect-1')).toEqual([]);
});

it('counts a source that newly connects as using the screen', () => {
  const store = new WizardStore();
  const onUsed = vi.fn();
  void store.sessions.requestConnect(
    { id: 'connect-1', sources: [], indexUrl: INDEX_URL },
    onUsed,
  );

  store.sessions.markConnectSourcesConnected('connect-1', []);
  expect(onUsed).not.toHaveBeenCalled();
  store.sessions.markConnectSourcesConnected('connect-1', ['Stripe']);
  store.sessions.markConnectSourcesConnected('connect-1', ['Stripe']);
  expect(onUsed).toHaveBeenCalledOnce();
});
