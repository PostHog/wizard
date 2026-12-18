import { expect, it } from 'vitest';
import { migrationReportPath } from '../email-follow-up';

it('shows no terminal control characters from the app directory', () => {
  expect(migrationReportPath('/srv/web\u001b[2J', 'report.md')).toBe(
    '/srv/web?[2J/report.md',
  );
});
