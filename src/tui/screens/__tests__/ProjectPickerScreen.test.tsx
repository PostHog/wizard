/** The project picker's first row is the folder the run started in; Enter still keeps the run's default. */
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render } from 'ink-testing-library';

vi.mock('ink', () => vi.importActual<typeof import('ink')>('ink-actual'));

import type { ProjectSelection } from '@programs/types';
import { PickerMenu } from '@tui/primitives/index';
import { Icons } from '@tui/styles';
import { pickerInitialValue, pickerOptions } from '../ProjectPickerScreen';

const ENTER = '\r';
const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));

afterEach(cleanup);

it('lists the start folder first, and Enter picks the default below it', async () => {
  const projects: ProjectSelection['projects'] = [
    { path: 'apps/web', eligible: true, isMainApp: true },
    { path: 'apps/admin', eligible: true, isMainApp: false },
    {
      path: '.',
      eligible: false,
      isRunProject: true,
      exclusionLabel: 'workspace root',
      isMainApp: false,
    },
  ];
  const onSelect = vi.fn();
  const screen = render(
    <PickerMenu
      options={pickerOptions(projects, 'apps/web')}
      initialValue={pickerInitialValue(projects, 'apps/web')}
      onSelect={onSelect}
    />,
  );
  await tick();

  const rows = (screen.lastFrame() ?? '')
    .split('\n')
    .filter((line) => line.includes('./'));
  expect(rows[0]).toContain('where you started');
  expect(rows[1]).toContain('./apps/web');
  // Every pickable row carries a diamond: open for the start folder, filled for the default.
  expect(rows[0]).toContain(Icons.diamondOpen);
  expect(rows[1]).toContain(Icons.diamond);

  screen.stdin.write(ENTER);
  await tick();
  expect(onSelect).toHaveBeenCalledWith('apps/web');
});
