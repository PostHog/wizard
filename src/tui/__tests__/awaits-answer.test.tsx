import { vi, describe, it, expect } from 'vitest';
import { render } from 'ink-testing-library';
import { AnswerWaitProvider } from '@tui/hooks/useAwaitsAnswer';
import { ConfirmationInput, PickerMenu } from '@tui/primitives/index';
import type { AnswerWait } from '@tui/tui-state';

vi.mock(import('ink'), () =>
  vi.importActual<typeof import('ink')>('ink-actual'),
);

describe('useAwaitsAnswer', () => {
  it('reports a picker while it is mounted', () => {
    const changes: Array<AnswerWait | null> = [];
    const app = render(
      <AnswerWaitProvider onChange={(w) => changes.push(w)}>
        <PickerMenu
          message="Which app should we set up?"
          options={[{ label: 'web', value: 'web' }]}
          onSelect={() => undefined}
        />
      </AnswerWaitProvider>,
    );
    expect(changes.at(-1)).toEqual({
      kind: 'question',
      msg: 'Which app should we set up?',
    });
    app.unmount();
    expect(changes.at(-1)).toBeNull();
  });

  it('reports the latest input when several are mounted', () => {
    const changes: Array<AnswerWait | null> = [];
    const app = render(
      <AnswerWaitProvider onChange={(w) => changes.push(w)}>
        <PickerMenu
          message="Pick one"
          options={[{ label: 'a', value: 'a' }]}
          onSelect={() => undefined}
        />
      </AnswerWaitProvider>,
    );
    app.rerender(
      <AnswerWaitProvider onChange={(w) => changes.push(w)}>
        <PickerMenu
          message="Pick one"
          options={[{ label: 'a', value: 'a' }]}
          onSelect={() => undefined}
        />
        <ConfirmationInput
          message="Overwrite your settings?"
          onConfirm={() => undefined}
          onCancel={() => undefined}
        />
      </AnswerWaitProvider>,
    );
    expect(changes.at(-1)).toEqual({
      kind: 'permission',
      msg: 'Overwrite your settings?',
    });
    app.unmount();
  });
});
