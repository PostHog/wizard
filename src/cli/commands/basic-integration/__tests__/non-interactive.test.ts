import { setLauncher } from '@shared/launcher';
import { collectEnd } from '../../../runners/signals';
import { failNonInteractive } from '../non-interactive';

vi.mock(import('@shared/errors'), async (importOriginal) => ({
  ...(await importOriginal()),
  emitWizardError: vi.fn(),
}));

describe('failNonInteractive', () => {
  // A person who reads this under hog types hog's command.
  test("names the launcher's command", async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    setLauncher({ name: 'hog', command: 'hog wizard' });

    try {
      await expect(collectEnd(() => failNonInteractive())).resolves.toBe(1);

      const printed = log.mock.calls.join('\n');
      expect(printed).toContain('  hog wizard --ci');
      expect(printed).not.toContain('npx @posthog/wizard');
    } finally {
      setLauncher(undefined);
      log.mockRestore();
    }
  });
});
