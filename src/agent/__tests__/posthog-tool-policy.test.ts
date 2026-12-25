import { posthogExecBlockReason } from '@agent/posthog-tool-policy';

describe('posthogExecBlockReason', () => {
  const allowed = ['batch-export-get', 'batch-export-create'];

  test.each([
    ['a listed call', 'call batch-export-get {"id":"x"}'],
    ['a listed call with --json', 'call --json batch-export-get {}'],
    [
      'a listed call with two flags',
      'call --json --confirm batch-export-create {}',
    ],
    ['extra whitespace', '  call   batch-export-get   {}  '],
    ['help', 'help'],
    ['tools', 'tools'],
    ['search', 'search batch-export'],
    ['info of any tool', 'info --json batch-export-delete'],
    ['schema of any tool', 'schema batch-export-create destination'],
  ])('allows %s', (_name, command) => {
    expect(posthogExecBlockReason({ command }, allowed)).toBeUndefined();
  });

  test.each([
    ['an unlisted call', 'call batch-export-delete {}'],
    ['an unlisted call behind a flag', 'call --confirm batch-export-delete {}'],
    ['a prefix of a listed name', 'call batch-export {}'],
    ['a listed name with a suffix', 'call batch-export-getx {}'],
    ['a call with only flags', 'call --json'],
    ['a call with no tool', 'call'],
    ['an unknown verb', 'delete batch-export-get'],
    ['an empty command', ''],
  ])('blocks %s', (_name, command) => {
    expect(posthogExecBlockReason({ command }, allowed)).toBeDefined();
  });

  it('blocks a command that is not a string', () => {
    expect(posthogExecBlockReason({ command: 7 }, allowed)).toBeDefined();
  });
});
