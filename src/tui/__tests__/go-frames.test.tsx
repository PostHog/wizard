// What Ink draws for each state of a screen the Go TUI also draws, colours included, with the frame Go gets for it. `tui-go` tests its drawing against these files.
import { vi, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { render, cleanup } from 'ink-testing-library';

vi.hoisted(() => {
  process.env.FORCE_COLOR = '3';
});
vi.mock('ink', () => vi.importActual<typeof import('ink')>('ink-actual'));
vi.mock('@utils/analytics', () => ({
  analytics: {
    capture: vi.fn(),
    wizardCapture: vi.fn(),
    captureException: vi.fn(),
    setTag: vi.fn(),
  },
  sessionProperties: vi.fn(() => ({})),
}));

import { buildSession } from '@programs';
import { Tool } from '@tools';
import { McpClientStatus } from '@shared/mcp-clients/results';
import { ScreenContainer } from '@tui/primitives/ScreenContainer';
import { SourceScreen } from '@tui/components/SourceScreen';
import { frameOf } from '@tui/go/frame';
import { createMcpSource } from '@tui/screens/mcp-view';
import type { McpClientInfo, McpInstaller } from '@tui/services/mcp-installer';
import { WizardStore } from '@tui/store';

const KEYS = { enter: '\r', down: '\u001B[B', up: '\u001B[A', esc: '\u001B' };
type Key = keyof typeof KEYS;

const pending = () => new Promise<never>(() => undefined);
const local = (
  name: string,
  more: Partial<McpClientInfo> = {},
): McpClientInfo => ({
  name,
  kind: 'local',
  supportsPlugin: false,
  pluginBundlesMcp: false,
  ...more,
});
const account = (name: string, url: string): McpClientInfo => ({
  ...local(name),
  kind: 'account',
  finish: { url, instruction: 'Sign in and click "Connect" to finish.' },
});

const CLAUDE = local('Claude Code', {
  pluginBundlesMcp: true,
  pluginInstalled: true,
  pluginLoginCommand: 'claude mcp login plugin:posthog:posthog',
});
const CURSOR = local('Cursor');
const CODEX = local('Codex', {
  supportsPlugin: true,
  loginCommand: 'codex mcp login posthog',
});
const VS_CODE = local('Visual Studio Code');
const CLAUDE_WEB = account(
  'Claude Desktop/Web',
  'https://claude.ai/directory/connectors/posthog',
);
const CHATGPT = account('ChatGPT', 'https://chatgpt.com/apps/posthog');

const LONG_FAILURE =
  "EACCES: permission denied, open '/app/.cursor/mcp.json'. The file belongs to another user, so change its owner and try again.";
const PROMPTS = [
  'Which pages do people visit right before they sign up, and which ones do they leave from?',
  'What were my top events last week?',
  'Are there any new errors since my last deploy that affect people on the checkout page?',
];

const changed = (names: string[]) =>
  Promise.resolve(
    names.map((name) => ({ name, status: McpClientStatus.Changed })),
  );
const failing =
  (...broken: string[]) =>
  (names: string[]) =>
    Promise.resolve(
      names.map((name) =>
        broken.includes(name)
          ? { name, status: McpClientStatus.Failed, detail: LONG_FAILURE }
          : { name, status: McpClientStatus.Changed },
      ),
    );
/** Installs that finish, except the clients named here, which never do. */
const stuckOn =
  (...stuck: string[]) =>
  (names: string[]) =>
    names.some((name) => stuck.includes(name)) ? pending() : changed(names);

type State = {
  mode?: 'install' | 'remove';
  clients?: McpClientInfo[];
  installer?: Partial<McpInstaller>;
  prompts?: string[];
  /** Keys that move the flow on before the frame. */
  before?: Key[];
  /** Keys that change only what the renderer keeps, such as the focused option. */
  keys?: Key[];
  hud?: boolean;
};

const STATES: Record<string, State> = {
  'add-detecting': { installer: { detectClients: pending } },
  'add-none': { clients: [] },
  'add-detect-failed': {
    installer: {
      detectClients: () => Promise.reject(new Error('editor probe crashed')),
    },
  },
  'add-working': {
    clients: [CURSOR, CODEX, VS_CODE],
    installer: { install: stuckOn('Codex') },
    hud: true,
  },
  'add-done': { clients: [CLAUDE, CURSOR, CODEX], prompts: PROMPTS },
  'add-done-then-assistants': { clients: [CURSOR, CHATGPT] },
  'add-some-failed': {
    clients: [CURSOR, CODEX, VS_CODE],
    installer: { install: failing('Cursor', 'Codex') },
    prompts: PROMPTS,
    keys: ['down', 'down'],
  },
  'add-all-failed': {
    clients: [CURSOR],
    installer: { install: failing('Cursor') },
    keys: ['up'],
  },
  'add-retrying': {
    clients: [CURSOR],
    installer: {
      install: vi
        .fn<McpInstaller['install']>()
        .mockImplementation(pending)
        .mockImplementationOnce(failing('Cursor'))
        .mockImplementationOnce(pending)
        .mockImplementationOnce(failing('Cursor'))
        .mockImplementationOnce(pending)
        .mockImplementationOnce(failing('Cursor')),
    },
    before: ['down', 'enter'],
  },
  'add-assistants': {
    clients: [CURSOR, CLAUDE_WEB, CHATGPT],
    before: ['enter'],
    keys: ['down'],
  },
  'add-assistants-opened': {
    clients: [CLAUDE_WEB, CHATGPT],
    installer: { install: failing('ChatGPT') },
    before: ['enter', 'enter'],
  },
  'remove-detecting': {
    mode: 'remove',
    installer: { detectInstalled: pending },
  },
  'remove-none': { mode: 'remove', clients: [] },
  'remove-pick': { mode: 'remove', clients: [CLAUDE, CURSOR, VS_CODE] },
  'remove-picked': {
    mode: 'remove',
    clients: [CLAUDE, CURSOR, VS_CODE],
    keys: ['enter', 'down', 'enter', 'down', 'enter', 'enter', 'down'],
  },
  'remove-working': {
    mode: 'remove',
    clients: [CURSOR],
    installer: { remove: pending },
    before: ['enter', 'down', 'enter'],
  },
  'remove-done': {
    mode: 'remove',
    clients: [CLAUDE, CURSOR, VS_CODE],
    installer: {
      remove: () =>
        Promise.resolve([
          { name: 'Claude Code', status: McpClientStatus.Changed },
          { name: 'Cursor', status: McpClientStatus.Unchanged },
          {
            name: 'Visual Studio Code',
            status: McpClientStatus.Failed,
            detail: LONG_FAILURE,
          },
        ]),
    },
    before: ['enter', 'down', 'enter', 'down', 'enter', 'down', 'enter'],
  },
  'remove-failed': {
    mode: 'remove',
    clients: [CURSOR],
    installer: { remove: () => Promise.reject(new Error('disk is full')) },
    before: ['enter', 'down', 'enter'],
  },
  'remove-nothing': {
    mode: 'remove',
    clients: [CURSOR],
    installer: { remove: () => Promise.resolve([]) },
    before: ['enter', 'down', 'enter'],
  },
};

const SIZES = [
  { columns: 80, rows: 28 },
  { columns: 135, rows: 40 },
  { columns: 60, rows: 15 },
];

beforeAll(() => void vi.useFakeTimers());
afterAll(() => void vi.useRealTimers());
afterEach(cleanup);

const settle = () => vi.advanceTimersByTimeAsync(200);

it.each(
  Object.entries(STATES).flatMap(([name, state]) =>
    // One too-small terminal is enough: the notice hides every screen alike.
    SIZES.filter((s) => s.columns >= 80 || name === 'add-working').map(
      (size) => ({ name, state, size }),
    ),
  ),
)('$name at $size.columns x $size.rows', async ({ name, state, size }) => {
  const remove = state.mode === 'remove';
  const store = new WizardStore(remove ? Tool.McpRemove : Tool.McpAdd);
  store.version = '0.0.0-test';
  store.session = buildSession({ installDir: '/app' });
  if (store.tokenHudVisible !== !!state.hud) store.toggleTokenHud();
  const detect = () => Promise.resolve(state.clients ?? []);
  const installer: McpInstaller = {
    detectClients: detect,
    detectInstalled: detect,
    install: changed,
    remove: changed,
    installPlugins: changed,
    ...state.installer,
  };
  const source = createMcpSource(store, installer, {
    mode: state.mode,
    samplePrompts: state.prompts,
    exitLabel: remove ? undefined : 'Exit',
  });
  const app = render(<></>);
  for (const [key, value] of Object.entries({ ...size, isTTY: true })) {
    Object.defineProperty(app.stdout, key, { value, configurable: true });
  }
  app.rerender(
    <ScreenContainer
      store={store}
      screens={{
        [store.currentScreen]: <SourceScreen source={source} />,
      }}
    />,
  );
  await settle();
  await settle();
  for (const key of [...(state.before ?? []), ...(state.keys ?? [])]) {
    app.stdin.write(KEYS[key]);
    await settle();
  }
  // Ink draws the hints a step takes away a few frames late.
  await vi.advanceTimersByTimeAsync(400);
  const file = `../../../tui-go/testdata/frames/${name}-${size.columns}x${size.rows}`;
  await expect(app.lastFrame()).toMatchFileSnapshot(`${file}.ansi`);
  const input = {
    size,
    keys: state.keys ?? [],
    frame: frameOf(store, source.view()),
  };
  await expect(`${JSON.stringify(input, null, 2)}\n`).toMatchFileSnapshot(
    `${file}.json`,
  );
});
