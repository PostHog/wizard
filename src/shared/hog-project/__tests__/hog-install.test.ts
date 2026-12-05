import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { findTrustedBinary, findTrustedCommand } from '@shared/trusted-command';
import {
  HogInstallMethod,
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

  it("adds a dev dependency with the project's package manager, with the root flag in a workspace root", () => {
    machineHas('pnpm', 'brew', 'sh', 'curl');
    write('package.json', '{"name":"web"}');
    write('pnpm-lock.yaml', '');

    expect(planHogInstall(project)).toMatchObject({
      method: HogInstallMethod.DevDependency,
      command: 'pnpm add -D hog',
      executable: '/trusted/pnpm',
      args: ['add', '-D', 'hog'],
    });

    write('pnpm-workspace.yaml', 'packages: []');

    expect(planHogInstall(project)?.command).toBe(
      'pnpm add -D hog --ignore-workspace-root-check',
    );
  });

  it('uses Homebrew outside a JavaScript project, then the install script', () => {
    machineHas('brew', 'sh', 'curl');

    expect(planHogInstall(project, 'darwin')?.command).toBe(
      'brew install posthog/tap/hog',
    );

    machineHas('sh', 'curl');

    expect(planHogInstall(project, 'linux')).toMatchObject({
      method: HogInstallMethod.InstallScript,
      command: 'curl -fsSL https://releases.posthog.com/hog/install.sh | sh',
      executable: '/trusted/sh',
    });

    machineHas('powershell');

    expect(planHogInstall(project, 'win32')?.args).toEqual([
      '-NoProfile',
      '-Command',
      'irm https://releases.posthog.com/hog/install.ps1 | iex',
    ]);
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
