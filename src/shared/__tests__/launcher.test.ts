import { afterEach, describe, expect, it } from 'vitest';
import {
  mcpTutorialCommandLine,
  setLauncher,
  withoutClaudeCode,
} from '@shared/launcher';

describe('launcher', () => {
  afterEach(() => {
    setLauncher(undefined);
  });

  it('builds mcpTutorialCommandLine from npx when no launcher is set', () => {
    expect(mcpTutorialCommandLine(false)).toBe(
      'npx @posthog/wizard mcp tutorial',
    );
    expect(mcpTutorialCommandLine(true)).toBe(
      'npx @posthog/wizard mcp tutorial --no-telemetry',
    );
  });

  it('builds mcpTutorialCommandLine from the launcher command when running under hog', () => {
    setLauncher({ name: 'hog', command: 'hog wizard' });

    expect(withoutClaudeCode()).toBe(true);
    expect(mcpTutorialCommandLine(false)).toBe('hog wizard mcp tutorial');
    expect(mcpTutorialCommandLine(true)).toBe(
      'hog wizard mcp tutorial --no-telemetry',
    );
  });
});
