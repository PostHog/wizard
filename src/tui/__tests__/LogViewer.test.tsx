import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { vi, it, expect, beforeEach, afterEach } from 'vitest';
import { render, cleanup } from 'ink-testing-library';

vi.mock('ink', () => vi.importActual<typeof import('ink')>('ink-actual'));

import { LogViewer } from '../primitives/LogViewer';

let folder: string;
let log: string;

beforeEach(() => {
  folder = mkdtempSync(path.join(tmpdir(), 'wizard-log-'));
  log = path.join(folder, 'wizard.log');
});

afterEach(() => {
  cleanup();
  rmSync(folder, { recursive: true, force: true });
});

const shown = (screen: ReturnType<typeof render>) =>
  stripVTControlCharacters(screen.lastFrame() ?? '')
    .split('\n')
    .filter(Boolean);

it('shows the last lines that fit', async () => {
  writeFileSync(log, 'one\ntwo\nthree\nfour');
  const screen = render(<LogViewer filePath={log} height={3} />);

  await vi.waitFor(() =>
    expect(shown(screen)).toEqual(['two', 'three', 'four']),
  );
});

it('follows lines written while it is open', async () => {
  writeFileSync(log, 'one\ntwo');
  const screen = render(<LogViewer filePath={log} height={2} />);
  await vi.waitFor(() => expect(shown(screen)).toEqual(['one', 'two']));

  // Repeats until seen, because a new watcher can miss the first write.
  await vi.waitFor(
    () => {
      appendFileSync(log, '\nthree');
      expect(shown(screen)).toEqual(['three', 'three']);
    },
    { timeout: 4000, interval: 300 },
  );
});

it('picks up a log created after it opens', async () => {
  const screen = render(<LogViewer filePath={log} height={2} />);
  await vi.waitFor(() =>
    expect(shown(screen)).toEqual(['(No log file found)']),
  );

  writeFileSync(log, 'first line');

  await vi.waitFor(() => expect(shown(screen)).toEqual(['first line']), {
    timeout: 4000,
  });
});

it('reads only the end of a large log, from a whole line', async () => {
  const line = `${'x'.repeat(60)}\n`;
  writeFileSync(log, `start of log\n${line.repeat(5000)}end of log`);
  const screen = render(<LogViewer filePath={log} height={6000} />);

  await vi.waitFor(() => expect(shown(screen).at(-1)).toBe('end of log'));
  const lines = shown(screen);
  expect(lines).not.toContain('start of log');
  expect(lines.length).toBeLessThan(5000);
  expect(lines[0]).toBe('x'.repeat(60));
});
