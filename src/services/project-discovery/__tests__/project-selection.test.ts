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
  applyDetectionReport,
  buildProjectSelection,
  pickLeavesRunProject,
  hasMultipleEligibleProjects,
  shouldRankProjects,
  whyNothingToSetUp,
  reportProjectsDiscovered,
  reportProjectsSelected,
  runDiscovery,
  setTrait,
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
    expect(hasMultipleEligibleProjects(projectSelection)).toBe(true);
  });

  it('asks nothing at a workspace root that holds one app, and takes that app', async () => {
    fs.mkdirSync(path.join(repo, '.git'));
    write('package.json', pkg());
    write('pnpm-workspace.yaml', 'packages:\n  - apps/*\n');
    write('apps/web/package.json', pkg({ next: '15.0.0' }));
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
    const projectSelection = buildProjectSelection(store.session, PROGRAM);
    expect(hasMultipleEligibleProjects(projectSelection)).toBe(false);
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
    // No model answered: several apps, so the run stays where it started.
    expect(
      buildProjectSelection(store.session, PROGRAM).selectedProjectPath,
    ).toBe('.');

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
    expect(hasMultipleEligibleProjects(projectSelection)).toBe(false);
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

  it('has no choice to offer in a single-app repo', async () => {
    write('package.json', pkg({ next: '15.0.0' }));
    const store = new SessionStore(buildSession({ installDir: repo }));
    await runDiscovery({ id: 'posthog-integration' }, store.readyContext());
    const projectSelection = buildProjectSelection(store.session, PROGRAM);
    expect(projectSelection.projects.map((project) => project.path)).toEqual([
      '.',
    ]);
    expect(projectSelection.selectedProjectPath).toBe('.');
    expect(hasMultipleEligibleProjects(projectSelection)).toBe(false);
  });

  it('offers a choice with no workspace marker, once a model names a main app elsewhere', async () => {
    const store = await unmarked();
    const before = buildProjectSelection(store.session, PROGRAM);
    expect(before.repoType).toBe('single');
    expect(hasMultipleEligibleProjects(before)).toBe(false);
    expect(before.selectedProjectPath).toBe('.');

    setTrait(store.readyContext(), 'web', 'mainApp', 'yes', 'decisions');
    const projectSelection = buildProjectSelection(store.session, PROGRAM);
    expect(projectSelection.repoType).toBe('single');
    expect(hasMultipleEligibleProjects(projectSelection)).toBe(true);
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
    expect(hasMultipleEligibleProjects(projectSelection)).toBe(true);
    expect(projectSelection.selectedProjectPath).toBe('.');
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
    expect(hasMultipleEligibleProjects(projectSelection)).toBe(false);
    expect(projectSelection.selectedProjectPath).toBe('.');
  });
});

describe('shouldRankProjects', () => {
  it('ranks a CI run with several projects and no workspace marker, until a model answers', async () => {
    const store = await unmarked({ ci: true });
    const ranks = () =>
      shouldRankProjects(
        store.session,
        buildProjectSelection(store.session, PROGRAM),
      );
    expect(ranks()).toBe(true);

    applyDetectionReport(
      store.readyContext(),
      { repoType: 'single', projects: [] },
      'agentic',
    );
    expect(ranks()).toBe(false);
  });

  it("still ranks a CI run when a model answered only the program's questions", async () => {
    const store = await unmarked({ ci: true });
    // What Decisions leaves when its program answers land and its ranking fails.
    setTrait(store.readyContext(), '.', 'callsLlmApi', 'no', 'decisions', 0.9);
    expect(
      shouldRankProjects(
        store.session,
        buildProjectSelection(store.session, PROGRAM),
      ),
    ).toBe(true);
  });

  it('leaves an interactive run unranked where there is no choice', async () => {
    const store = await unmarked();
    expect(
      shouldRankProjects(
        store.session,
        buildProjectSelection(store.session, PROGRAM),
      ),
    ).toBe(false);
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

  it('does not hold where nobody is asked and no default leaves the root', async () => {
    // CI asks nobody, and no source named a main app among the two.
    const { session } = await discovered('.', { ci: true });
    expect(pickLeavesRunProject(session, PROGRAM)).toBe(false);
  });

  it('does not hold for a program that picks no project', async () => {
    const { session } = await discovered();
    expect(pickLeavesRunProject(session, {})).toBe(false);
  });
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
    ).toBe('.');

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
    write('package.json', pkg());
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
    expect(row(soft, '.')?.eligible).toBe(true);
    expect(whyNothingToSetUp(store.session, PROGRAM, soft)).toBeNull();
  });

  it('stops on a pick the program cannot run in, though another project is eligible', async () => {
    const { session } = await discovered('packages/ui');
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
      whyNothingToSetUp(session, rules, selection, 'packages/ui')?.reason,
    ).toBe('unsupported-framework');
  });
});
