/** The MCP screen reports its outcome when the results show, not on the Enter that leaves them. */
import { vi, it, expect, afterEach } from 'vitest';
import { render, cleanup } from 'ink-testing-library';

vi.mock(import('ink'), () =>
  vi.importActual<typeof import('ink')>('ink-actual'),
);
const wizardCapture = vi.hoisted(() => vi.fn());
vi.mock(import('@utils/analytics'), () => ({
  analytics: {
    capture: vi.fn(),
    wizardCapture,
    captureException: vi.fn(),
    setTag: vi.fn(),
  } as never,
  sessionProperties: vi.fn(() => ({})),
}));

import { buildSession } from '@programs';
import { McpOutcome } from '@shared/run-state';
import { McpClientStatus } from '@shared/mcp-clients/results';
import type { McpInstaller } from '@tui/services/mcp-installer';
import { McpScreen } from '@tui/screens/McpScreen';
import { WizardStore } from '@tui/store';
import { programStatusOf } from '@tui/program-status';
import { Tool } from '@tools';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const installer: McpInstaller = {
  detectClients: () =>
    Promise.resolve([
      {
        name: 'Cursor',
        kind: 'local',
        supportsPlugin: false,
        pluginBundlesMcp: false,
      },
    ]),
  detectInstalled: () =>
    Promise.resolve([
      {
        name: 'Cursor',
        kind: 'local',
        supportsPlugin: false,
        pluginBundlesMcp: false,
      },
    ]),
  install: () =>
    Promise.resolve([{ name: 'Cursor', status: McpClientStatus.Changed }]),
  remove: () =>
    Promise.resolve([{ name: 'Cursor', status: McpClientStatus.Changed }]),
  installPlugins: () => Promise.resolve([]),
};

const ENTER = '\r';
const DOWN = '\u001B[B';
const ESC = '\u001B';
// A prompt's frame renders before its input handler attaches in a passive
// effect, so a key written on the same turn as the frame can be dropped.
const tick = () => new Promise((r) => setTimeout(r, 20));

const mcpCompleteCalls = () =>
  wizardCapture.mock.calls.filter(([event]) => event === 'mcp complete');

it('reports a removal once, as its results show, before the Enter that completes the step', async () => {
  const store = new WizardStore(Tool.McpRemove);
  store.session = buildSession({ installDir: '/app' });
  const { stdin, lastFrame } = render(
    <McpScreen store={store} installer={installer} mode="remove" />,
  );
  await vi.waitFor(() =>
    expect(lastFrame()).toContain('Select the coding agents'),
  );
  await tick();
  // Tick Cursor, then move onto Confirm.
  for (const key of [ENTER, DOWN, ENTER]) {
    stdin.write(key);
    await tick();
  }
  await vi.waitFor(() => expect(lastFrame()).toContain('Press enter'));

  expect(mcpCompleteCalls()).toEqual([
    [
      'mcp complete',
      { mcp_outcome: McpOutcome.Installed, mcp_installed_clients: ['Cursor'] },
    ],
  ]);
  expect(store.mcpComplete).toBe(false);

  await tick();
  stdin.write('\r');
  await vi.waitFor(() => expect(store.mcpComplete).toBe(true));
  expect(mcpCompleteCalls()).toHaveLength(1);
});

it('leaves an error status when one of the ticked agents fails to remove', async () => {
  const store = new WizardStore(Tool.McpRemove);
  store.session = buildSession({ installDir: '/app' });
  const detectInstalled = () =>
    Promise.resolve(
      ['Cursor', 'Codex'].map((name) => ({
        name,
        kind: 'local' as const,
        supportsPlugin: false,
        pluginBundlesMcp: false,
      })),
    );
  const remove = () =>
    Promise.resolve([
      { name: 'Cursor', status: McpClientStatus.Changed },
      {
        name: 'Codex',
        status: McpClientStatus.Failed,
        detail: 'EACCES: permission denied',
      },
    ]);
  const { stdin, lastFrame } = render(
    <McpScreen
      store={store}
      installer={{ ...installer, detectInstalled, remove }}
      mode="remove"
    />,
  );
  await vi.waitFor(() =>
    expect(lastFrame()).toContain('Select the coding agents'),
  );
  await tick();
  // Tick both, then move onto Confirm.
  for (const key of [ENTER, DOWN, ENTER, DOWN, ENTER]) {
    stdin.write(key);
    await tick();
  }
  await vi.waitFor(() => expect(lastFrame()).toContain('Press enter'));
  await tick();
  stdin.write(ENTER);
  await vi.waitFor(() => expect(store.mcpComplete).toBe(true));
  store.requestExit(0);

  expect(programStatusOf(store).get('')).toMatchObject({ state: 'error' });
});

it('removes only the coding agents the user ticks', async () => {
  const store = new WizardStore(Tool.McpRemove);
  store.session = buildSession({ installDir: '/app' });
  const detectInstalled = () =>
    Promise.resolve([
      {
        name: 'Cursor',
        kind: 'local' as const,
        supportsPlugin: false,
        pluginBundlesMcp: false,
      },
      {
        name: 'Codex',
        kind: 'local' as const,
        supportsPlugin: false,
        pluginBundlesMcp: false,
        pluginInstalled: true,
      },
    ]);
  const remove = vi.fn<McpInstaller['remove']>((names) =>
    Promise.resolve(
      names.map((name) => ({ name, status: McpClientStatus.Changed })),
    ),
  );
  const { stdin, lastFrame } = render(
    <McpScreen
      store={store}
      installer={{ ...installer, detectInstalled, remove }}
      mode="remove"
    />,
  );
  await vi.waitFor(() => expect(lastFrame()).toContain('Codex (plugin + MCP)'));
  await tick();
  // Skip Cursor, tick Codex, then move onto Confirm.
  for (const key of [DOWN, ENTER, DOWN, ENTER]) {
    stdin.write(key);
    await tick();
  }
  await vi.waitFor(() => expect(lastFrame()).toContain('Press enter'));
  expect(remove).toHaveBeenCalledWith(['Codex'], false);
});

it('removes nothing on esc from the remove picker', async () => {
  const store = new WizardStore(Tool.McpRemove);
  store.session = buildSession({ installDir: '/app' });
  const remove = vi.fn<McpInstaller['remove']>(() => Promise.resolve([]));
  const { stdin, lastFrame } = render(
    <McpScreen
      store={store}
      installer={{ ...installer, remove }}
      mode="remove"
    />,
  );
  await vi.waitFor(() =>
    expect(lastFrame()).toContain('Select the coding agents'),
  );
  await tick();
  stdin.write(ESC);
  await vi.waitFor(() => expect(store.mcpComplete).toBe(true));
  expect(store.mcpOutcome).toBe(McpOutcome.Skipped);
  expect(remove).not.toHaveBeenCalled();
});

it('installs in every coding agent and reports once, as its results show, before Enter', async () => {
  const store = new WizardStore(Tool.McpAdd);
  store.session = buildSession({ installDir: '/app' });
  const { lastFrame } = render(
    <McpScreen store={store} installer={installer} />,
  );
  await vi.waitFor(() => expect(lastFrame()).toContain('Press enter'));
  expect(lastFrame()).toContain('The PostHog MCP is ready in 1 coding agent');
  expect(lastFrame()).toContain('Installed');

  expect(mcpCompleteCalls()).toEqual([
    [
      'mcp complete',
      expect.objectContaining({
        mcp_outcome: McpOutcome.Installed,
        mcp_installed_clients: ['Cursor'],
        mcp_newly_installed_clients: ['Cursor'],
        mcp_already_installed_clients: [],
        mcp_failed_clients: [],
      }),
    ],
  ]);
  expect(store.mcpComplete).toBe(false);
});

it('retries a failed coding agent from the results menu', async () => {
  const store = new WizardStore(Tool.McpAdd);
  store.session = buildSession({ installDir: '/app' });
  const install = vi
    .fn<McpInstaller['install']>()
    .mockResolvedValueOnce([
      {
        name: 'Cursor',
        status: McpClientStatus.Failed,
        detail: 'EACCES: permission denied',
      },
    ])
    .mockResolvedValueOnce([
      { name: 'Cursor', status: McpClientStatus.Changed },
    ]);
  const { stdin, lastFrame } = render(
    <McpScreen store={store} installer={{ ...installer, install }} />,
  );
  await vi.waitFor(() => expect(lastFrame()).toContain('Retry Cursor'));
  expect(lastFrame()).toContain('EACCES: permission denied');
  expect(mcpCompleteCalls()).toEqual([
    [
      'mcp complete',
      expect.objectContaining({
        mcp_outcome: McpOutcome.Failed,
        mcp_installed_clients: [],
        mcp_failed_clients: ['Cursor'],
      }),
    ],
  ]);
  await tick();
  for (const key of [DOWN, ENTER]) {
    stdin.write(key);
    await tick();
  }
  await vi.waitFor(() => expect(lastFrame()).toContain('Press enter'));
  expect(lastFrame()).toContain('ready in 1 coding agent');

  await tick();
  stdin.write(ENTER);
  await vi.waitFor(() => expect(store.mcpComplete).toBe(true));
  expect(store.mcpInstalledClients).toEqual(['Cursor']);
  expect(install).toHaveBeenCalledTimes(2);
  // The retry has its own event; `mcp complete` keeps the first attempt.
  expect(wizardCapture).toHaveBeenCalledWith('mcp install retried', {
    client: 'Cursor',
    success: true,
  });
  expect(mcpCompleteCalls()).toHaveLength(1);
});

it('opens an AI assistant after the coding agents and completes with both', async () => {
  const store = new WizardStore(Tool.McpAdd);
  store.session = buildSession({ installDir: '/app' });
  const detectClients = () =>
    Promise.resolve([
      {
        name: 'Cursor',
        kind: 'local' as const,
        supportsPlugin: false,
        pluginBundlesMcp: false,
      },
      {
        name: 'Claude Desktop/Web',
        kind: 'account' as const,
        supportsPlugin: false,
        pluginBundlesMcp: false,
        finish: {
          url: 'https://claude.ai/directory/connectors/posthog',
          instruction: 'Sign in and click "Connect" to finish.',
        },
      },
    ]);
  const install = vi.fn<McpInstaller['install']>((names) =>
    Promise.resolve(
      names.map((name) => ({ name, status: McpClientStatus.Changed })),
    ),
  );
  const { stdin, lastFrame } = render(
    <McpScreen
      store={store}
      installer={{ ...installer, detectClients, install }}
      exitLabel="Exit"
    />,
  );
  await vi.waitFor(() => expect(lastFrame()).toContain('Press enter'));
  expect(lastFrame()).toContain('Step 1 of 2');
  expect(install).toHaveBeenCalledWith(
    ['Cursor'],
    expect.anything(),
    undefined,
  );

  await tick();
  stdin.write(ENTER);
  await vi.waitFor(() => expect(lastFrame()).toContain('Step 2 of 2'));
  // Exit sits apart from the assistants, after a blank row.
  expect(lastFrame()).toMatch(/\(opens in your browser\)\n\s*\n\s+Exit/);
  await tick();
  stdin.write(ENTER);
  await vi.waitFor(() =>
    expect(lastFrame()).toContain('Opened in your browser'),
  );
  expect(install).toHaveBeenLastCalledWith(['Claude Desktop/Web']);
  expect(wizardCapture).toHaveBeenCalledWith('mcp assistant opened', {
    client: 'Claude Desktop/Web',
    opened: true,
  });

  await tick();
  stdin.write(ENTER);
  await vi.waitFor(() => expect(store.mcpComplete).toBe(true));
  expect(store.mcpInstalledClients).toEqual(['Cursor', 'Claude Desktop/Web']);
  expect(mcpCompleteCalls()).toHaveLength(1);
});

it('shows the login command for a coding agent that was already installed', async () => {
  const store = new WizardStore(Tool.McpAdd);
  store.session = buildSession({ installDir: '/app' });
  const detectClients = () =>
    Promise.resolve([
      {
        name: 'Codex',
        kind: 'local' as const,
        supportsPlugin: false,
        pluginBundlesMcp: false,
        loginCommand: 'codex mcp login posthog',
      },
    ]);
  const install = () =>
    Promise.resolve([{ name: 'Codex', status: McpClientStatus.Unchanged }]);
  const { lastFrame } = render(
    <McpScreen
      store={store}
      installer={{ ...installer, detectClients, install }}
    />,
  );
  await vi.waitFor(() => expect(lastFrame()).toContain('Press enter'));
  expect(lastFrame()).toContain('Already installed');
  expect(lastFrame()).toContain('codex mcp login posthog');
  expect(mcpCompleteCalls()).toEqual([
    [
      'mcp complete',
      expect.objectContaining({
        mcp_installed_clients: ['Codex'],
        mcp_newly_installed_clients: [],
        mcp_already_installed_clients: ['Codex'],
      }),
    ],
  ]);
});

it('keeps an enabled plugin that serves PostHog instead of adding a duplicate direct entry', async () => {
  const store = new WizardStore(Tool.McpAdd);
  store.session = buildSession({ installDir: '/app' });
  const detectClients = () =>
    Promise.resolve([
      {
        name: 'Claude Code',
        kind: 'local' as const,
        supportsPlugin: false,
        pluginBundlesMcp: true,
        pluginInstalled: true,
        loginCommand: 'claude mcp login posthog',
        pluginLoginCommand: 'claude mcp login plugin:posthog:posthog',
      },
      {
        name: 'Cursor',
        kind: 'local' as const,
        supportsPlugin: false,
        pluginBundlesMcp: false,
      },
    ]);
  const install = vi.fn<McpInstaller['install']>((names) =>
    Promise.resolve(
      names.map((name) => ({ name, status: McpClientStatus.Changed })),
    ),
  );
  const { lastFrame } = render(
    <McpScreen
      store={store}
      installer={{ ...installer, detectClients, install }}
    />,
  );
  await vi.waitFor(() => expect(lastFrame()).toContain('Press enter'));
  expect(install.mock.calls.map(([names]) => names)).toEqual([['Cursor']]);
  expect(lastFrame()).toContain('claude mcp login plugin:posthog:posthog');
  expect(lastFrame()).not.toContain('claude mcp login posthog');
  expect(mcpCompleteCalls()).toEqual([
    [
      'mcp complete',
      expect.objectContaining({
        mcp_installed_clients: ['Cursor', 'Claude Code'],
        mcp_already_installed_clients: ['Claude Code'],
      }),
    ],
  ]);
});

it('writes a direct entry when the existing plugin is disabled', async () => {
  const store = new WizardStore(Tool.McpAdd);
  store.session = buildSession({ installDir: '/app' });
  const detectClients = () =>
    Promise.resolve([
      {
        name: 'Claude Code',
        kind: 'local' as const,
        supportsPlugin: false,
        pluginBundlesMcp: true,
        pluginInstalled: false,
        loginCommand: 'claude mcp login posthog',
        pluginLoginCommand: 'claude mcp login plugin:posthog:posthog',
      },
    ]);
  const install = vi.fn<McpInstaller['install']>((names) =>
    Promise.resolve(
      names.map((name) => ({ name, status: McpClientStatus.Changed })),
    ),
  );
  const { lastFrame } = render(
    <McpScreen
      store={store}
      installer={{ ...installer, detectClients, install }}
    />,
  );
  await vi.waitFor(() => expect(lastFrame()).toContain('Press enter'));
  expect(install.mock.calls.map(([names]) => names)).toEqual([['Claude Code']]);
  expect(lastFrame()).toContain('claude mcp login posthog');
  expect(lastFrame()).not.toContain('plugin:posthog:posthog');
});

it('reports no coding agents when only AI assistants were found', async () => {
  const store = new WizardStore(Tool.McpAdd);
  store.session = buildSession({ installDir: '/app' });
  const detectClients = () =>
    Promise.resolve([
      {
        name: 'Claude Desktop/Web',
        kind: 'account' as const,
        supportsPlugin: false,
        pluginBundlesMcp: false,
        finish: {
          url: 'https://claude.ai/directory/connectors/posthog',
          instruction: 'Sign in and click "Connect" to finish.',
        },
      },
    ]);
  const install = vi.fn<McpInstaller['install']>((names) =>
    Promise.resolve(
      names.map((name) => ({ name, status: McpClientStatus.Changed })),
    ),
  );
  const { stdin, lastFrame } = render(
    <McpScreen
      store={store}
      installer={{ ...installer, detectClients, install }}
      exitLabel="Exit"
    />,
  );
  await vi.waitFor(() => expect(lastFrame()).toContain('AI assistants'));
  await tick();
  stdin.write(ENTER);
  await vi.waitFor(() =>
    expect(lastFrame()).toContain('Opened in your browser'),
  );
  await tick();
  stdin.write(ENTER);
  await vi.waitFor(() => expect(store.mcpComplete).toBe(true));

  expect(mcpCompleteCalls()).toEqual([
    [
      'mcp complete',
      { mcp_outcome: McpOutcome.NoClients, mcp_installed_clients: [] },
    ],
  ]);
  expect(wizardCapture).toHaveBeenCalledWith('mcp assistant opened', {
    client: 'Claude Desktop/Web',
    opened: true,
  });
  // The session still records the assistant for the rest of the run.
  expect(store.mcpInstalledClients).toEqual(['Claude Desktop/Web']);
});

it('reports a failed detection once, as its error shows, before Enter', async () => {
  const store = new WizardStore(Tool.McpAdd);
  store.session = buildSession({ installDir: '/app' });
  const failing: McpInstaller = {
    ...installer,
    detectClients: () => Promise.reject(new Error('editor probe crashed')),
  };
  const { lastFrame } = render(<McpScreen store={store} installer={failing} />);
  await vi.waitFor(() => expect(lastFrame()).toContain('Press enter'));

  expect(mcpCompleteCalls()).toEqual([
    [
      'mcp complete',
      { mcp_outcome: McpOutcome.Failed, mcp_installed_clients: [] },
    ],
  ]);
  expect(store.mcpComplete).toBe(false);
});

it('asks before installing when confirmInstall is set, and writes nothing until the user agrees', async () => {
  const store = new WizardStore(Tool.McpAdd);
  store.session = buildSession({ installDir: '/app' });
  const install = vi.fn<McpInstaller['install']>((names) =>
    Promise.resolve(
      names.map((name) => ({ name, status: McpClientStatus.Changed })),
    ),
  );
  const { stdin, lastFrame } = render(
    <McpScreen
      store={store}
      installer={{ ...installer, install }}
      confirmInstall
    />,
  );
  await vi.waitFor(() =>
    expect(lastFrame()).toContain('Add the PostHog MCP to your coding agents?'),
  );
  expect(lastFrame()).toContain('Found 1 coding agent: Cursor.');
  await tick();
  expect(install).not.toHaveBeenCalled();
  expect(mcpCompleteCalls()).toEqual([]);

  // "Add the PostHog MCP" is the first option.
  stdin.write(ENTER);
  await vi.waitFor(() => expect(lastFrame()).toContain('Press enter'));
  expect(install).toHaveBeenCalledWith(
    ['Cursor'],
    expect.anything(),
    undefined,
  );
  expect(lastFrame()).toContain('The PostHog MCP is ready in 1 coding agent');
});

it('installs nothing when the user skips the confirmation', async () => {
  const store = new WizardStore(Tool.McpAdd);
  store.session = buildSession({ installDir: '/app' });
  const install = vi.fn<McpInstaller['install']>(() => Promise.resolve([]));
  const { stdin, lastFrame } = render(
    <McpScreen
      store={store}
      installer={{ ...installer, install }}
      confirmInstall
    />,
  );
  await vi.waitFor(() => expect(lastFrame()).toContain('Skip'));
  await tick();
  for (const key of [DOWN, ENTER]) {
    stdin.write(key);
    await tick();
  }
  await vi.waitFor(() => expect(store.mcpComplete).toBe(true));
  expect(store.mcpOutcome).toBe(McpOutcome.Skipped);
  expect(install).not.toHaveBeenCalled();
  expect(mcpCompleteCalls()).toEqual([
    [
      'mcp complete',
      expect.objectContaining({
        mcp_outcome: McpOutcome.Skipped,
        mcp_installed_clients: [],
      }),
    ],
  ]);
});

it('installs nothing on esc from the confirmation', async () => {
  const store = new WizardStore(Tool.McpAdd);
  store.session = buildSession({ installDir: '/app' });
  const install = vi.fn<McpInstaller['install']>(() => Promise.resolve([]));
  const { stdin, lastFrame } = render(
    <McpScreen
      store={store}
      installer={{ ...installer, install }}
      confirmInstall
    />,
  );
  await vi.waitFor(() =>
    expect(lastFrame()).toContain('Add the PostHog MCP to your coding agents?'),
  );
  await tick();
  stdin.write(ESC);
  await vi.waitFor(() => expect(store.mcpComplete).toBe(true));
  expect(store.mcpOutcome).toBe(McpOutcome.Skipped);
  expect(install).not.toHaveBeenCalled();
});

it('still offers the AI assistants after the coding-agent install is skipped', async () => {
  const store = new WizardStore(Tool.McpAdd);
  store.session = buildSession({ installDir: '/app' });
  const detectClients = () =>
    Promise.resolve([
      {
        name: 'Cursor',
        kind: 'local' as const,
        supportsPlugin: false,
        pluginBundlesMcp: false,
      },
      {
        name: 'Example Web App',
        kind: 'account' as const,
        supportsPlugin: false,
        pluginBundlesMcp: false,
        finish: {
          url: 'https://example.com/connectors/posthog',
          instruction: 'Sign in and click "Connect" to finish.',
        },
      },
    ]);
  const install = vi.fn<McpInstaller['install']>(() => Promise.resolve([]));
  const { stdin, lastFrame } = render(
    <McpScreen
      store={store}
      installer={{ ...installer, detectClients, install }}
      confirmInstall
    />,
  );
  await vi.waitFor(() => expect(lastFrame()).toContain('Skip'));
  await tick();
  for (const key of [DOWN, ENTER]) {
    stdin.write(key);
    await tick();
  }
  await vi.waitFor(() => expect(lastFrame()).toContain('Step 2 of 2'));
  expect(install).not.toHaveBeenCalled();

  await tick();
  stdin.write(ESC);
  await vi.waitFor(() => expect(store.mcpComplete).toBe(true));
  expect(store.mcpOutcome).toBe(McpOutcome.Skipped);
  expect(store.mcpInstalledClients).toEqual([]);
  expect(install).not.toHaveBeenCalled();
});
