import * as path from 'node:path';
import type { LLMProvider } from '@posthog/warlock';
import { createWizardPiTools } from '@agent/runner/harness/pi/tools';
import {
  HogInstallMethod,
  HogOfferAnswer,
  type HogInstallPlan,
  type InstalledHog,
} from '@shared/hog-project/hog-install';
import { createWizardToolsServer } from '../mcp';
import { WIZARD_TOOL_NAMES } from '../tools';
import {
  INSTALL_HOG_TOOL_NAME,
  installHog,
  type HogInstallBoundary,
} from '../install-hog';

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
// The harness tools run on the real machine, so it has no hog and no way to install one.
vi.mock('@shared/hog-project/hog-install', async (original) => ({
  ...(await original<typeof import('@shared/hog-project/hog-install')>()),
  locateHog: () => null,
  planHogInstall: () => null,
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

function fakeMachine(
  overrides: Partial<HogInstallBoundary> = {},
): HogInstallBoundary {
  return {
    locate: vi.fn(() => null),
    plan: vi.fn(() => SCRIPT_PLAN),
    install: vi.fn(() => Promise.resolve({ ok: true, output: '' })),
    version: vi.fn(() => Promise.resolve('hog 1.2.0')),
    ...overrides,
  };
}

describe('installHog', () => {
  const originalPath = process.env.PATH;

  afterEach(() => {
    process.env.PATH = originalPath;
  });

  it('returns declined without installing when the person turned the offer down', async () => {
    const machine = fakeMachine();

    const result = await installHog(PROJECT, HogOfferAnswer.Declined, machine);

    expect(result).toEqual({ status: 'declined' });
    expect(machine.install).not.toHaveBeenCalled();
  });

  it('reports an installed hog without installing, even after a declined offer', async () => {
    process.env.PATH = '/usr/bin';
    const machine = fakeMachine({ locate: vi.fn(() => HOG) });

    const result = await installHog(PROJECT, HogOfferAnswer.Declined, machine);

    expect(result).toEqual({
      status: 'already_installed',
      path: HOG.path,
      version: 'hog 1.2.0',
    });
    expect(machine.install).not.toHaveBeenCalled();
    expect(process.env.PATH).toBe(`/usr/bin${path.delimiter}${BIN}`);
  });

  it('installs hog and puts its folder at the end of the PATH', async () => {
    process.env.PATH = '/usr/bin';
    const locate = vi
      .fn<HogInstallBoundary['locate']>()
      .mockReturnValueOnce(null)
      .mockReturnValueOnce(HOG);
    const machine = fakeMachine({ locate });

    const result = await installHog(PROJECT, undefined, machine);

    expect(machine.install).toHaveBeenCalledWith(SCRIPT_PLAN, PROJECT);
    expect(result).toEqual({
      status: 'installed',
      method: HogInstallMethod.InstallScript,
      path: HOG.path,
      version: 'hog 1.2.0',
    });
    expect(process.env.PATH).toBe(`/usr/bin${path.delimiter}${BIN}`);
  });

  it.each([
    [
      'nothing here can install it',
      { plan: vi.fn(() => null) },
      'Found no way to install hog',
    ],
    [
      'the install command fails',
      {
        install: vi.fn(() =>
          Promise.resolve({ ok: false, output: 'curl: (6) could not resolve' }),
        ),
      },
      `\`${SCRIPT_PLAN.command}\` failed: curl: (6) could not resolve`,
    ],
    [
      'the install leaves no hog to find',
      {},
      "finished, but hog isn't where this run looks for it",
    ],
  ])('fails with the reason when %s', async (_label, overrides, reason) => {
    const machine = fakeMachine(overrides);

    const result = await installHog(PROJECT, undefined, machine);

    expect(result).toEqual({
      status: 'failed',
      reason: expect.stringContaining(reason),
    });
  });
});

describe('install_hog on the harnesses', () => {
  const runPi = async (allowedTools: readonly string[]) => {
    const tool = createWizardPiTools({
      workingDirectory: PROJECT,
      skillsBaseUrl: 'http://localhost:0',
      allowedTools,
      hogInstallAnswer: () => HogOfferAnswer.Declined,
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
      hogInstallAnswer: () => HogOfferAnswer.Declined,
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
    'the %s tool registers only when allowed and keeps the saved answer',
    async (_label, run) => {
      const unlisted = await run(['Read']);
      const short = await run([INSTALL_HOG_TOOL_NAME]);
      const qualified = await run([WIZARD_TOOL_NAMES.installHog]);

      expect(unlisted).toBeNull();
      expect(short).toEqual({ status: 'declined' });
      expect(qualified).toEqual({ status: 'declined' });
    },
  );
});
