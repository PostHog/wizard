import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { findTrustedBinary, findTrustedCommand } from '@shared/trusted-command';
import { HogInstallMethod, hogMachine, toHogFound } from '@shared/hog-install';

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

describe('hogMachine.check', () => {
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

  const plan = (
    options?: Parameters<typeof hogMachine.check>[1],
  ): ReturnType<typeof hogMachine.check>['plan'] =>
    hogMachine.check(project, options).plan;

  it('installs with the script first, on macOS and Linux and on Windows', () => {
    machineHas('sh', 'curl', 'brew', 'npm');
    write('package.json', '{"name":"web"}');

    expect(plan({ platform: 'linux' })).toMatchObject({
      method: HogInstallMethod.InstallScript,
      command: 'curl -fsSL https://posthog.com/install.sh | sh',
      executable: '/trusted/sh',
      args: ['-c', 'curl -fsSL https://posthog.com/install.sh | sh'],
    });

    machineHas('powershell', 'brew');

    expect(plan({ platform: 'win32' })?.args).toEqual([
      '-NoProfile',
      '-Command',
      'irm https://posthog.com/install.ps1 | iex',
    ]);
  });

  it("falls back to Homebrew, then a dev dependency with the project's package manager, where the script can't run", () => {
    machineHas('brew', 'pnpm');
    write('package.json', '{"name":"web"}');
    write('pnpm-lock.yaml', '');

    expect(plan({ platform: 'darwin' })?.command).toBe(
      'brew install posthog/tap/hog',
    );

    machineHas('pnpm');

    expect(plan({ platform: 'darwin' })).toMatchObject({
      method: HogInstallMethod.DevDependency,
      command: 'pnpm add -D hog',
      executable: '/trusted/pnpm',
      args: ['add', '-D', 'hog'],
    });
    expect(plan({ platform: 'darwin', machineOnly: true })).toBeNull();

    write('pnpm-workspace.yaml', 'packages: []');

    expect(plan({ platform: 'darwin' })?.command).toBe(
      'pnpm add -D hog --ignore-workspace-root-check',
    );
  });

  it('adds a dev dependency with npm in a project without a lockfile', () => {
    machineHas('npm');
    write('package.json', '﻿{"name":"web"}');

    expect(plan({ platform: 'darwin' })?.command).toBe(
      'npm add --save-dev hog',
    );
  });

  it('finds hog as a dependency of the project, or on the PATH, and plans nothing', () => {
    machineHas('npm', 'brew');
    write('package.json', '{"devDependencies":{"hog":"^1.0.0"}}');

    expect(hogMachine.check(project)).toEqual({
      hog: {
        path: path.join(project, 'node_modules', '.bin', 'hog'),
        binFolder: path.join(project, 'node_modules', '.bin'),
        command: null,
      },
      plan: null,
    });

    machineHas('hog', 'brew');
    write('package.json', '{}');

    expect(hogMachine.check(project)).toMatchObject({
      hog: { path: '/trusted/hog', binFolder: '/trusted' },
      plan: null,
    });
  });
});

describe('hogMachine.install', () => {
  const originalPath = process.env.PATH;

  afterEach(() => {
    process.env.PATH = originalPath;
  });

  const shellPlan = (script: string) => ({
    method: HogInstallMethod.InstallScript,
    command: script,
    executable: '/bin/sh',
    args: ['-c', script],
    env: { PATH: '/usr/bin:/bin' },
  });

  it('finds the hog the install left and puts its folder at the end of the PATH', async () => {
    machineHas('hog');
    process.env.PATH = '/usr/bin';

    const outcome = await hogMachine.install(shellPlan('exit 0'), os.tmpdir());

    expect(outcome).toMatchObject({ ok: true, hog: { path: '/trusted/hog' } });
    expect(process.env.PATH).toBe(`/usr/bin${path.delimiter}/trusted`);
  });

  it('keeps the end of the output of a failed install, and finds nothing', async () => {
    machineHas('hog');

    const outcome = await hogMachine.install(
      shellPlan('echo permission denied >&2; exit 3'),
      os.tmpdir(),
    );

    expect(outcome).toEqual({
      ok: false,
      output: 'permission denied',
      hog: null,
    });
  });
});

describe('what a run keeps of a hog', () => {
  it('runs the install script hog by its path, any other by name, and a project hog not at all', () => {
    const scriptBin = path.join(os.homedir(), '.local', 'bin');
    const command = { executable: '', prefixArgs: [], env: {} };

    const script = toHogFound({
      path: path.join(scriptBin, 'hog'),
      binFolder: scriptBin,
      command,
    });
    const brew = toHogFound({
      path: '/opt/homebrew/bin/hog',
      binFolder: '/opt/homebrew/bin',
      command,
    });
    const project = toHogFound({
      path: '/app/node_modules/.bin/hog',
      binFolder: '/app/node_modules/.bin',
      command: null,
    });

    expect(script.shellCommand).toBe('~/.local/bin/hog');
    expect(brew.shellCommand).toBe('hog');
    expect(project.shellCommand).toBeNull();
  });
});

describe('hogMachine.version', () => {
  it("reads a project hog's version from the installed package, without running it", async () => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'hog-version-'));
    fs.mkdirSync(path.join(project, 'node_modules', 'hog'), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(project, 'node_modules', 'hog', 'package.json'),
      '{"version":"1.2.0"}',
    );

    const version = await hogMachine.version(
      { path: 'unused', binFolder: null, command: null },
      project,
    );

    expect(version).toBe('1.2.0');
    fs.rmSync(project, { recursive: true, force: true });
  });
});
