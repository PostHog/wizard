import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { findTrustedBinary, findTrustedCommand } from '@shared/trusted-command';
import {
  HogInstallMethod,
  hogShellCommand,
  planHogInstall,
} from '@shared/hog-project/hog-install';

vi.mock('@utils/analytics');
vi.mock('@shared/trusted-command', () => ({
  findTrustedBinary: vi.fn(),
  findTrustedCommand: vi.fn(),
  trustedCommandEnv: vi.fn(() => ({ PATH: '/trusted' })),
}));

/** Binaries and commands this machine has, by name. */
function machineHas(...names: string[]): void {
  vi.mocked(findTrustedBinary).mockImplementation((name) =>
    names.includes(name) ? `/trusted/${name}` : null,
  );
  vi.mocked(findTrustedCommand).mockImplementation((name) =>
    names.includes(name)
      ? { executable: `/trusted/${name}`, prefixArgs: [], env: {} }
      : null,
  );
}

describe('planHogInstall', () => {
  let project: string;

  beforeEach(() => {
    vi.clearAllMocks();
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'hog-install-'));
  });

  afterEach(() => {
    fs.rmSync(project, { recursive: true, force: true });
  });

  const write = (name: string, text: string) =>
    fs.writeFileSync(path.join(project, name), text);

  it('installs with the script first, on macOS and Linux and on Windows', () => {
    machineHas('sh', 'curl', 'brew', 'npm');
    write('package.json', '{"name":"web"}');

    expect(planHogInstall(project, 'linux')).toMatchObject({
      method: HogInstallMethod.InstallScript,
      command: 'curl -fsSL https://posthog.com/install.sh | sh',
      executable: '/trusted/sh',
      args: ['-c', 'curl -fsSL https://posthog.com/install.sh | sh'],
    });

    machineHas('powershell', 'brew');

    expect(planHogInstall(project, 'win32')?.args).toEqual([
      '-NoProfile',
      '-Command',
      'irm https://posthog.com/install.ps1 | iex',
    ]);
  });

  it("falls back to Homebrew, then a dev dependency with the project's package manager, where the script can't run", () => {
    machineHas('brew', 'pnpm');
    write('package.json', '{"name":"web"}');
    write('pnpm-lock.yaml', '');

    expect(planHogInstall(project, 'darwin')?.command).toBe(
      'brew install posthog/tap/hog',
    );

    machineHas('pnpm');

    expect(planHogInstall(project, 'darwin')).toMatchObject({
      method: HogInstallMethod.DevDependency,
      command: 'pnpm add -D hog',
      executable: '/trusted/pnpm',
      args: ['add', '-D', 'hog'],
    });
    expect(planHogInstall(project, 'darwin', true)).toBeNull();

    write('pnpm-workspace.yaml', 'packages: []');

    expect(planHogInstall(project, 'darwin')?.command).toBe(
      'pnpm add -D hog --ignore-workspace-root-check',
    );
  });

  it('offers nothing when hog is a dependency already, or on the PATH', () => {
    machineHas('npm', 'brew');
    write('package.json', '{"devDependencies":{"hog":"^1.0.0"}}');

    expect(planHogInstall(project)).toBeNull();

    machineHas('hog', 'brew');
    write('package.json', '{}');

    expect(planHogInstall(project)).toBeNull();
  });
});

describe('hogShellCommand', () => {
  it("runs the install script's hog by its path, which a new shell's PATH may not have yet", () => {
    vi.mocked(findTrustedCommand).mockReturnValue({
      executable: path.join(os.homedir(), '.local', 'bin', 'hog'),
      prefixArgs: [],
      env: {},
    });

    expect(hogShellCommand('/app')).toBe('~/.local/bin/hog');

    machineHas('hog');

    expect(hogShellCommand('/app')).toBe('hog');

    machineHas();

    expect(hogShellCommand('/app')).toBeNull();
  });
});
