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

const PENDING: AuditCheck = {
  id: 'sdk',
  area: 'Installation',
  label: 'SDK installed',
  status: 'pending',
};

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it('stays up when O finds no browser opener on the machine', async () => {
  // The real opener runs here, so its missing command reaches the pane.
  vi.stubEnv('PATH', '/nonexistent');
  const screen = render(
    <AuditAreaPane checks={[PENDING]} reportPath="report.md" />,
  );
  await vi.waitFor(() => expect(screen.lastFrame()).toContain('Learn more'));

  await press(screen, 'o');

  await vi.waitFor(() => expect(openInBrowser).toHaveResolvedWith(false));
  expect(screen.lastFrame()).toContain('Verifying installation');
});
