/**
 * WizardAskScreen mounted in Ink: what a person's keys and clipboard see.
 */
import { vi, it, expect, beforeEach, afterEach } from 'vitest';
import { flushInk } from './helpers/render-screen.no-jest';
import { render, cleanup } from 'ink-testing-library';
import { WizardStore } from '@tui/store';
import { KeyboardHintsProvider } from '@tui/hooks/useKeyboardHints';
import { ScreenVisibleContext } from '@tui/hooks/useScreenVisible';
import { WizardAskScreen } from '@tui/screens/WizardAskScreen';
import type { AskQuestion } from '@agent/types';
import { buildSession } from '@programs';

vi.mock('ink', () => vi.importActual<typeof import('ink')>('ink-actual'));

/** The system clipboard: holds what was copied last. */
const clipboard = vi.hoisted(() => ({ text: '' }));
vi.mock('@utils/clipboard', () => ({
  copyToClipboard: (text: string) => {
    clipboard.text = text;
    return Promise.resolve(true);
  },
  openInBrowser: () => Promise.resolve(true),
}));

const ENTER = '\r';
const KEY_PAGE =
  'https://us.posthog.com/project/42/settings/environment-secret-api-keys';

function ask(question: AskQuestion | AskQuestion[], visible = true) {
  const store = new WizardStore();
  store.launch(buildSession({ installDir: '/app' }));
  const answered = store.sessions.requestQuestion({
    id: 'request',
    source: 'Transactional email',
    questions: [question].flat(),
    richLinks: true,
  });
  const screen = (isVisible: boolean) => (
    <KeyboardHintsProvider>
      <ScreenVisibleContext.Provider value={isVisible}>
        <WizardAskScreen store={store} />
      </ScreenVisibleContext.Provider>
    </KeyboardHintsProvider>
  );
  const app = render(screen(visible));
  const press = async (key: string) => {
    await flushInk();
    app.stdin.write(key);
    await flushInk();
  };
  return { store, answered, press, show: () => app.rerender(screen(true)) };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  clipboard.text = '';
});

it('leaves the key the person copied on the clipboard when a secret question shows a link', async () => {
  clipboard.text = 'phs_copied_key';
  ask({
    id: 'key',
    kind: 'text',
    sensitive: true,
    prompt: `Paste the key from ${KEY_PAGE}`,
  });
  await flushInk();
  expect(clipboard.text).toBe('phs_copied_key');
});

it('leaves the clipboard alone when a secret choice shows a link', async () => {
  clipboard.text = 'phs_copied_key';
  ask({
    id: 'receipt',
    kind: 'single',
    sensitive: true,
    prompt: `Open your inbox: ${KEY_PAGE}`,
    options: [{ value: 'received', label: 'I received it' }],
  });
  await flushInk();
  expect(clipboard.text).toBe('phs_copied_key');
});

it('copies the link of a question that is not secret', async () => {
  clipboard.text = 'phs_copied_key';
  ask({
    id: 'key-settings',
    kind: 'single',
    prompt: `Create a key:\n${KEY_PAGE}`,
    options: [{ value: 'ready', label: 'I have the key' }],
  });
  await flushInk();
  expect(clipboard.text).toBe(KEY_PAGE);
});

it('copies the link when a question that is not secret follows a secret one with the same link', async () => {
  const { press } = ask([
    {
      id: 'key',
      kind: 'text',
      sensitive: true,
      prompt: `Paste the key from ${KEY_PAGE}`,
    },
    {
      id: 'key-settings',
      kind: 'single',
      prompt: `Create a key:\n${KEY_PAGE}`,
      options: [{ value: 'ready', label: 'I have the key' }],
    },
  ]);
  await press('phs_typed');
  expect(clipboard.text).toBe('');
  await press(ENTER);
  expect(clipboard.text).toBe(KEY_PAGE);
});

it('takes no answer while the terminal is too small to show the question', async () => {
  const { store, answered, press, show } = ask(
    {
      id: 'confirm',
      kind: 'single',
      prompt: 'Send one test?',
      options: [
        { value: 'skip', label: 'Cancel' },
        { value: 'send', label: 'Send test email' },
      ],
    },
    false,
  );
  await press(ENTER);
  expect(store.session.pendingQuestion?.id).toBe('request');
  show();
  await press(ENTER);
  await expect(answered).resolves.toEqual({ confirm: 'skip' });
});
