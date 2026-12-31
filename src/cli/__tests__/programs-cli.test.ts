const { mockRunWizard, mockRunWizardCI } = vi.hoisted(() => ({
  mockRunWizard: vi.fn(),
  mockRunWizardCI: vi.fn(),
}));

vi.mock(import('@cli/runners'), () => ({
  runWizard: mockRunWizard,
  runWizardCI: mockRunWizardCI,
  // As the real one: the flag, alone or with a format.
  wantsDiscoveryTest: (options: Record<string, unknown>) =>
    options.testDiscovery !== undefined,
}));

vi.mock('@shared/skill-menu', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@shared/skill-menu')>();
  return {
    ...actual,
    fetchSkillMenu: vi.fn(),
  };
});

import type { Arguments } from 'yargs';
import type { MockedFunction } from 'vitest';
import { auditCommand } from '../commands/audit';
import { migrateCommand } from '../commands/migrate';
import { mcpAnalyticsCommand } from '../commands/mcp-analytics';
import { replayVisionCommand } from '../commands/replay-vision';
import { revenueCommand } from '../commands/revenue';
import { warehouseCommand } from '../commands/warehouse';
import { uploadSourcemapsCommand } from '../commands/upload-sourcemaps';
import { selfDrivingCommand } from '../commands/self-driving';
import {
  dispatchFamily,
  pickerChildrenToShow,
} from '../commands/dispatch-family';
import type { Command } from '../commands/command';
import { fetchSkillMenu, type CliEntry } from '@shared/skill-menu';
import { Program } from '@programs';
import { parseCommand } from './helpers/parse-command.no-jest';
import { setLauncher } from '@shared/launcher';
import { collectEnd } from '../runners/signals';

const mockFetchSkillMenu = fetchSkillMenu as MockedFunction<
  typeof fetchSkillMenu
>;

function makeArgv(extra: Record<string, unknown> = {}): Arguments {
  return { _: [], $0: 'wizard', ...extra } as Arguments;
}

function entry(partial: Partial<CliEntry> & { skillId: string }): CliEntry {
  return {
    role: 'command',
    displayName: partial.skillId,
    description: `desc for ${partial.skillId}`,
    ...partial,
  };
}

function mockMenu(cliEntries: CliEntry[]): void {
  mockFetchSkillMenu.mockResolvedValue({ categories: {}, cliEntries });
}

describe('top-level command shapes', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('audit registers as a family with a [skill] positional', () => {
    expect(auditCommand.name).toBe('audit [skill]');
    // The family parent dispatches via dispatchFamily; subcommands are
    // resolved at runtime, not declared as static yargs children.
    expect(auditCommand.children).toBeUndefined();
    expect(auditCommand.handler).toBeDefined();
    expect(auditCommand.interactiveDefault).toBeDefined();
  });

  test('migrate is a flat command while only one vendor exists', () => {
    expect(migrateCommand.name).toBe('migrate');
    expect(migrateCommand.children).toBeUndefined();
  });

  test('revenue-analytics is a flat skill command', () => {
    expect(revenueCommand.name).toBe('revenue-analytics');
    expect(revenueCommand.children).toBeUndefined();
  });

  test('mcp-analytics is a flat skill command', () => {
    expect(mcpAnalyticsCommand.name).toBe('mcp-analytics');
    expect(mcpAnalyticsCommand.children).toBeUndefined();
  });

  test('replay-vision is a flat skill command', () => {
    expect(replayVisionCommand.name).toBe('replay-vision');
    expect(replayVisionCommand.children).toBeUndefined();
  });

  test('warehouse registers as a family with a [skill] positional', () => {
    expect(warehouseCommand.name).toBe('warehouse [skill]');
    expect(warehouseCommand.children).toBeUndefined();
    expect(warehouseCommand.interactiveDefault).toBeDefined();
    expect(warehouseCommand.options).toMatchObject({
      'install-dir': expect.any(Object),
    });
  });

  test('audit exposes the shared skill options on the parent', () => {
    expect(auditCommand.options).toMatchObject({
      'install-dir': expect.any(Object),
    });
  });
});

describe('dispatchFamily', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("names the launcher's command when the subcommand is missing", async () => {
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    setLauncher({ name: 'hog', command: 'hog wizard' });

    try {
      await expect(
        collectEnd(() => dispatchFamily('audit', makeArgv())),
      ).resolves.toBe(1);

      expect(stderr.mock.calls.join('')).toContain(
        '`hog wizard audit` requires a subcommand',
      );
    } finally {
      setLauncher(undefined);
      stderr.mockRestore();
    }
  });

  test('routes a skill-backed subcommand to runWizard with the resolved skillId', async () => {
    mockMenu([
      entry({
        skillId: 'audit-events',
        command: 'events',
        parentCommand: 'audit',
      }),
    ]);
    await dispatchFamily('audit', makeArgv({ skill: 'events', debug: true }));
    expect(mockRunWizard).toHaveBeenCalledTimes(1);
    expect(mockRunWizardCI).not.toHaveBeenCalled();
    const [config, opts] = mockRunWizard.mock.calls[0] as [
      { skillId?: string },
      Record<string, unknown>,
    ];
    expect(config.skillId).toBe('audit-events');
    expect(opts).toMatchObject({ debug: true });
  });

  test('an audit leaf publishes under the family, not under agent-skill', async () => {
    // A leaf runs on the generic skill program, whose id is `agent-skill`, so
    // without the override every audit would share one indistinguishable
    // channel with every other `wizard skill` run. skill_id discriminates.
    mockMenu([
      entry({
        skillId: 'audit-events',
        command: 'events',
        parentCommand: 'audit',
      }),
    ]);
    await dispatchFamily('audit', makeArgv({ skill: 'events' }));
    const [config] = mockRunWizard.mock.calls[0] as [
      { id?: string; streamWorkflowId?: string },
    ];
    expect(config.id).toBe('agent-skill');
    expect(config.streamWorkflowId).toBe('audit');
  });

  // Every audit hands its checks to the one subagent the audit program defines.
  test.each([
    ['audit-events', 'events'],
    ['audit', 'all'],
  ])('runs %s with the audit subagent', async (skillId, command) => {
    mockMenu([entry({ skillId, command, parentCommand: 'audit' })]);
    await dispatchFamily('audit', makeArgv({ skill: command }));
    const [config] = mockRunWizard.mock.calls[0] as [
      { subagentPrompt?: string },
    ];
    expect(config.subagentPrompt).toContain('You are an audit subagent');
  });

  test('routes through runWizardCI when --ci is set', async () => {
    mockMenu([
      entry({
        skillId: 'audit-events',
        command: 'events',
        parentCommand: 'audit',
      }),
    ]);
    await dispatchFamily('audit', makeArgv({ skill: 'events', ci: true }));
    expect(mockRunWizardCI).toHaveBeenCalledTimes(1);
    expect(mockRunWizard).not.toHaveBeenCalled();
  });

  test('runs the wizard-native handler for `audit web-analytics` without touching the registry', async () => {
    // fetchSkillMenu must not be reached for natives — verifies the native
    // override short-circuits before any network work.
    await dispatchFamily('audit', makeArgv({ skill: 'web-analytics' }));
    expect(mockFetchSkillMenu).not.toHaveBeenCalled();
    expect(mockRunWizard).toHaveBeenCalledTimes(1);
    const [config] = mockRunWizard.mock.calls[0] as [{ id?: string }];
    expect(config.id).toBe(Program.WebAnalyticsDoctor);
  });

  test('runs the wizard-native spend audit for `audit spend` without touching the registry', async () => {
    await dispatchFamily('audit', makeArgv({ skill: 'spend' }));
    expect(mockFetchSkillMenu).not.toHaveBeenCalled();
    expect(mockRunWizard).toHaveBeenCalledTimes(1);
    const [config] = mockRunWizard.mock.calls[0] as [{ id?: string }];
    expect(config.id).toBe(Program.SpendAudit);
  });

  test('the comprehensive `audit all` runs the specialized audit program, not agent-skill', async () => {
    // skillId 'audit' (what context-mill emits for `audit all`) signals
    // the wizard to use the `audit` program (custom hooks, content blocks).
    mockMenu([
      entry({ skillId: 'audit', command: 'all', parentCommand: 'audit' }),
    ]);
    await dispatchFamily('audit', makeArgv({ skill: 'all' }));
    expect(mockRunWizard).toHaveBeenCalledTimes(1);
    const [config] = mockRunWizard.mock.calls[0] as [{ id?: string }];
    expect(config.id).toBe(Program.Audit);
  });
});

describe('warehouse family', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test.each([
    ['bare', undefined, Program.WarehouseSource, 'data-warehouse-source-setup'],
    [
      'source',
      'source',
      Program.WarehouseSource,
      'data-warehouse-source-setup',
    ],
    [
      'destination',
      'destination',
      Program.WarehouseDestination,
      'data-warehouse-destination-setup',
    ],
  ])(
    '`wizard warehouse` %s runs its program without the registry',
    async (_name, skill, programId, skillId) => {
      void warehouseCommand.handler!(
        makeArgv({ installDir: '/tmp/some-app', skill }),
      );
      await vi.waitFor(() => expect(mockRunWizard).toHaveBeenCalledTimes(1));
      const [config, opts] = mockRunWizard.mock.calls[0] as [
        { id?: string; skillId?: string },
        Record<string, unknown>,
      ];
      expect(config.id).toBe(programId);
      expect(config.skillId).toBe(skillId);
      expect(opts.installDir).toBe('/tmp/some-app');
      expect(mockFetchSkillMenu).not.toHaveBeenCalled();
    },
  );

  test('the interactive default runs source, not a picker', async () => {
    await warehouseCommand.interactiveDefault!(makeArgv());
    const [config] = mockRunWizard.mock.calls[0] as [{ id?: string }];
    expect(config.id).toBe(Program.WarehouseSource);
    expect(mockFetchSkillMenu).not.toHaveBeenCalled();
  });

  test('routes `warehouse destination --ci` through runWizardCI', async () => {
    await dispatchFamily(
      'warehouse',
      makeArgv({ skill: 'destination', ci: true }),
    );
    expect(mockRunWizardCI).toHaveBeenCalledTimes(1);
    expect(mockRunWizard).not.toHaveBeenCalled();
  });
});

describe('flat skill commands', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test('migrate dispatches with migrate-statsig skillId', () => {
    void migrateCommand.handler!(makeArgv({ installDir: '/tmp/some-app' }));
    const [config, opts] = mockRunWizard.mock.calls[0] as [
      { skillId?: string },
      Record<string, unknown>,
    ];
    expect(config.skillId).toBe('migrate-statsig');
    expect(opts.installDir).toBe('/tmp/some-app');
  });

  test('revenue-analytics dispatches with revenue-analytics-setup skillId', () => {
    void revenueCommand.handler!(makeArgv({ debug: true }));
    const [config] = mockRunWizard.mock.calls[0] as [{ skillId?: string }];
    expect(config.skillId).toBe('revenue-analytics-setup');
  });

  test('mcp-analytics dispatches with mcp-analytics skillId', () => {
    void mcpAnalyticsCommand.handler!(makeArgv({ debug: true }));
    const [config] = mockRunWizard.mock.calls[0] as [{ skillId?: string }];
    expect(config.skillId).toBe('mcp-analytics');
  });

  test('replay-vision dispatches with replay-vision-setup skillId', () => {
    void replayVisionCommand.handler!(makeArgv({ debug: true }));
    const [config] = mockRunWizard.mock.calls[0] as [{ skillId?: string }];
    expect(config.skillId).toBe('replay-vision-setup');
  });
});

describe('yargs parsing for program commands', () => {
  test('camelCases --install-dir end-to-end', async () => {
    const argv = await parseCommand(
      auditCommand,
      'audit events --install-dir /tmp/app',
    );
    expect(argv.installDir).toBe('/tmp/app');
    expect(argv.skill).toBe('events');
  });

  test('parses audit web-analytics through yargs', async () => {
    const argv = await parseCommand(
      auditCommand,
      'audit web-analytics --install-dir /tmp/app',
    );
    expect(argv.installDir).toBe('/tmp/app');
    expect(argv.skill).toBe('web-analytics');
  });

  test('accepts upload-source-maps and legacy upload-sourcemaps alias', async () => {
    const canonical = await parseCommand(
      uploadSourcemapsCommand,
      'upload-source-maps --debug',
    );
    const legacy = await parseCommand(
      uploadSourcemapsCommand,
      'upload-sourcemaps --debug',
    );
    expect(canonical.debug).toBe(true);
    expect(legacy.debug).toBe(true);
  });
});

describe('pickerChildrenToShow (today: picker shows only the default leaf)', () => {
  const make = (name: string, isDefault?: boolean): Command => ({
    name,
    description: `${name} desc`,
    handler: () => undefined,
    ...(isDefault ? { default: true } : {}),
  });

  test('shows only the default-marked child when one exists', () => {
    const shown = pickerChildrenToShow([
      make('web-analytics'),
      make('events', true),
      make('all'),
      make('feature-flags'),
    ]);
    expect(shown.map((c) => c.name)).toEqual(['events']);
  });

  test('falls back to all children when none is marked default', () => {
    const shown = pickerChildrenToShow([make('events'), make('all')]);
    expect(shown.map((c) => c.name)).toEqual(['events', 'all']);
  });
});

describe('self-driving rejects unsupported modes', () => {
  // The guard lives in selfDrivingCommand.check, so it runs at the yargs layer
  // before the handler — parseCommand exercises that real path.
  test('rejects --ci', async () => {
    await expect(
      parseCommand(selfDrivingCommand, 'self-driving --ci'),
    ).rejects.toThrow(/CI mode/i);
  });

  test('rejects --discovery-only', async () => {
    await expect(
      parseCommand(selfDrivingCommand, 'self-driving --discovery-only'),
    ).rejects.toThrow(/--discovery-only/);
  });

  test('accepts a plain run', async () => {
    await expect(
      parseCommand(selfDrivingCommand, 'self-driving --install-dir /tmp/app'),
    ).resolves.toBeDefined();
  });
});
