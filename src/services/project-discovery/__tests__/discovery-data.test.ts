import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@utils/analytics', () => ({
  analytics: {
    captureException: vi.fn(),
    wizardCapture: vi.fn(),
    setTag: vi.fn(),
    getAllFlagsForWizard: vi.fn(),
  },
}));

vi.mock(
  import('@services/warehouse-sources/registry'),
  async (importOriginal) =>
    (
      await import(
        '@services/warehouse-sources/__tests__/helpers/tool-catalog.no-jest'
      )
    ).withFixtureCatalog(await importOriginal()),
);

import {
  buildDiscoveryData,
  buildDiscoveryResult,
  buildProjectSelection,
  MAX_DISCOVERY_BYTES,
  MAX_DISCOVERY_PROJECTS,
  MAX_PROJECT_PATH_LENGTH,
  MAX_PROJECT_TRAITS,
  MAX_SOURCE_ANSWERS,
  MAX_TRAIT_NAME_LENGTH,
  runDiscovery,
  setTrait,
  type ProjectPick,
} from '@services/project-discovery';
import { SessionStore } from '@services/session/session-store';
import { buildSession } from '@services/session/wizard-session';
import type { Project } from '@programs/program-contract';

let repo: string;

beforeEach(() => {
  repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'data-')));
});
afterEach(() => fs.rmSync(repo, { recursive: true, force: true }));

function write(file: string, content: string): void {
  const full = path.join(repo, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

const pkg = (deps: Record<string, string> = {}): string =>
  JSON.stringify({ dependencies: deps });

const RULES = {
  appliesTo: (traits: Project['traits']) =>
    traits.framework !== undefined && traits.posthogInstalled !== 'yes',
  exclusion: (traits: Project['traits']) =>
    traits.posthogInstalled === 'yes'
      ? { reason: 'has-posthog', label: 'already has PostHog' }
      : undefined,
};

/** A pnpm monorepo: two apps, one with PostHog, and a library. */
async function monorepo(): Promise<SessionStore> {
  write('package.json', pkg());
  write('pnpm-workspace.yaml', 'packages:\n  - apps/*\n  - packages/*\n');
  write('apps/web/package.json', pkg({ next: '15.0.0' }));
  write('apps/docs/package.json', pkg({ vue: '^3.4.0', 'posthog-js': '^1' }));
  write('packages/ui/package.json', pkg());
  const store = new SessionStore(buildSession({ installDir: repo }));
  await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
  return store;
}

const pickOf = (
  store: SessionStore,
  selected: string,
  pickedBy: ProjectPick['pickedBy'] = 'person',
): ProjectPick => ({
  programId: 'posthog-integration',
  projectSelection: buildProjectSelection(store.session, RULES),
  selected,
  pickedBy,
});

describe('buildDiscoveryData', () => {
  it('carries the repo, each project with its traits and sources, and the pick', async () => {
    const store = await monorepo();
    setTrait(store.readyContext(), 'apps/web', 'mainApp', 'yes', 'agentic');

    const data = buildDiscoveryData(store.session, pickOf(store, 'apps/web'));

    expect(data).toMatchObject({
      repo_type: 'monorepo',
      workspace_tool: 'pnpm',
      complete: true,
      app_count: 4,
    });
    // The project the run works in leads, then the one still pickable, then the rest in scan order.
    expect(data.apps.map((project) => project.path)).toEqual([
      'apps/web',
      'packages/ui',
      '.',
      'apps/docs',
    ]);
    const web = data.apps[0];
    expect(web.traits).toMatchObject({ framework: 'nextjs', mainApp: 'yes' });
    expect(web.sources.mainApp).toEqual([{ source: 'agentic', value: 'yes' }]);
    expect(web.sources.framework).toEqual([
      { source: 'static', value: 'nextjs' },
    ]);
    expect(web.unsettled).toEqual([]);
    expect(data.selection).toMatchObject({
      program_id: 'posthog-integration',
      default_app: 'apps/web',
      selected_app: 'apps/web',
      picked_by: 'person',
    });
    expect(
      data.selection?.apps.find((option) => option.path === 'apps/docs'),
    ).toEqual({
      path: 'apps/docs',
      framework: 'vue',
      framework_name: 'Vue',
      eligible: false,
      exclusion_reason: 'has-posthog',
      is_main_app: false,
    });
    // An eligible project has no reason.
    expect(data.selection?.apps[0]).toMatchObject({
      path: 'apps/web',
      eligible: true,
      exclusion_reason: null,
      is_main_app: true,
    });
  });

  it('has no selection for a program that picks no project', async () => {
    const store = await monorepo();
    expect(buildDiscoveryData(store.session, null).selection).toBeNull();
  });

  it('says discovery is not complete when framework detection missed a project', async () => {
    const store = await monorepo();
    const discovery = store.session.frameworkContext.discovery as object;
    store.setFrameworkContext('discovery', {
      ...discovery,
      detectComplete: false,
    });
    expect(buildDiscoveryData(store.session, null).complete).toBe(false);
  });

  it('caps the projects and the options, keeps the true total, and never drops the picked project', async () => {
    write('package.json', pkg());
    write('pnpm-workspace.yaml', 'packages:\n  - apps/*\n');
    for (let i = 0; i < 40; i += 1) {
      write(
        `apps/app-${String(i).padStart(2, '0')}/package.json`,
        pkg({ next: '15.0.0' }),
      );
    }
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());

    const data = buildDiscoveryData(
      store.session,
      pickOf(store, 'apps/app-39', 'person'),
    );

    expect(data.app_count).toBe(41);
    expect(data.apps).toHaveLength(MAX_DISCOVERY_PROJECTS);
    expect(data.selection?.apps).toHaveLength(MAX_DISCOVERY_PROJECTS);
    expect(data.apps[0].path).toBe('apps/app-39');
    expect(data.selection?.apps[0].path).toBe('apps/app-39');
    expect(data.selection?.picked_by).toBe('person');
  });

  it('leaves out a project whose path is longer than the server takes', async () => {
    const store = await monorepo();
    const long = `apps/${'x'.repeat(MAX_PROJECT_PATH_LENGTH)}`;
    store.setProjects([...store.session.projects, { path: long, traits: {} }]);
    const data = buildDiscoveryData(store.session, null);
    expect(data.app_count).toBe(5);
    expect(data.apps.map((project) => project.path)).not.toContain(long);
  });

  it('caps what one project carries: its traits, their names and the answers a trait has', async () => {
    const store = await monorepo();
    const traits = Object.fromEntries(
      Array.from({ length: 80 }, (_, i) => [`trait${i}`, 'yes']),
    );
    store.setProjects([
      {
        path: '.',
        traits: { ...traits, ['n'.repeat(MAX_TRAIT_NAME_LENGTH + 1)]: 'yes' },
      } as unknown as Project,
    ]);
    const [project] = buildDiscoveryData(store.session, null).apps;
    expect(Object.keys(project.traits).length).toBeLessThanOrEqual(
      MAX_PROJECT_TRAITS,
    );
    expect(
      Object.keys(project.traits).every(
        (name) => name.length <= MAX_TRAIT_NAME_LENGTH,
      ),
    ).toBe(true);
    for (const answers of Object.values(project.sources)) {
      expect(answers.length).toBeLessThanOrEqual(MAX_SOURCE_ANSWERS);
    }
  });

  it('stays under the size limit: the sources go first, then projects from the end', async () => {
    write('package.json', pkg());
    write('pnpm-workspace.yaml', 'packages:\n  - apps/*\n');
    for (let i = 0; i < 20; i += 1) {
      write(`apps/app-${i}/package.json`, pkg({ next: '15.0.0' }));
    }
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
    // A trait value far larger than any real one, on every app.
    const bulky = Array.from({ length: 400 }, (_, i) => `src/server-${i}.ts`);
    for (let i = 0; i < 20; i += 1) {
      setTrait(
        store.readyContext(),
        `apps/app-${i}`,
        'mcpServers',
        bulky,
        'person',
      );
    }

    const data = buildDiscoveryData(store.session, pickOf(store, 'apps/app-7'));

    expect(Buffer.byteLength(JSON.stringify(data), 'utf8')).toBeLessThanOrEqual(
      MAX_DISCOVERY_BYTES,
    );
    expect(data.app_count).toBe(21);
    expect(data.apps.length).toBeLessThan(21);
    // The picked project is the last one to go.
    expect(data.apps[0].path).toBe('apps/app-7');
    expect(
      data.apps.every((project) => Object.keys(project.sources).length === 0),
    ).toBe(true);
    expect(data.selection?.selected_app).toBe('apps/app-7');
  });

  it('stays under the size limit when one project alone passes it', async () => {
    write('package.json', pkg({ next: '15.0.0' }));
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
    // 500 long MCP server paths, as one scan can find.
    const servers = Array.from(
      { length: 500 },
      (_, i) => `src/server_${'x'.repeat(185)}_${i}.py`,
    );
    setTrait(store.readyContext(), '.', 'mcpServers', servers, 'person');

    const data = buildDiscoveryData(store.session, pickOf(store, '.'));

    expect(Buffer.byteLength(JSON.stringify(data), 'utf8')).toBeLessThanOrEqual(
      MAX_DISCOVERY_BYTES,
    );
    expect(data.apps).toHaveLength(1);
    // The long list is cut; the project's other traits stay.
    expect(data.apps[0].traits.mcpServers).toHaveLength(20);
    expect(data.apps[0].traits.framework).toBe('nextjs');
  });

  it('keeps the eligible projects under the cap, ahead of the ones the program leaves out', async () => {
    write('package.json', pkg());
    write('pnpm-workspace.yaml', 'packages:\n  - apps/*\n');
    // 28 apps with PostHog, which the program leaves out, sort ahead of the 4 it can run in.
    for (let i = 0; i < 28; i += 1) {
      write(
        `apps/a-${String(i).padStart(2, '0')}/package.json`,
        pkg({ next: '15.0.0', 'posthog-js': '^1' }),
      );
    }
    for (let i = 0; i < 4; i += 1) {
      write(`apps/z-${i}/package.json`, pkg({ next: '15.0.0' }));
    }
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());

    const data = buildDiscoveryData(store.session, pickOf(store, 'apps/z-2'));

    const eligible = (data.selection?.apps ?? [])
      .filter((project) => project.eligible)
      .map((project) => project.path);
    expect(eligible.sort()).toEqual([
      'apps/z-0',
      'apps/z-1',
      'apps/z-2',
      'apps/z-3',
    ]);
    expect(data.apps.map((project) => project.path)).toEqual(
      expect.arrayContaining(['apps/z-0', 'apps/z-1', 'apps/z-3']),
    );
    expect(data.app_count).toBe(33);
    expect(data.apps).toHaveLength(MAX_DISCOVERY_PROJECTS);
  });

  it('keeps the main app under the cap when the program leaves it out', async () => {
    write('package.json', pkg());
    write('pnpm-workspace.yaml', 'packages:\n  - apps/*\n');
    // The main app already has PostHog and would sort after the 30 eligible apps.
    write(
      'apps/a-main/package.json',
      pkg({ next: '15.0.0', 'posthog-js': '^1' }),
    );
    for (let i = 0; i < 30; i += 1) {
      write(
        `apps/z-${String(i).padStart(2, '0')}/package.json`,
        pkg({ next: '15.0.0' }),
      );
    }
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
    setTrait(
      store.readyContext(),
      'apps/a-main',
      'mainApp',
      'yes',
      'decisions',
    );

    const data = buildDiscoveryData(store.session, pickOf(store, 'apps/z-00'));

    const main = data.selection?.apps.find(
      (project) => project.path === 'apps/a-main',
    );
    expect(main).toMatchObject({
      eligible: false,
      is_main_app: true,
      exclusion_reason: 'has-posthog',
    });
    expect(data.selection?.apps).toHaveLength(MAX_DISCOVERY_PROJECTS);
  });
});

describe('buildDiscoveryResult', () => {
  it('lists the selection with its default first, and says whether there is a choice', async () => {
    write('apps/admin/package.json', pkg({ vue: '^3.4.0' }));
    const store = await monorepo();
    const projectSelection = buildProjectSelection(store.session, RULES);

    const result = buildDiscoveryResult(store.session, 'posthog-integration', {
      projectSelection,
      rankedBy: 'decisions',
      nothingToSetUp: null,
    });

    expect(result).toMatchObject({
      ranked_by: 'decisions',
      program_id: 'posthog-integration',
      run_project: '.',
      repo_type: 'monorepo',
      workspace_tool: 'pnpm',
      complete: true,
      project_count: 5,
      nothing_to_set_up: null,
    });
    expect(result.selection?.default_project).toBe('apps/admin');
    expect(result.selection?.has_choice).toBe(true);
    expect(result.selection?.projects[0]).toEqual({
      path: 'apps/admin',
      framework: 'vue',
      framework_name: 'Vue',
      eligible: true,
      exclusion_reason: null,
      exclusion_label: null,
      pickable: false,
      is_main_app: false,
      is_run_project: false,
    });
    // The folder the run started in only holds the apps: a person can still pick it.
    expect(
      result.selection?.projects.find((project) => project.path === '.'),
    ).toMatchObject({
      eligible: false,
      pickable: false,
      is_run_project: true,
      exclusion_reason: 'workspace-root',
      exclusion_label: 'workspace root',
    });
  });

  it('has no choice when the caller named the project, and no selection for a program that picks none', async () => {
    const store = await monorepo();
    const named = buildDiscoveryResult(store.session, 'posthog-integration', {
      projectSelection: buildProjectSelection(store.session, RULES, 'apps/web'),
      requestedProjectPath: 'apps/web',
      rankedBy: null,
      nothingToSetUp: null,
    });
    expect(named.selection).toMatchObject({
      default_project: 'apps/web',
      has_choice: false,
    });

    const none = buildDiscoveryResult(store.session, 'warehouse-source', {
      projectSelection: null,
      rankedBy: null,
      nothingToSetUp: { reason: 'no-sources', message: 'Nothing to set up' },
    });
    expect(none.selection).toBeNull();
    expect(none.nothing_to_set_up).toEqual({
      reason: 'no-sources',
      message: 'Nothing to set up',
    });
  });

  it('never drops the folder the run started in, though the cap is full of projects a run can end on', async () => {
    write('package.json', pkg());
    write('pnpm-workspace.yaml', 'packages:\n  - apps/*\n');
    for (let i = 0; i < 30; i += 1) {
      write(
        `apps/app-${String(i).padStart(2, '0')}/package.json`,
        pkg({ next: '15.0.0' }),
      );
    }
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());

    const result = buildDiscoveryResult(store.session, 'posthog-integration', {
      projectSelection: buildProjectSelection(store.session, RULES),
      rankedBy: null,
      nothingToSetUp: null,
    });

    expect(result.project_count).toBe(31);
    expect(result.selection?.projects).toHaveLength(MAX_DISCOVERY_PROJECTS);
    // The default leads, and the root the run started in follows it.
    expect(
      result.selection?.projects.slice(0, 2).map((project) => project.path),
    ).toEqual(['apps/app-00', '.']);
    expect(result.selection?.projects[1].is_run_project).toBe(true);
  });
});
