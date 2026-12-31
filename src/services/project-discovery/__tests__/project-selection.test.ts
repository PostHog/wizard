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

import { Integration } from '@shared/constants';
import { analytics } from '@utils/analytics';
import type { ProgramConfig } from '@programs/program-contract';
import {
  DISCOVERY_KEY,
  getDiscovery,
  applyDetectionReport,
  buildProjectSelection,
  pickLeavesRunProject,
  hasMultipleEligibleProjects,
  whyNothingToSetUp,
  reportProjectsDiscovered,
  reportProjectsSelected,
  runDiscovery,
  setTrait,
  MAIN_APP_ODDS_KEY,
} from '@services/project-discovery';
import { SessionStore } from '@services/session/session-store';
import { buildSession } from '@services/session/wizard-session';

let repo: string;

function write(file: string, content = ''): void {
  const full = path.join(repo, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

const pkg = (deps: Record<string, string> = {}): string =>
  JSON.stringify({ dependencies: deps });

/** posthog-integration's rules: an app with a framework that PostHog is not in yet, and its own reason for one it is in. */
const PROGRAM: Pick<ProgramConfig, 'appliesTo' | 'exclusion'> = {
  appliesTo: (traits) =>
    traits.projectRole === 'app' &&
    traits.framework !== undefined &&
    traits.posthogInstalled !== 'yes',
  exclusion: (traits) =>
    traits.posthogInstalled === 'yes'
      ? { reason: 'has-posthog', label: 'already has PostHog' }
      : undefined,
};

/** A pnpm monorepo with two apps to offer, one that has PostHog, and a library. */
async function discovered(
  runFrom = '.',
  args: { ci?: boolean } = {},
): Promise<SessionStore> {
  fs.mkdirSync(path.join(repo, '.git'));
  write('package.json', pkg());
  write('pnpm-workspace.yaml', 'packages:\n  - apps/*\n  - packages/*\n');
  write('apps/web/package.json', pkg({ next: '15.0.0' }));
  write('apps/admin/package.json', pkg({ vue: '^3.4.0' }));
  write('apps/docs/package.json', pkg({ vue: '^3.4.0', 'posthog-js': '^1' }));
  write('packages/ui/package.json', pkg());
  const store = new SessionStore(
    buildSession({ installDir: path.join(repo, runFrom), ...args }),
  );
  await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
  return store;
}

/** Two apps side by side with no workspace marker, which static discovery reads as a `single` repo. */
async function unmarked(args: { ci?: boolean } = {}): Promise<SessionStore> {
  write('web/package.json', pkg({ next: '15.0.0' }));
  write('admin/package.json', pkg({ vue: '^3.4.0' }));
  const store = new SessionStore(buildSession({ installDir: repo, ...args }));
  await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
  return store;
}

const row = (
  projectSelection: ReturnType<typeof buildProjectSelection>,
  projectPath: string,
) => projectSelection.projects.find((project) => project.path === projectPath);

beforeEach(() => {
  repo = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'project-selection-')),
  );
  vi.mocked(analytics.wizardCapture).mockClear();
  vi.mocked(analytics.getAllFlagsForWizard).mockResolvedValue({});
});

afterEach(() => fs.rmSync(repo, { recursive: true, force: true }));

describe('buildProjectSelection', () => {
  it('marks the apps eligible and gives a reason for every other project', async () => {
    const { session } = await discovered();
    const projectSelection = buildProjectSelection(session, PROGRAM);
    expect(projectSelection.repoType).toBe('monorepo');
    expect(row(projectSelection, 'apps/web')).toMatchObject({
      eligible: true,
      frameworkName: 'Next.js',
    });
    expect(row(projectSelection, 'apps/admin')?.eligible).toBe(true);
    // The program's own reason, with its words.
    expect(row(projectSelection, 'apps/docs')).toMatchObject({
      eligible: false,
      exclusionReason: 'has-posthog',
      exclusionLabel: 'already has PostHog',
    });
    // A shared reason, where the program gives none.
    expect(row(projectSelection, 'packages/ui')).toMatchObject({
      eligible: false,
      exclusionReason: 'library',
      exclusionLabel: 'library',
    });
    // The root only holds the apps, so the run starting there does not offer it.
    expect(row(projectSelection, '.')).toMatchObject({
      eligible: false,
      exclusionReason: 'workspace-root',
    });
    expect(hasMultipleEligibleProjects(session, projectSelection)).toBe(true);
  });

  it('asks nothing at a workspace root that holds one app, and takes that app', async () => {
    fs.mkdirSync(path.join(repo, '.git'));
    write('package.json', pkg());
    write('pnpm-workspace.yaml', 'packages:\n  - apps/*\n');
    write('apps/web/package.json', pkg({ next: '15.0.0' }));
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
    const projectSelection = buildProjectSelection(store.session, PROGRAM);
    expect(hasMultipleEligibleProjects(store.session, projectSelection)).toBe(
      false,
    );
    expect(projectSelection.selectedProjectPath).toBe('apps/web');
  });

  it('keeps the project the run started in', async () => {
    const { session } = await discovered('apps/admin');
    expect(session.runProject).toBe('apps/admin');
    expect(buildProjectSelection(session, PROGRAM).selectedProjectPath).toBe(
      'apps/admin',
    );
  });

  it('takes the main app at a workspace root, once a source names one', async () => {
    const store = await discovered();
    // No model answered: the root only holds the apps, so the run takes the first one.
    expect(
      buildProjectSelection(store.session, PROGRAM).selectedProjectPath,
    ).toBe('apps/admin');

    setTrait(store.readyContext(), 'apps/web', 'mainApp', 'yes', 'agentic');
    const projectSelection = buildProjectSelection(store.session, PROGRAM);
    expect(projectSelection.selectedProjectPath).toBe('apps/web');
    expect(row(projectSelection, 'apps/web')?.isMainApp).toBe(true);
  });

  it('starts on the project the caller asked for', async () => {
    const { session } = await discovered();
    expect(
      buildProjectSelection(session, PROGRAM, 'apps/admin').selectedProjectPath,
    ).toBe('apps/admin');
  });

  it('asks nothing in a single app that holds manifests below it', async () => {
    write('package.json', pkg({ next: '15.0.0' }));
    write('app/layout.tsx');
    write('tools/seed/package.json', pkg());
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
    const projectSelection = buildProjectSelection(store.session, PROGRAM);
    expect(projectSelection.repoType).toBe('single');
    expect(projectSelection.projects).toHaveLength(2);
    expect(projectSelection.selectedProjectPath).toBe('.');
    expect(hasMultipleEligibleProjects(store.session, projectSelection)).toBe(
      false,
    );
  });

  it('keeps a workspace root that is an app itself', async () => {
    write('package.json', pkg({ next: '15.0.0' }));
    write('app/layout.tsx');
    write('pnpm-workspace.yaml', 'packages:\n  - proxy\n');
    write('proxy/package.json', pkg({ express: '^4.0.0' }));
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
    store.setFrameworkConfig(Integration.nextjs, null);
    const projectSelection = buildProjectSelection(store.session, PROGRAM);
    expect(projectSelection.repoType).toBe('monorepo');
    expect(row(projectSelection, '.')).toMatchObject({ eligible: true });
    expect(row(projectSelection, '.')?.exclusionReason).toBeUndefined();
    expect(projectSelection.selectedProjectPath).toBe('.');
  });

  it('keeps a Gradle root whose version catalog declares PostHog for its app module', async () => {
    write('settings.gradle.kts', 'include(":app")\n');
    write(
      'build.gradle.kts',
      'plugins { id("com.android.application") version "9.0.0" apply false }\n',
    );
    write(
      'gradle/libs.versions.toml',
      '[versions]\nposthog = "3.55.2"\n[libraries]\nposthog-android = { module = "com.posthog:posthog-android", version.ref = "posthog" }\n',
    );
    write(
      'app/build.gradle.kts',
      'plugins { id("com.android.application") }\ndependencies { implementation(libs.posthog.android) }\n',
    );
    write('app/src/main/AndroidManifest.xml', '<manifest />\n');
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
    setTrait(store.readyContext(), 'app', 'mainApp', 'yes', 'decisions');
    const projectSelection = buildProjectSelection(store.session, PROGRAM);
    expect(row(projectSelection, 'app')).toMatchObject({
      eligible: false,
      exclusionReason: 'has-posthog',
    });
    expect(projectSelection.selectedProjectPath).toBe('.');
  });

  it('has no choice to offer in a single-app repo', async () => {
    write('package.json', pkg({ next: '15.0.0' }));
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
    const projectSelection = buildProjectSelection(store.session, PROGRAM);
    expect(projectSelection.projects.map((project) => project.path)).toEqual([
      '.',
    ]);
    expect(projectSelection.selectedProjectPath).toBe('.');
    expect(hasMultipleEligibleProjects(store.session, projectSelection)).toBe(
      false,
    );
  });

  it('offers a choice between two apps side by side with no workspace marker, and starts on the main app once a model names one', async () => {
    const store = await unmarked();
    const before = buildProjectSelection(store.session, PROGRAM);
    expect(before.repoType).toBe('single');
    expect(hasMultipleEligibleProjects(store.session, before)).toBe(true);
    // The folder that only holds the two apps is no project to end on.
    expect(row(before, '.')).toMatchObject({
      eligible: false,
      exclusionReason: 'workspace-root',
    });
    expect(before.selectedProjectPath).toBe('admin');

    setTrait(store.readyContext(), 'web', 'mainApp', 'yes', 'decisions');
    const projectSelection = buildProjectSelection(store.session, PROGRAM);
    expect(projectSelection.repoType).toBe('single');
    expect(hasMultipleEligibleProjects(store.session, projectSelection)).toBe(
      true,
    );
    expect(projectSelection.selectedProjectPath).toBe('web');
  });

  it('offers a choice where a model calls the repo a monorepo and names no main app', async () => {
    const store = await unmarked();
    applyDetectionReport(
      store.readyContext(),
      { repoType: 'monorepo', projects: [] },
      'agentic',
    );
    const projectSelection = buildProjectSelection(store.session, PROGRAM);
    expect(hasMultipleEligibleProjects(store.session, projectSelection)).toBe(
      true,
    );
    expect(projectSelection.selectedProjectPath).toBe('admin');
  });

  it('asks nothing where a model calls the repo single and names the run project', async () => {
    write('package.json', pkg({ next: '15.0.0' }));
    write('app/layout.tsx');
    write('docs/package.json', pkg({ vue: '^3.4.0' }));
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
    applyDetectionReport(
      store.readyContext(),
      {
        repoType: 'single',
        projects: [
          {
            path: '.',
            framework: 'Next.js',
            targetId: 'nextjs',
            hasPostHog: false,
            recommended: true,
          },
        ],
      },
      'agentic',
    );
    const projectSelection = buildProjectSelection(store.session, PROGRAM);
    expect(
      projectSelection.projects.filter((project) => project.eligible),
    ).toHaveLength(2);
    expect(hasMultipleEligibleProjects(store.session, projectSelection)).toBe(
      false,
    );
    expect(projectSelection.selectedProjectPath).toBe('.');
  });
});

describe('pickLeavesRunProject', () => {
  it('holds at a workspace root that only holds the apps', async () => {
    const { session } = await discovered();
    expect(pickLeavesRunProject(session, PROGRAM)).toBe(true);
  });

  it('holds where the one app below is taken without a question', async () => {
    fs.mkdirSync(path.join(repo, '.git'));
    write('pnpm-workspace.yaml', 'packages:\n  - apps/*\n');
    write('apps/web/package.json', pkg({ next: '15.0.0' }));
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
    expect(pickLeavesRunProject(store.session, PROGRAM)).toBe(true);
  });

  it('does not hold while the run can stay where it started', async () => {
    // Inside an app, the run keeps it.
    const inApp = await discovered('apps/admin');
    expect(pickLeavesRunProject(inApp.session, PROGRAM)).toBe(false);
  });

  it('holds where nobody is asked, since the default leaves a root that only holds the apps', async () => {
    // CI asks nobody, and no source named a main app among the two.
    const { session } = await discovered('.', { ci: true });
    expect(pickLeavesRunProject(session, PROGRAM)).toBe(true);
  });

  it('does not hold for a program that picks no project', async () => {
    const { session } = await discovered();
    expect(pickLeavesRunProject(session, {})).toBe(false);
  });
});

describe('a project left out on a guess', () => {
  /** A program that needs PostHog, as the audit does: its own reason for every project without it. */
  const NEEDS_POSTHOG: Pick<ProgramConfig, 'appliesTo' | 'exclusion'> = {
    appliesTo: (traits) => traits.posthogInstalled === 'yes',
    exclusion: () => ({
      reason: 'needs-posthog',
      label: 'needs PostHog installed first',
      guess: true,
    }),
  };

  it('names a library and a tooling package for what they are, and keeps both pickable', async () => {
    write('packages/eslint-config/package.json', pkg());
    const { session } = await discovered();
    const selection = buildProjectSelection(session, NEEDS_POSTHOG);
    expect(row(selection, 'packages/ui')).toMatchObject({
      eligible: false,
      pickable: true,
      exclusionReason: 'library',
    });
    expect(row(selection, 'packages/eslint-config')).toMatchObject({
      eligible: false,
      pickable: true,
      exclusionReason: 'tooling',
    });
  });

  it('names a shared package that depends on a framework a library, unless it holds what runs an app', async () => {
    write('packages/seo/package.json', pkg({ next: '15.0.0' }));
    write('packages/site/package.json', pkg({ next: '15.0.0' }));
    write('packages/site/next.config.ts');
    const { session } = await discovered();
    const selection = buildProjectSelection(session, PROGRAM);
    expect(row(selection, 'packages/seo')).toMatchObject({
      eligible: false,
      exclusionReason: 'library',
    });
    expect(row(selection, 'packages/site')).toMatchObject({ eligible: true });
    expect(row(selection, 'apps/web')).toMatchObject({ eligible: true });
  });

  it('defaults to the app Decisions found likeliest when the main app it named is left out', async () => {
    const store = await discovered();
    setTrait(store.readyContext(), 'apps/docs', 'mainApp', 'yes', 'decisions');
    store.readyContext().setFrameworkContext(MAIN_APP_ODDS_KEY, {
      'apps/docs': 0.8,
      'apps/admin': 0.15,
      'apps/web': 0.05,
    });
    const selection = buildProjectSelection(store.session, PROGRAM);
    expect(row(selection, 'apps/docs')).toMatchObject({
      eligible: false,
      isMainApp: true,
    });
    expect(selection.selectedProjectPath).toBe('apps/admin');
  });

  it('keeps a project pickable where the scan found no PostHog, and never a root that only holds the apps', async () => {
    const { session } = await discovered();
    const selection = buildProjectSelection(session, NEEDS_POSTHOG);
    expect(row(selection, 'apps/web')).toMatchObject({
      eligible: false,
      pickable: true,
      exclusionReason: 'needs-posthog',
    });
    expect(row(selection, '.')).toMatchObject({ eligible: false });
    expect(row(selection, '.')?.pickable).toBeUndefined();
  });

  it('ends a run with nobody to ask on the one project the rule accepts, though guessed rows are pickable', async () => {
    const { session } = await discovered('.', { ci: true });
    const selection = buildProjectSelection(session, NEEDS_POSTHOG);
    expect(selection.selectedProjectPath).toBe('apps/docs');
    expect(hasMultipleEligibleProjects(session, selection)).toBe(false);
  });

  it('lets a caller name a guessed row when no project is eligible', async () => {
    const { session } = await discovered('.', { ci: true });
    const none: Pick<ProgramConfig, 'appliesTo' | 'exclusion'> = {
      ...NEEDS_POSTHOG,
      appliesTo: () => false,
    };
    const selection = buildProjectSelection(session, none, 'apps/web');
    expect(whyNothingToSetUp(session, none, selection)?.reason).toBe(
      'needs-posthog',
    );
    expect(whyNothingToSetUp(session, none, selection, 'apps/web')).toBeNull();
  });

  it('labels a project detection did not reach as not checked yet, and keeps it pickable', async () => {
    const store = await discovered();
    const discovery = getDiscovery(store.session);
    // What a lapsed budget leaves: no detection for the project, and its path among the unreached.
    const detected = { ...discovery?.detected };
    delete detected['apps/admin'];
    store.setFrameworkContext(DISCOVERY_KEY, {
      ...discovery,
      detected,
      detectComplete: false,
      undetected: ['apps/admin'],
    });
    const selection = buildProjectSelection(store.session, PROGRAM);
    expect(row(selection, 'apps/admin')).toMatchObject({
      eligible: false,
      pickable: true,
      exclusionReason: 'not-checked',
      exclusionLabel: 'not checked yet',
    });
    expect(selection.isDiscoveryComplete).toBe(false);
  });

  it('lists an Nx app that has only a project file as not checked yet, and keeps it pickable', async () => {
    write('package.json', pkg({ next: '15.0.0' }));
    write('apps/web/project.json', JSON.stringify({ targets: {} }));
    write('apps/admin/project.json', JSON.stringify({ targets: {} }));
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
    const selection = buildProjectSelection(store.session, PROGRAM);
    expect(row(selection, 'apps/web')).toMatchObject({
      eligible: false,
      pickable: true,
      exclusionReason: 'not-checked',
    });
    expect(row(selection, 'apps/admin')?.pickable).toBe(true);
  });

  it('keeps the folder a run started in for the person to pick, though a run with nobody to ask never ends there', async () => {
    // A workspace root that only holds the apps.
    const { session } = await discovered('.', { ci: true });
    const selection = buildProjectSelection(session, PROGRAM);
    expect(row(selection, '.')).toMatchObject({
      eligible: false,
      isRunProject: true,
      exclusionReason: 'workspace-root',
    });
    expect(row(selection, '.')?.pickable).toBeUndefined();
    // Nobody to ask: the default is an app, and the root is no reason to ask.
    expect(selection.selectedProjectPath).toBe('apps/admin');
    // A person or a caller who picks it gets it.
    expect(whyNothingToSetUp(session, PROGRAM, selection, '.')).toBeNull();
    // With no project the rule accepts, a default is still nothing to set up.
    const none = { ...PROGRAM, appliesTo: () => false };
    const empty = buildProjectSelection(session, none);
    expect(whyNothingToSetUp(session, none, empty)).not.toBeNull();
    expect(whyNothingToSetUp(session, none, empty, '.')).toBeNull();
  });

  it('starts a picker below the run project the rule rejects, and keeps that project a choice', async () => {
    // The audit from an app with no PostHog, beside one that has it.
    const { session } = await discovered('apps/web');
    const selection = buildProjectSelection(session, NEEDS_POSTHOG);
    expect(row(selection, 'apps/web')).toMatchObject({
      eligible: false,
      pickable: true,
    });
    expect(row(selection, 'apps/docs')?.eligible).toBe(true);
    // With nobody to ask, the run stays where the person started it.
    expect(selection.selectedProjectPath).toBe('apps/web');
    expect(hasMultipleEligibleProjects(session, selection)).toBe(true);
  });
});

it('asks nothing about one app with a folder of its own below it', async () => {
  write('package.json', pkg({ next: '15.0.0' }));
  write('functions/package.json', pkg({ express: '^4' }));
  const store = new SessionStore(buildSession({ installDir: repo }));
  await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
  const selection = buildProjectSelection(store.session, PROGRAM);
  expect(selection.projects.filter((project) => project.eligible)).toHaveLength(
    2,
  );
  expect(hasMultipleEligibleProjects(store.session, selection)).toBe(false);
  expect(selection.selectedProjectPath).toBe('.');
});

describe("a program's own rules", () => {
  it('starts on the project the program names, ahead of the main app', async () => {
    const store = await discovered();
    setTrait(store.readyContext(), 'apps/web', 'mainApp', 'yes', 'agentic');
    const selection = buildProjectSelection(store.session, {
      ...PROGRAM,
      defaultProject: (eligible) =>
        eligible.find((project) => project.traits.framework === Integration.vue)
          ?.path,
    });
    expect(selection.selectedProjectPath).toBe('apps/admin');
  });

  it('ignores a default that is not an eligible project, and keeps the project a run started in', async () => {
    const atRoot = await discovered();
    const named = { ...PROGRAM, defaultProject: () => 'apps/docs' };
    // apps/docs has PostHog, so it is not eligible: the shared default stands.
    expect(
      buildProjectSelection(atRoot.session, named).selectedProjectPath,
    ).toBe('apps/admin');

    fs.rmSync(repo, { recursive: true, force: true });
    fs.mkdirSync(repo);
    const inMember = await discovered('apps/admin');
    expect(
      buildProjectSelection(inMember.session, {
        ...PROGRAM,
        defaultProject: () => 'apps/web',
      }).selectedProjectPath,
    ).toBe('apps/admin');
  });

  it('falls back to a shared reason where the program gives none', async () => {
    const { session } = await discovered();
    const selection = buildProjectSelection(session, {
      appliesTo: (traits) => traits.framework === Integration.nextjs,
    });
    expect(row(selection, 'apps/admin')).toMatchObject({
      eligible: false,
      exclusionReason: 'not-applicable',
      exclusionLabel: 'not set up by this command',
    });
  });
});

describe('project selection events', () => {
  it('sends nothing before the person agrees to share discovery', async () => {
    const { session } = await discovered();
    const projectSelection = buildProjectSelection(session, PROGRAM);
    reportProjectsDiscovered(session, projectSelection, 'posthog-integration');
    reportProjectsSelected(
      session,
      projectSelection,
      '.',
      'posthog-integration',
      'default',
    );
    expect(analytics.wizardCapture).not.toHaveBeenCalled();
  });

  it('reports the list and grades each source against the pick', async () => {
    const store = await discovered('.', { ci: true });
    setTrait(store.readyContext(), 'apps/web', 'mainApp', 'yes', 'agentic');
    const projectSelection = buildProjectSelection(store.session, PROGRAM);
    reportProjectsDiscovered(
      store.session,
      projectSelection,
      'posthog-integration',
    );
    reportProjectsSelected(
      store.session,
      projectSelection,
      'apps/admin',
      'posthog-integration',
      'person',
    );

    expect(analytics.wizardCapture).toHaveBeenCalledWith(
      'projects discovered',
      expect.objectContaining({
        repo_type: 'monorepo',
        workspace_tool: 'pnpm',
        project_count: 5,
        offered_count: 2,
        projects: expect.arrayContaining([
          {
            path: 'apps/web',
            framework: 'nextjs',
            projectRole: 'app',
            posthogInstalled: 'no',
            recommended: true,
          },
        ]),
      }),
    );
    expect(analytics.wizardCapture).toHaveBeenCalledWith(
      'projects selected',
      expect.objectContaining({
        picked: 'apps/admin',
        picked_framework: 'vue',
        picked_by: 'person',
        default: 'apps/web',
        kept_default: false,
        main_app: 'apps/web',
        kept_main_app: false,
        source_main_apps: { agentic: 'apps/web' },
        sources_matching_pick: [],
      }),
    );
  });
});

describe('why a run has nothing to set up', () => {
  /** A program that needs a framework: a project without one is left out for a blocking reason. */
  const NEEDS_FRAMEWORK: Pick<ProgramConfig, 'appliesTo' | 'exclusion'> = {
    ...PROGRAM,
    exclusion: (traits) =>
      traits.posthogInstalled === 'yes'
        ? { reason: 'has-posthog', label: 'already has PostHog' }
        : traits.framework === undefined && traits.projectRole === undefined
        ? {
            reason: 'unsupported-framework',
            label: 'unsupported framework',
            blocking: true,
          }
        : undefined,
  };

  it('says nothing while a project is eligible and the pick is one of them', async () => {
    const { session } = await discovered();
    const selection = buildProjectSelection(session, NEEDS_FRAMEWORK);
    expect(whyNothingToSetUp(session, NEEDS_FRAMEWORK, selection)).toBeNull();
    expect(
      whyNothingToSetUp(session, NEEDS_FRAMEWORK, selection, 'apps/web'),
    ).toBeNull();
  });

  it('gives the reason the apps share when no project is eligible, ahead of the libraries beside them', async () => {
    const { session } = await discovered();
    // No app is left to set up: each one has PostHog.
    const rules: Pick<ProgramConfig, 'appliesTo' | 'exclusion'> = {
      appliesTo: () => false,
      exclusion: (traits) =>
        traits.framework !== undefined
          ? { reason: 'has-posthog', label: 'already has PostHog' }
          : undefined,
    };
    const selection = buildProjectSelection(session, rules);
    expect(selection.projects.every((project) => !project.eligible)).toBe(true);
    expect(whyNothingToSetUp(session, rules, selection)?.reason).toBe(
      'has-posthog',
    );
  });

  it('falls back to the shared reason when only packages were found', async () => {
    const { session } = await discovered();
    const rules = { appliesTo: () => false };
    const selection = buildProjectSelection(session, rules);
    const why = whyNothingToSetUp(session, rules, selection);
    expect(['library', 'not-applicable']).toContain(why?.reason);
  });

  it('says a repo with no manifest has no projects', async () => {
    write('README.md', '# nothing here');
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
    const selection = buildProjectSelection(store.session, NEEDS_FRAMEWORK);
    expect(selection.projects.every((project) => !project.eligible)).toBe(true);
    expect(
      whyNothingToSetUp(store.session, NEEDS_FRAMEWORK, selection)?.reason,
    ).toBe('no-projects');
  });

  it('leaves the project a run started in out for a blocking reason, and keeps it for any other', async () => {
    // A plain PHP project: no framework the wizard knows, and no language fallback.
    write('composer.json', '{}');
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
    // No framework: a program that needs one cannot run here.
    const blocked = buildProjectSelection(store.session, NEEDS_FRAMEWORK);
    expect(row(blocked, '.')).toMatchObject({
      eligible: false,
      exclusionReason: 'unsupported-framework',
    });
    expect(
      whyNothingToSetUp(store.session, NEEDS_FRAMEWORK, blocked)?.reason,
    ).toBe('unsupported-framework');
    // A reason that does not block leaves the choice with the person who ran it there.
    const soft = buildProjectSelection(store.session, PROGRAM);
    expect(row(soft, '.')).toMatchObject({ eligible: false, pickable: true });
    expect(whyNothingToSetUp(store.session, PROGRAM, soft)).toBeNull();
  });

  it('stops on a pick the program cannot run in, though another project is eligible', async () => {
    // A plain PHP project beside the apps: no framework the wizard knows, and no language fallback.
    write('apps/worker/composer.json', '{}');
    const { session } = await discovered('apps/worker');
    const rules: Pick<ProgramConfig, 'appliesTo' | 'exclusion'> = {
      ...PROGRAM,
      exclusion: (traits) =>
        traits.framework === undefined
          ? {
              reason: 'unsupported-framework',
              label: 'unsupported framework',
              blocking: true,
            }
          : undefined,
    };
    const selection = buildProjectSelection(session, rules);
    expect(whyNothingToSetUp(session, rules, selection)).toBeNull();
    expect(
      whyNothingToSetUp(session, rules, selection, 'apps/worker')?.reason,
    ).toBe('unsupported-framework');
  });
});
