const {
  mockCliAddHogIsInstalled,
  mockCliAddPlanHogInstall,
  mockCliAddRunHogInstall,
  mockCliAddInstallSteeringSnippet,
  mockCliAddWizardCapture,
  mockCliAddLog,
} = vi.hoisted(() => ({
  mockCliAddHogIsInstalled: vi.fn(),
  mockCliAddPlanHogInstall: vi.fn(),
  mockCliAddRunHogInstall: vi.fn(),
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
vi.mock(import('@shared/hog-project/hog-install'), async (importOriginal) => ({
  ...(await importOriginal()),
  hogIsInstalled: mockCliAddHogIsInstalled,
  planHogInstall: mockCliAddPlanHogInstall,
  runHogInstall: mockCliAddRunHogInstall,
}));
vi.mock('@utils/analytics', () => ({
  analytics: {
    wizardCapture: mockCliAddWizardCapture,
    flush: vi.fn().mockResolvedValue(undefined),
  } as never,
}));

import { runCliAdd } from '..';

const SCRIPT = 'curl -fsSL https://posthog.com/install.sh | sh';

describe('cli add', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCliAddHogIsInstalled.mockReturnValue(false);
    mockCliAddPlanHogInstall.mockReturnValue({
      method: 'install-script',
      command: SCRIPT,
      executable: '/bin/sh',
      args: ['-c', SCRIPT],
      env: {},
    });
    mockCliAddRunHogInstall.mockResolvedValue({ ok: true, output: '' });
    mockCliAddInstallSteeringSnippet.mockReturnValue({
      success: true,
      filePath: '/home/user/.codex/AGENTS.md',
    });
  });

  const run = () => runCliAdd({ agent: 'codex' }, { log: mockCliAddLog });

  it('installs hog on the machine, showing the command first, before writing the instructions', async () => {
    const code = await run();

    expect(mockCliAddPlanHogInstall).toHaveBeenCalledWith(
      expect.any(String),
      process.platform,
      true,
    );
    expect(mockCliAddLog.log.info).toHaveBeenCalledWith(
      `Installing hog: ${SCRIPT}`,
    );
    expect(mockCliAddLog.log.info.mock.invocationCallOrder.at(-1)).toBeLessThan(
      mockCliAddRunHogInstall.mock.invocationCallOrder[0],
    );
    expect(mockCliAddRunHogInstall.mock.invocationCallOrder[0]).toBeLessThan(
      mockCliAddInstallSteeringSnippet.mock.invocationCallOrder[0],
    );
    expect(mockCliAddInstallSteeringSnippet).toHaveBeenCalledWith(
      '/home/user/.codex/AGENTS.md',
    );
    expect(code).toBe(0);
  });

  it('installs nothing when hog is there already', async () => {
    mockCliAddHogIsInstalled.mockReturnValue(true);

    const code = await run();

    expect(mockCliAddRunHogInstall).not.toHaveBeenCalled();
    expect(mockCliAddInstallSteeringSnippet).toHaveBeenCalledOnce();
    expect(code).toBe(0);
  });

  it('writes no instructions when the install fails, and names the command to run by hand', async () => {
    mockCliAddRunHogInstall.mockResolvedValue({
      ok: false,
      output: 'curl: (6) Could not resolve host',
    });

    const code = await run();

    expect(mockCliAddInstallSteeringSnippet).not.toHaveBeenCalled();
    expect(mockCliAddLog.log.error).toHaveBeenCalledWith(
      `Could not install hog. To install it yourself, run: ${SCRIPT}\ncurl: (6) Could not resolve host`,
    );
    expect(code).toBe(1);
  });
});
