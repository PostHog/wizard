/**
 * The auth-error branches the frame snapshots do not render, and
 * ProgressList's skipped rows, with real Ink.
 */
import type { ReactElement } from 'react';
import { vi, describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from 'ink-testing-library';
import { Box } from 'ink';
import { AuthErrorScreen } from '@tui/screens/AuthErrorScreen';
import { ProgressList } from '@tui/primitives/ProgressList';

vi.mock(import('ink'), () =>
  vi.importActual<typeof import('ink')>('ink-actual'),
);

/** A store whose session and TUI state are both `state`: each screen reads the half it owns. */
function fakeStore(state: Record<string, unknown>): never {
  return {
    ...state,
    session: state,
    subscribe: () => () => undefined,
    getSnapshot: () => state,
  } as never;
}

/** The frame `el` renders: every `expected` string in it, no `forbidden` one. */
function expectFrame(
  el: ReactElement,
  expected: string[],
  forbidden: string[] = [],
): void {
  const frame = render(el).lastFrame() ?? '';
  expect(expected.filter((s) => !frame.includes(s))).toEqual([]);
  expect(forbidden.filter((s) => frame.includes(s))).toEqual([]);
}

describe('auth error screen and progress list', () => {
  afterEach(() => cleanup());

  it('AuthErrorScreen: expired session tells the user to re-run and log in', () => {
    expectFrame(
      <AuthErrorScreen
        store={fakeStore({
          authErrorDetail: {
            sessionExpired: true,
            logFilePath: '/tmp/posthog-wizard.log',
          },
        })}
      />,
      ['Your PostHog login expired', 'Re-run the wizard and log in again'],
      ['Region mismatch', 'claude auth logout'],
    );
  });

  it('AuthErrorScreen: defaults to PostHog API key guidance even without detail', () => {
    expectFrame(
      <AuthErrorScreen store={fakeStore({ authErrorDetail: null })} />,
      ['llm_gateway:read', 'Region mismatch'],
      ['Claude Code', 'claude auth logout'],
    );
  });

  it('ProgressList: not-needed tasks leave the list and long rows truncate', () => {
    expectFrame(
      <Box width={34}>
        <ProgressList
          items={[
            {
              label:
                'Install the PostHog SDK and configure the environment keys',
              status: 'completed',
            },
            { label: 'Add user identification', status: 'skipped' },
            { label: 'Write the setup report', status: 'pending' },
          ]}
        />
      </Box>,
      [
        'Install the PostHog SDK',
        '…',
        'Progress: 1/2 completed',
        '(1 skipped as not required)',
      ],
      // The not-needed task is gone and counts against nothing.
      ['Add user identification', 'not needed', '1/3'],
    );
  });
});
