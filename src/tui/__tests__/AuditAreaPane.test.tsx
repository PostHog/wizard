import { vi, it, expect, afterEach } from 'vitest';
import { render, cleanup } from 'ink-testing-library';
import type { AuditCheck } from '@programs/audit';

vi.mock('ink', () => vi.importActual<typeof import('ink')>('ink-actual'));
vi.mock(import('@utils/clipboard'), async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, openInBrowser: vi.fn(actual.openInBrowser) };
});

import { openInBrowser } from '@utils/clipboard';
import { press } from './helpers/press.no-jest';
import { AuditAreaPane } from '@tui/programs/audit/screens/AuditAreaPane';

const check = (
  area: string,
  status: AuditCheck['status'] = 'pending',
): AuditCheck => ({ id: area, area, label: area, status });

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it('stays up when O finds no browser opener on the machine', async () => {
  // The real opener runs here, so its missing command reaches the pane.
  vi.stubEnv('PATH', '/nonexistent');
  const screen = render(
    <AuditAreaPane checks={[check('Installation')]} reportPath="report.md" />,
  );
  await vi.waitFor(() => expect(screen.lastFrame()).toContain('Learn more'));

  await press(screen, 'o');

  await vi.waitFor(() => expect(openInBrowser).toHaveResolvedWith(false));
  expect(screen.lastFrame()).toContain('Verifying installation');
});

it('moves to the next area as checks finish, and O opens its docs', async () => {
  vi.mocked(openInBrowser).mockResolvedValueOnce(true);
  const screen = render(
    <AuditAreaPane
      checks={[check('Installation'), check('Identification')]}
      reportPath="report.md"
    />,
  );
  await vi.waitFor(() =>
    expect(screen.lastFrame()).toContain('Verifying installation'),
  );

  screen.rerender(
    <AuditAreaPane
      checks={[check('Installation', 'pass'), check('Identification')]}
      reportPath="report.md"
    />,
  );
  await vi.waitFor(() =>
    expect(screen.lastFrame()).toContain('Verifying identification'),
  );
  await press(screen, 'O');

  await vi.waitFor(() =>
    expect(openInBrowser).toHaveBeenCalledExactlyOnceWith(
      'https://posthog.com/docs/product-analytics/identify',
    ),
  );
});

it('says the report is being written once every check is done', async () => {
  const screen = render(
    <AuditAreaPane
      checks={[check('Installation', 'pass'), check('Identification', 'error')]}
      reportPath="report.md"
    />,
  );

  await vi.waitFor(() => expect(screen.lastFrame()).toContain('report.md'));
  expect(screen.lastFrame()).not.toContain('Verifying');
});
