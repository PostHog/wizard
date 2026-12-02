/** The project selection: every project, whether the program is eligible to run in it, the one that starts selected, and why the others are excluded. */

import type { Integration } from '@shared/constants';
import { analytics } from '@utils/analytics';
import type {
  ProgramConfig,
  ProgramSession,
  Project,
  ProjectExclusion,
  Traits,
} from '@programs/program-contract';
import { FRAMEWORK_REGISTRY } from '../frameworks/registry';
import { getDiscovery } from './discover';
import { MARKER_ECOSYSTEMS } from './manifests';
import type { PickedBy } from './discovery-data';
import { maySendDiscovery } from './tags';
import {
  getMainAppOdds,
  getModelRepoTypes,
  type ModelSource,
} from './traits/adapter';
import { isLanguageFallback } from './traits/registry';
import { getProjects, getTraitClaims } from './traits/store';

/** Why a project is listed but not eligible, in kebab-case: a shared reason, or one the program supplies. */
export type ProjectExclusionReason = string;

/** The reasons every program shares. A library or tooling role comes from a folder or package name, so it is a guess. */
const SHARED_EXCLUSIONS = {
  library: { reason: 'library', label: 'library', guess: true },
  tooling: { reason: 'tooling', label: 'tooling', guess: true },
  workspaceRoot: { reason: 'workspace-root', label: 'workspace root' },
  notChecked: { reason: 'not-checked', label: 'not checked yet', guess: true },
  notApplicable: {
    reason: 'not-applicable',
    label: 'not set up by this command',
  },
} as const satisfies Record<string, ProjectExclusion>;

/** One project in the project selection. */
export type ProjectOption = {
  /** The project's path from the workspace root; `.` is that root. */
  path: string;
  framework?: Integration;
  /** The framework's display name, such as `Next.js`. */
  frameworkName?: string;
  /** Whether the program's rule accepts it. */
  eligible: boolean;
  /** Not eligible, yet a run can end here: it started in it, or its reason rests on a guess. */
  pickable?: true;
  /** The run started here, so the person who started it can always pick it. */
  isRunProject?: true;
  /** Why it is not eligible. */
  exclusionReason?: ProjectExclusionReason;
  /** That reason in words, for the row a person reads. */
  exclusionLabel?: string;
  /** A source picked it as the repo's main app. */
  isMainApp: boolean;
};

export type ProjectSelection = {
  repoType: 'monorepo' | 'single';
  workspaceTool?: string;
  projects: ProjectOption[];
  /** The project that starts selected: the run's default when nobody selects another. */
  selectedProjectPath: string;
  /** False when the walk hit a cap or framework detection did not reach every project, so some may be missing. */
  isDiscoveryComplete: boolean;
  /** A model source sees several apps: it called the repo a monorepo, or named a main app other than the run project. */
  isMonorepoByModel?: true;
};

/** What a program says about its projects: which it applies to, why not the others, and which starts selected. */
type Rules = Pick<ProgramConfig, 'appliesTo' | 'exclusion' | 'defaultProject'>;

/** Why the program leaves a project out: what the project is first, then the program's own reason, then the shared ones. */
function exclusionFor(
  session: ProgramSession,
  config: Rules,
  traits: Traits,
  projectPath: string,
): ProjectExclusion {
  if (traits.projectRole === 'tooling') return SHARED_EXCLUSIONS.tooling;
  // Detection never read it, or it only has a marker that lists no dependency: nothing is known about it yet.
  if (isUnchecked(session, projectPath)) return SHARED_EXCLUSIONS.notChecked;
  if (traits.projectRole === 'library') return SHARED_EXCLUSIONS.library;
  const own = config.exclusion?.(traits);
  if (own) return own;
  if (traits.workspaceRoot === projectPath) {
    return SHARED_EXCLUSIONS.workspaceRoot;
  }
  return SHARED_EXCLUSIONS.notApplicable;
}

/** A workspace root with members, or a folder with no manifest of its own that holds the other projects. */
function isWorkspaceRoot(session: ProgramSession, project: Project): boolean {
  const discovery = getDiscovery(session);
  if (!discovery) return false;
  if (
    discovery.projects.workspaces.some(
      (workspace) => workspace.root === project.path,
    )
  ) {
    return true;
  }
  const others = discovery.projects.projects.filter(
    (other) => other.path !== project.path,
  );
  return (
    others.length > 0 &&
    others.every((other) => isInside(other.path, project.path)) &&
    !discovery.files.manifests.some((manifest) => manifest.dir === project.path)
  );
}

/** A project detection did not reach, or one whose only manifests are markers with its dependencies declared elsewhere. */
function isUnchecked(session: ProgramSession, projectPath: string): boolean {
  const discovery = getDiscovery(session);
  if (!discovery) return false;
  if (discovery.undetected?.includes(projectPath)) return true;
  const own = discovery.files.manifests.filter(
    (manifest) => manifest.dir === projectPath,
  );
  return (
    own.length > 0 &&
    own.every((manifest) => MARKER_ECOSYSTEMS.has(manifest.ecosystem))
  );
}

/** Whether `projectPath` sits below `parentPath`. */
function isInside(projectPath: string, parentPath: string): boolean {
  return (
    projectPath !== parentPath &&
    (parentPath === '.' || projectPath.startsWith(`${parentPath}/`))
  );
}

/** A project with a framework of its own, not only a language fallback. */
function isApp(traits: Traits): boolean {
  return (
    traits.framework !== undefined && !isLanguageFallback(traits.framework)
  );
}

function toProjectOption(
  session: ProgramSession,
  config: Rules,
  project: Project,
): ProjectOption {
  const { traits } = project;
  const isRunProject = project.path === session.runProject;
  // A workspace root that is no app itself is where the apps live, not one to pick.
  const root = isWorkspaceRoot(session, project) && !isApp(traits);
  const eligible = !root && (config.appliesTo?.(traits) ?? true);
  const exclusion: ProjectExclusion = root
    ? SHARED_EXCLUSIONS.workspaceRoot
    : exclusionFor(session, config, traits, project.path);
  // Still a choice: the project the run started in, and one left out on a guess. Never one that only holds the apps or that the program cannot run in.
  const pickable =
    !eligible &&
    !root &&
    exclusion.blocking !== true &&
    (isRunProject || exclusion.guess === true);
  return {
    path: project.path,
    ...(traits.framework && {
      framework: traits.framework,
      frameworkName: FRAMEWORK_REGISTRY[traits.framework].metadata.name,
    }),
    eligible,
    ...(pickable && { pickable }),
    ...(isRunProject && { isRunProject }),
    ...(!eligible && {
      exclusionReason: exclusion.reason,
      exclusionLabel: exclusion.label,
    }),
    isMainApp: traits.mainApp === 'yes',
  };
}

/**
 * The project the run works in when nobody picks. A run that started in a
 * project it can stay in keeps it, except that a run at the root takes the
 * main app a source named. A run that started elsewhere, such as a workspace
 * root that only holds the apps, ends on a project the rule accepts: the
 * program's own default, then the main app a source named, then the first
 * app in the list's order. With none, it stays where it started.
 */
function defaultPick(
  session: ProgramSession,
  config: Rules,
  projects: readonly ProjectOption[],
  traitsOf: (projectPath: string) => Traits,
): string {
  const { runProject } = session;
  const others = projects.filter(
    (project) => project.eligible && project.path !== runProject,
  );
  const mainApp = others.find((project) => project.isMainApp);
  const mayStay = projects.some(
    (project) =>
      project.path === runProject && (project.eligible || project.pickable),
  );
  if (mayStay) {
    return runProject === '.' && mainApp ? mainApp.path : runProject;
  }
  const own = config.defaultProject?.(
    others.map((project) => ({
      path: project.path,
      traits: traitsOf(project.path),
    })),
  );
  if (own !== undefined && others.some((project) => project.path === own)) {
    return own;
  }
  if (mainApp) return mainApp.path;
  const apps = others.filter((project) => isApp(traitsOf(project.path)));
  // Decisions' likeliest main app among the ones the program can run in, when the main app it named is not one of them.
  const odds = getMainAppOdds(session);
  const likeliest = [...apps].sort(
    (a, b) => (odds[b.path] ?? 0) - (odds[a.path] ?? 0),
  )[0];
  return (likeliest ?? others[0])?.path ?? runProject;
}

const MODEL_SOURCES: readonly ModelSource[] = ['agentic', 'decisions'];

/** A model source sees several apps: it called the repo a monorepo, or named a main app other than the run project. */
function modelSeesMonorepo(
  session: ProgramSession,
  projects: readonly ProjectOption[],
): boolean {
  return (
    Object.values(getModelRepoTypes(session)).includes('monorepo') ||
    projects.some(
      (project) => project.isMainApp && project.path !== session.runProject,
    )
  );
}

/** The projects a run can end on with nobody to pick: the eligible ones, and the one it started in while that stays a choice. */
function choices(
  session: ProgramSession,
  projectSelection: ProjectSelection,
): ProjectOption[] {
  return projectSelection.projects.filter(
    (project) =>
      project.eligible ||
      (project.pickable === true && project.path === session.runProject),
  );
}

/** The project selection for one program: every project, the eligible ones, and the one that starts selected. */
export function buildProjectSelection(
  session: ProgramSession,
  config: Rules,
  /** A project the caller asked for, such as `--project`. It starts selected. */
  requestedProjectPath?: string,
): ProjectSelection {
  const discovery = getDiscovery(session);
  const discovered = discovery?.projects;
  const all = getProjects(session);
  const projects = all.map((project) =>
    toProjectOption(session, config, project),
  );
  const traitsOf = (projectPath: string): Traits =>
    all.find((project) => project.path === projectPath)?.traits ?? {};
  return {
    repoType: discovered?.repoType ?? 'single',
    ...(discovered?.workspaceTool && {
      workspaceTool: discovered.workspaceTool,
    }),
    projects,
    selectedProjectPath:
      requestedProjectPath ?? defaultPick(session, config, projects, traitsOf),
    isDiscoveryComplete:
      (discovered?.complete ?? true) && (discovery?.detectComplete ?? true),
    ...(modelSeesMonorepo(session, projects) && { isMonorepoByModel: true }),
  };
}

/**
 * Whether there is a choice to make: the run can end on more than one
 * project, and the repo holds several apps. It does when static discovery or
 * a model source calls it a monorepo, or when two of those projects sit side
 * by side, neither inside the other. A single app is one project, whatever
 * manifests sit below it, such as an Android module or a Swift package.
 */
export function hasMultipleEligibleProjects(
  session: ProgramSession,
  projectSelection: ProjectSelection,
): boolean {
  const options = choices(session, projectSelection);
  if (options.length < 2) return false;
  return (
    projectSelection.repoType === 'monorepo' ||
    projectSelection.isMonorepoByModel === true ||
    options.some((a) =>
      options.some(
        (b) =>
          a.path !== b.path &&
          !isInside(a.path, b.path) &&
          !isInside(b.path, a.path),
      ),
    )
  );
}

/** The reasons that describe a package, not an app: they explain an empty selection only when no app has a reason of its own. */
const STRUCTURAL_REASONS: ReadonlySet<string> = new Set(
  Object.values(SHARED_EXCLUSIONS).map((exclusion) => exclusion.reason),
);

/**
 * Why the run has no project to work in, or null when it has one. A selection
 * the run can end on no project of gives the reason most of its apps share,
 * or `no-projects` for a repo with no manifest. With `picked`, a pick that is
 * itself left out for a blocking reason gives that one. A pick left out on a
 * guess, and a pick of the project the run started in, is the person's or the
 * caller's to make.
 */
export function whyNothingToSetUp(
  session: ProgramSession,
  config: Rules,
  projectSelection: ProjectSelection,
  picked?: string,
): ProjectExclusion | null {
  const all = getProjects(session);
  const exclusionOf = (projectPath: string): ProjectExclusion => {
    const project = all.find((found) => found.path === projectPath);
    return project &&
      isWorkspaceRoot(session, project) &&
      !isApp(project.traits)
      ? SHARED_EXCLUSIONS.workspaceRoot
      : exclusionFor(session, config, project?.traits ?? {}, projectPath);
  };
  const excluded = projectSelection.projects.filter(
    (project) => !project.eligible,
  );
  const own = excluded.find((project) => project.path === picked);
  if (
    choices(session, projectSelection).length > 0 ||
    own?.pickable ||
    own?.isRunProject
  ) {
    // The run has a project to end on: only a pick the program cannot run in stops it.
    const exclusion = own ? exclusionOf(own.path) : undefined;
    return exclusion?.blocking ? exclusion : null;
  }
  const files = getDiscovery(session)?.files;
  if (files && files.manifests.length === 0) {
    return { reason: 'no-projects', label: 'this repo has no app' };
  }
  const exclusions = excluded.map((project) => exclusionOf(project.path));
  const ofApps = exclusions.filter(
    (exclusion) => !STRUCTURAL_REASONS.has(exclusion.reason),
  );
  const counted = ofApps.length > 0 ? ofApps : exclusions;
  const counts = new Map<string, number>();
  for (const { reason } of counted) {
    counts.set(reason, (counts.get(reason) ?? 0) + 1);
  }
  // The most common reason; the first project's on a tie.
  let common: ProjectExclusion | null = null;
  for (const exclusion of counted) {
    if (
      !common ||
      (counts.get(exclusion.reason) ?? 0) > (counts.get(common.reason) ?? 0)
    ) {
      common = exclusion;
    }
  }
  return common;
}

/** Whether the program works in one picked project: it says which projects it applies to. */
export function picksProject(
  config: Pick<ProgramConfig, 'appliesTo'>,
): boolean {
  return config.appliesTo !== undefined;
}

/**
 * Whether a host is asked to pick: the program picks its project, no caller
 * named one, the run is interactive and there is a choice to make. The
 * runner and the test discovery preview both read this.
 */
export function askUserToSelectProject(
  session: ProgramSession,
  config: Rules,
  projectSelection: ProjectSelection,
  requestedProjectPath?: string,
): boolean {
  return (
    picksProject(config) &&
    requestedProjectPath === undefined &&
    !session.ci &&
    hasMultipleEligibleProjects(session, projectSelection)
  );
}

/**
 * Whether the pick takes the run out of the project it started in: that
 * project is not eligible, and the run asks for a pick or its default is
 * another one. A host that shows the project selection reads this before
 * login, to ask nothing about a project the run leaves.
 */
export function pickLeavesRunProject(
  session: ProgramSession,
  config: Rules,
  projectSelection: ProjectSelection = buildProjectSelection(session, config),
): boolean {
  if (!picksProject(config)) return false;
  const { runProject } = session;
  const mayStay = choices(session, projectSelection).some(
    (project) => project.path === runProject,
  );
  if (mayStay) return false;
  return (
    askUserToSelectProject(session, config, projectSelection) ||
    projectSelection.selectedProjectPath !== runProject
  );
}

/** The event carries at most this many projects; `project_count` is the true total. */
const MAX_PROJECTS_CAPTURED = 30;

/** The project each model source picked as the main app, for the sources that answered. */
function sourcePicks(session: ProgramSession): Record<string, string | null> {
  const picks: Record<string, string | null> = {};
  for (const project of getProjects(session)) {
    const claims = getTraitClaims(session, project.path);
    const answered = new Set(
      Object.values(claims).flatMap((list) => list.map((c) => c.source)),
    );
    for (const source of MODEL_SOURCES) {
      if (!answered.has(source)) continue;
      picks[source] ??= null;
      if (claims.mainApp?.some((claim) => claim.source === source)) {
        picks[source] = project.path;
      }
    }
  }
  return picks;
}

/** Report the project list once the sources have answered. Leaves the machine only under discovery consent. */
export function reportProjectsDiscovered(
  session: ProgramSession,
  projectSelection: ProjectSelection,
  programId: string,
): void {
  if (!maySendDiscovery(session)) return;
  const projects = getProjects(session);
  analytics.wizardCapture('projects discovered', {
    program_id: programId,
    repo_type: projectSelection.repoType,
    model_monorepo: projectSelection.isMonorepoByModel === true,
    workspace_tool: projectSelection.workspaceTool ?? null,
    complete: projectSelection.isDiscoveryComplete,
    project_count: projects.length,
    offered_count: projectSelection.projects.filter(
      (project) => project.eligible,
    ).length,
    projects: projects.slice(0, MAX_PROJECTS_CAPTURED).map((project) => ({
      path: project.path,
      framework: project.traits.framework ?? null,
      projectRole: project.traits.projectRole ?? null,
      posthogInstalled: project.traits.posthogInstalled ?? null,
      recommended: project.traits.mainApp === 'yes',
    })),
  });
}

/** Report the pick beside the default and each source's main app, so the sources can be graded against it. */
export function reportProjectsSelected(
  session: ProgramSession,
  projectSelection: ProjectSelection,
  picked: string,
  programId: string,
  /** Who picked: the person on the project picker, a caller's `--project`, or nobody. */
  pickedBy: PickedBy,
): void {
  if (!maySendDiscovery(session)) return;
  const mainApp =
    projectSelection.projects.find((project) => project.isMainApp)?.path ??
    null;
  const sources = sourcePicks(session);
  analytics.wizardCapture('projects selected', {
    program_id: programId,
    picked,
    // The run reports its start before the pick, so the picked project's framework travels here.
    picked_framework:
      getProjects(session).find((project) => project.path === picked)?.traits
        .framework ?? null,
    picked_by: pickedBy,
    default: projectSelection.selectedProjectPath,
    kept_default: picked === projectSelection.selectedProjectPath,
    main_app: mainApp,
    kept_main_app: mainApp !== null && picked === mainApp,
    run_project: session.runProject,
    source_main_apps: sources,
    sources_matching_pick: Object.entries(sources)
      .filter(([, pick]) => pick === picked)
      .map(([source]) => source),
    unsettled_traits: getProjects(session).flatMap((project) =>
      (project.unsettled ?? []).map((name) => `${project.path}:${name}`),
    ),
  });
}
