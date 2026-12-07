const {
  mockCliAddInstallSteeringSnippet,
  mockCliAddWizardCapture,
  mockCliAddLog,
} = vi.hoisted(() => ({
  mockCliAddInstallSteeringSnippet: vi.fn(),
  mockCliAddWizardCapture: vi.fn(),
  mockCliAddLog: {
    intro: vi.fn(),
    outro: vi.fn(),
    log: {
      error: vi.fn(),
      info: vi.fn(),
      success: vi.fn(),
      warn: vi.fn(),
      step: vi.fn(),
    },
  },
}));

vi.mock(import('@shared/install-cli-steering'), () => ({
  CLI_STEERING_TARGETS: [
    {
      id: 'codex',
      name: 'Codex',
      instructionsPath: () => '/home/user/.codex/AGENTS.md',
      isDetected: () => true,
    },
  ],
  STEERING_MARKERS: { start: '', end: '' },
  STEERING_SECTION: '',
  detectTargets: vi.fn(),
  findTarget: vi.fn(() => ({
    id: 'codex',
    name: 'Codex',
    instructionsPath: () => '/home/user/.codex/AGENTS.md',
    isDetected: () => true,
  })),
  installSteeringSnippet: mockCliAddInstallSteeringSnippet,
}));
vi.mock('@utils/analytics', () => ({
  analytics: {
    wizardCapture: mockCliAddWizardCapture,
    flush: vi.fn().mockResolvedValue(undefined),
  } as never,
}));

import {
  HogInstallMethod,
  hogMachine,
  type HogInstallPlan,
} from '@shared/hog-install';
import { runCliAdd } from '..';

const SCRIPT = 'curl -fsSL https://posthog.com/install.sh | sh';

const PLAN: HogInstallPlan = {
  method: HogInstallMethod.InstallScript,
  command: SCRIPT,
  executable: '/bin/sh',
  args: ['-c', SCRIPT],
  env: {},
};

const check = vi.spyOn(hogMachine, 'check');
const install = vi.spyOn(hogMachine, 'install');

describe('cli add', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    check.mockReturnValue({ hog: null, plan: PLAN });
    install.mockResolvedValue({ ok: true, output: '', hog: null });
    mockCliAddInstallSteeringSnippet.mockReturnValue({
      success: true,
      filePath: '/home/user/.codex/AGENTS.md',
    });
  });

  const run = () => runCliAdd({ agent: 'codex' }, { log: mockCliAddLog });

  it('installs hog on the machine, showing the command first, before writing the instructions', async () => {
    const code = await run();

    expect(check).toHaveBeenCalledWith(expect.any(String), {
      machineOnly: true,
    });
    expect(mockCliAddLog.log.info).toHaveBeenCalledWith(
      `Installing hog: ${SCRIPT}`,
    );
    expect(mockCliAddLog.log.info.mock.invocationCallOrder.at(-1)).toBeLessThan(
      install.mock.invocationCallOrder[0],
    );
    expect(install.mock.invocationCallOrder[0]).toBeLessThan(
      mockCliAddInstallSteeringSnippet.mock.invocationCallOrder[0],
    );
    expect(mockCliAddInstallSteeringSnippet).toHaveBeenCalledWith(
      '/home/user/.codex/AGENTS.md',
    );
    expect(code).toBe(0);
  });

  it('installs nothing when hog is there already', async () => {
    check.mockReturnValue({
      hog: { path: '/usr/local/bin/hog', binFolder: null, command: null },
      plan: null,
    });

    const code = await run();

    expect(install).not.toHaveBeenCalled();
    expect(mockCliAddInstallSteeringSnippet).toHaveBeenCalledOnce();
    expect(code).toBe(0);
  });

  it('writes no instructions when the install fails, and names the command to run by hand', async () => {
    install.mockResolvedValue({
      ok: false,
      output: 'curl: (6) Could not resolve host',
      hog: null,
    });

    const code = await run();

    expect(mockCliAddInstallSteeringSnippet).not.toHaveBeenCalled();
    expect(mockCliAddLog.log.error).toHaveBeenCalledWith(
      `Could not install hog. To install it yourself, run: ${SCRIPT}\ncurl: (6) Could not resolve host`,
    );
    expect(code).toBe(1);
  });
});
