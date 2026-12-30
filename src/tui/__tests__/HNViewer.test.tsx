import { vi, it, expect, afterEach, beforeEach } from 'vitest';
import { render, cleanup } from 'ink-testing-library';

vi.mock('ink', () => vi.importActual<typeof import('ink')>('ink-actual'));
vi.mock('@utils/clipboard', () => ({
  openInBrowser: vi.fn().mockResolvedValue(true),
}));

import { openInBrowser } from '@utils/clipboard';
import { KeyboardHintsProvider } from '../hooks/useKeyboardHints';
import { HNViewer } from '../primitives/HNViewer';
import { press } from './helpers/press.no-jest';

const renderViewer = () =>
  render(
    <KeyboardHintsProvider>
      <HNViewer />
    </KeyboardHintsProvider>,
  );

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      const id = /item\/(\d+)\.json$/.exec(url)?.[1];
      return Promise.resolve(
        Response.json(
          id
            ? {
                id: Number(id),
                title: `Story ${id}`,
                by: 'pg',
                time: 0,
                score: 1,
              }
            : Array.from({ length: 12 }, (_, i) => 101 + i),
        ),
      );
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it.each([
  ['1', 101],
  ['0', 110],
])('%s opens its story with the platform opener', async (key, id) => {
  const screen = renderViewer();
  await vi.waitFor(() => expect(screen.lastFrame()).toContain('Story 110'));

  await press(screen, key);

  await vi.waitFor(() =>
    expect(openInBrowser).toHaveBeenCalledExactlyOnceWith(
      `https://news.ycombinator.com/item?id=${id}`,
    ),
  );
});
