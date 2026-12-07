import * as path from 'node:path';
import type { LLMProvider } from '@posthog/warlock';
import { createWizardPiTools } from '@agent/runner/harness/pi/tools';
import {
  HogInstallMethod,
  hogMachine,
  type HogInstallPlan,
  type InstalledHog,
} from '@shared/hog-install';
import { createWizardToolsServer } from '../mcp';
import { WIZARD_TOOL_NAMES } from '../tools';
import { INSTALL_HOG_TOOL_NAME, installHog } from '../install-hog';

// The MCP server's tool list and handlers, without the SDK's transport around it.
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  tool: (name: string, _d: string, _s: unknown, handler: unknown) => ({
    name,
    handler,
  }),
  createSdkMcpServer: (options: unknown) => options,
}));
vi.mock('../tools', async (original) => ({
  ...(await original<typeof import('../tools')>()),
  fetchSkillMenu: vi.fn().mockResolvedValue(null),
}));

const PROJECT = '/projects/example-app';
const BIN = '/home/example/.local/bin';

const SCRIPT_PLAN: HogInstallPlan = {
  method: HogInstallMethod.InstallScript,
  command: 'curl -fsSL https://posthog.com/install.sh | sh',
  executable: '/bin/sh',
  args: [],
  env: {},
};

const HOG: InstalledHog = {
  path: path.join(BIN, 'hog'),
  binFolder: BIN,
  command: { executable: path.join(BIN, 'hog'), prefixArgs: [], env: {} },
};

const check = vi.spyOn(hogMachine, 'check');
const install = vi.spyOn(hogMachine, 'install');
vi.spyOn(hogMachine, 'version').mockResolvedValue('hog 1.2.0');

describe('installHog', () => {
  const originalPath = process.env.PATH;

  beforeEach(() => {
    check.mockReturnValue({ hog: null, plan: SCRIPT_PLAN });
    install.mockResolvedValue({ ok: true, output: '', hog: HOG });
  });

  afterEach(() => {
    process.env.PATH = originalPath;
    vi.clearAllMocks();
  });

  it('reports an installed hog without installing, and puts its folder at the end of the PATH', async () => {
    process.env.PATH = '/usr/bin';
    check.mockReturnValue({ hog: HOG, plan: null });

    const result = await installHog(PROJECT);

    expect(result).toEqual({
      status: 'already_installed',
      path: HOG.path,
      version: 'hog 1.2.0',
    });
    expect(install).not.toHaveBeenCalled();
    expect(process.env.PATH).toBe(`/usr/bin${path.delimiter}${BIN}`);
  });

  it('installs hog with the plan and reports what it left', async () => {
    const result = await installHog(PROJECT);

    expect(install).toHaveBeenCalledWith(SCRIPT_PLAN, PROJECT);
    expect(result).toEqual({
      status: 'installed',
      method: HogInstallMethod.InstallScript,
      path: HOG.path,
      version: 'hog 1.2.0',
    });
  });

  it.each([
    [
      'nothing here can install it',
      () => check.mockReturnValue({ hog: null, plan: null }),
      'Found no way to install hog',
    ],
    [
      'the install command fails',
      () =>
        install.mockResolvedValue({
          ok: false,
          output: 'curl: (6) could not resolve',
          hog: null,
        }),
      `\`${SCRIPT_PLAN.command}\` failed: curl: (6) could not resolve`,
    ],
    [
      'the install leaves no hog to find',
      () => install.mockResolvedValue({ ok: true, output: '', hog: null }),
      "finished, but hog isn't where this run looks for it",
    ],
  ])('fails with the reason when %s', async (_label, arrange, reason) => {
    arrange();

    const result = await installHog(PROJECT);

    expect(result).toEqual({
      status: 'failed',
      reason: expect.stringContaining(reason),
    });
  });
});

describe('install_hog on the harnesses', () => {
  beforeEach(() => {
    check.mockReturnValue({ hog: HOG, plan: null });
  });

  const runPi = async (allowedTools: readonly string[]) => {
    const tool = createWizardPiTools({
      workingDirectory: PROJECT,
      skillsBaseUrl: 'http://localhost:0',
      allowedTools,
    }).find((t) => t.name === INSTALL_HOG_TOOL_NAME);
    if (!tool) return null;
    const output = (await (
      tool.execute as (id: string, args: unknown) => Promise<unknown>
    )('call-1', {})) as { content: [{ text: string }] };
    return JSON.parse(output.content[0].text) as unknown;
  };

  const runMcp = async (allowedTools: readonly string[]) => {
    const server = (await createWizardToolsServer({
      workingDirectory: PROJECT,
      detectPackageManager: vi.fn(),
      skillsBaseUrl: 'http://localhost:0',
      triageProvider: {} as LLMProvider,
      allowedTools,
    })) as unknown as {
      tools: {
        name: string;
        handler: () => Promise<{ content: [{ text: string }] }>;
      }[];
    };
    const tool = server.tools.find((t) => t.name === INSTALL_HOG_TOOL_NAME);
    if (!tool) return null;
    const output = await tool.handler();
    return JSON.parse(output.content[0].text) as unknown;
  };

  it.each([
    ['Pi', runPi],
    ['MCP', runMcp],
  ])(
    'the %s tool registers only when the allow list names it, by either name',
    async (_label, run) => {
      const unlisted = await run(['Read']);
      const short = await run([INSTALL_HOG_TOOL_NAME]);
      const qualified = await run([WIZARD_TOOL_NAMES.installHog]);

      expect(unlisted).toBeNull();
      expect(short).toMatchObject({ status: 'already_installed' });
      expect(qualified).toMatchObject({ status: 'already_installed' });
    },
  );
});
