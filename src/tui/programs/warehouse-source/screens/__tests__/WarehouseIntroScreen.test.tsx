/** The question that decides whether the login asks for the description and join permissions. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from 'ink-testing-library';

vi.mock('ink', () => vi.importActual<typeof import('ink')>('ink-actual'));
vi.mock('@utils/analytics', async (actual) => ({
  ...(await actual<Record<string, unknown>>()),
  analytics: { wizardCapture: vi.fn(), setTag: vi.fn() },
}));

import { buildSession, Program } from '@programs';
import {
  CATALOG_HINTS_CHOICE_KEY,
  CATALOG_HINTS_KEY,
  type CatalogHints,
} from '@programs/warehouse-source';
import { WizardStore } from '@tui/store';
import { WarehouseIntroScreen } from '../WarehouseIntroScreen';

const ENTER = '\r';
const DOWN = '\u001B[B';
const QUESTION = 'Describe your tables from your code?';
const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));

afterEach(cleanup);

async function open(offered: boolean, { detected = true } = {}) {
  const store = new WizardStore(Program.WarehouseSource);
  store.session = buildSession({ installDir: '/app' });
  const hints: CatalogHints = {
    signals: [{ orm: 'Prisma', path: 'prisma/schema.prisma' }],
    offered,
  };
  if (detected) {
    store.setFrameworkContext(CATALOG_HINTS_KEY, hints);
    store.setDetectionComplete();
  }
  const screen = render(<WarehouseIntroScreen store={store} />);
  await tick();
  const press = async (...keys: string[]) => {
    for (const key of keys) {
      screen.stdin.write(key);
      await tick();
    }
  };
  return {
    press,
    frame: () => screen.lastFrame() ?? '',
    choice: () => store.session.frameworkContext[CATALOG_HINTS_CHOICE_KEY],
    started: () => store.setupConfirmed,
    finishDetection: async () => {
      store.setFrameworkContext(CATALOG_HINTS_KEY, hints);
      store.setDetectionComplete();
      await tick();
    },
  };
}

describe('warehouse intro', () => {
  it('starts without a question when the step is not offered', async () => {
    const intro = await open(false);
    await intro.press(ENTER);
    expect([intro.started(), intro.choice()]).toEqual([true, undefined]);
  });

  it.each([
    ['yes', [ENTER], 'describe'],
    ['no', [DOWN, ENTER], 'skip'],
  ])(
    'asks before it starts, and keeps the answer %s',
    async (_name, keys, choice) => {
      const intro = await open(true);
      await intro.press(ENTER);
      expect(intro.frame()).toContain(QUESTION);
      expect(intro.frame()).toContain('Prisma');
      expect([intro.started(), intro.choice()]).toEqual([false, undefined]);

      await intro.press(...keys);
      expect([intro.started(), intro.choice()]).toEqual([true, choice]);
    },
  );

  it('cannot start before detection has decided whether to ask', async () => {
    const intro = await open(true, { detected: false });
    expect(intro.frame()).not.toContain('Continue');

    await intro.finishDetection();
    await intro.press(ENTER);
    expect(intro.frame()).toContain(QUESTION);
    expect(intro.started()).toBe(false);
  });

  it('goes back to the intro without an answer', async () => {
    const intro = await open(true);
    await intro.press(ENTER, DOWN, DOWN, ENTER);
    expect(intro.frame()).not.toContain(QUESTION);
    expect([intro.started(), intro.choice()]).toEqual([false, undefined]);
  });
});
