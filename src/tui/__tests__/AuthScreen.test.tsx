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
vi.mock('@utils/clipboard', () => ({
  copyToClipboard: vi.fn().mockResolvedValue(true),
}));

import { copyToClipboard } from '@utils/clipboard';
import { KeyboardHintsProvider } from '../hooks/useKeyboardHints';
import { Overlay } from '../router';
import { AuthScreen } from '../screens/AuthScreen';
import { WizardStore } from '../store';
import { press } from './helpers/press.no-jest';

const LOGIN_URL = `https://us.posthog.com/oauth/authorize?scope=${'x'.repeat(
  200,
)}`;

const showLogin = async (loginUrl: string | null = LOGIN_URL) => {
  const store = new WizardStore();
  store.setLoginUrl(loginUrl);
  const screen = render(
    <KeyboardHintsProvider>
      <AuthScreen store={store} />
    </KeyboardHintsProvider>,
  );
  await vi.waitFor(() =>
    expect(screen.lastFrame()).toContain('Waiting for authentication'),
  );
  return { store, screen };
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('copies the whole login link when the terminal is too narrow to show it', async () => {
  const { screen } = await showLogin();
  expect(screen.lastFrame()).toContain('too small to show the full link');

  await press(screen, 'c');

  await vi.waitFor(() =>
    expect(screen.lastFrame()).toContain('Link copied to clipboard'),
  );
  expect(copyToClipboard).toHaveBeenCalledExactlyOnceWith(LOGIN_URL);
});

it('offers pasting the callback URL when there is no clipboard', async () => {
  vi.mocked(copyToClipboard).mockResolvedValueOnce(false);
  const { screen } = await showLogin();

  await press(screen, 'c');

  await vi.waitFor(() =>
    expect(screen.lastFrame()).toContain("Couldn't reach a clipboard"),
  );
});

it('opens the paste screen on p', async () => {
  const { store, screen } = await showLogin();

  await press(screen, 'p');

  await vi.waitFor(() =>
    expect(store.router.activeScreen).toBe(Overlay.ManualAuthCode),
  );
});

it('ignores c and p until there is a login link', async () => {
  const { store, screen } = await showLogin(null);

  // Opening the privacy view last shows both earlier keys were handled.
  await press(screen, 'c', 'p', 'i');

  await vi.waitFor(() => expect(screen.lastFrame()).toContain('Back'));
  expect(copyToClipboard).not.toHaveBeenCalled();
  expect(store.router.activeScreen).not.toBe(Overlay.ManualAuthCode);
});

it('turns the login keys off while the privacy view is open', async () => {
  const { store, screen } = await showLogin();
  await press(screen, 'i');
  await vi.waitFor(() => expect(screen.lastFrame()).toContain('Back'));

  await press(screen, 'c', 'p', '\r');

  await vi.waitFor(() =>
    expect(screen.lastFrame()).toContain('Waiting for authentication'),
  );
  expect(copyToClipboard).not.toHaveBeenCalled();
  expect(store.router.activeScreen).not.toBe(Overlay.ManualAuthCode);
});
