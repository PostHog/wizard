/** The trait registry: every trait declared once, with its static detector, fallback source and match key; see the [README](../../README.md#project-traits). */

import path from 'path';
import { Integration } from '@shared/constants';
import { DiscoveredFeature } from '@shared/discovered-feature';
import type {
  ProgramSession,
  TraitName,
  TraitSource,
  Traits,
} from '@programs/program-contract';
import { usesCloudflareWorkers, usesLlmSdk } from '../../detection/features';
import { FRAMEWORK_REGISTRY } from '../../frameworks/registry';
import { getDetectedWarehouseSources } from '../../warehouse-sources/detect';
import { detectedProjectOf, getDiscovery } from '../discover';
import { detectedEmailProviders } from '../email-providers';
import { MARKER_ECOSYSTEMS } from '../manifests';
import type { RepoFiles } from '../walk';
import {
  POSTHOG_SDK,
  posthogSdkVersions,
  sdksIn,
  type DeclaredSdk,
} from './sdks';

export type TraitDefinition<K extends TraitName> = {
  /**
   * Static detection: the value read in one project, by its path from the
   * workspace root. Undefined when detection settles nothing. The run project
   * reads what the program's own detection left on the session.
   */
  detect: (
    session: ProgramSession,
    projectPath: string,
  ) => NonNullable<Traits[K]> | undefined;
  /**
   * The sources a run reads, first present first, when the trait's sources
   * disagree and nobody picks: the source today's code reads for it.
   */
  fallback: readonly TraitSource[];
  /** Skills can match on it, as a `<key>:<value>` tag. `true` keys by the trait's name. */
  matchKey?: true | string;
};

const STATIC: readonly TraitSource[] = ['static'];

/** FrameworkContext key: whether the run reads PostHog SDK versions, set from `wizard-versioned-sdk-skills`. */
export const VERSIONED_SDK_SKILLS_ENABLED_KEY = 'versionedSdkSkillsEnabled';

const nonEmpty = <T>(list: readonly T[]): readonly T[] | undefined =>
  list.length > 0 ? list : undefined;

/** Whether the session's own detection fields describe `projectPath`. A step scoped to another folder reads that folder from discovery. */
const isRunProject = (session: ProgramSession, projectPath: string): boolean =>
  projectPath === detectedProjectOf(session);

type Manifests = RepoFiles['manifests'];

/** Each walk's manifests by project directory, indexed once: every trait read of every project looks here. */
const MANIFESTS_BY_DIR = new WeakMap<Manifests, Map<string, Manifests>>();

/** The manifests of one project, read by the walk. */
function manifestsOf(session: ProgramSession, projectPath: string): Manifests {
  const manifests = getDiscovery(session)?.files.manifests;
  if (!manifests) return [];
  let byDir = MANIFESTS_BY_DIR.get(manifests);
  if (!byDir) {
    byDir = new Map();
    for (const manifest of manifests) {
      if (manifest.dir === null) continue;
      byDir.set(manifest.dir, [...(byDir.get(manifest.dir) ?? []), manifest]);
    }
    MANIFESTS_BY_DIR.set(manifests, byDir);
  }
  return byDir.get(projectPath) ?? [];
}

const packagesOf = (session: ProgramSession, projectPath: string): string[] =>
  manifestsOf(session, projectPath).flatMap((m) => m.packages);

const GRADLE_BUILD_FILE = /(?:^|\/)build\.gradle(?:\.kts)?$/;
const GRADLE_CATALOG_FILE = /(?:^|\/)libs\.versions\.toml$/;
const isGradleManifest = (manifest: Manifests[number]): boolean =>
  manifest.ecosystem === 'maven' &&
  (GRADLE_BUILD_FILE.test(manifest.path) ||
    GRADLE_CATALOG_FILE.test(manifest.path));

const joinSubproject = (root: string, member: string): string =>
  root === '.' ? member : `${root}/${member}`;

/**
 * Companion Gradle manifests for `projectPath`:
 * - When `projectPath` is a Gradle root (`settings.gradle(.kts)`), includes
 *   Gradle manifests from its `include`d submodules (excluding `pom.xml`,
 *   un-included directories, and nested separate Gradle roots).
 * - When `projectPath` is an `include`d submodule of an enclosing Gradle root
 *   (e.g. `app/`), includes that root's `libs.versions.toml` catalog.
 */
function gradleBuildManifests(
  session: ProgramSession,
  projectPath: string,
): Manifests {
  const files = getDiscovery(session)?.files;
  const gradleBuilds = files?.gradleBuilds;
  if (!files || !gradleBuilds || gradleBuilds.length === 0) return [];

  const settingsDirs = new Set(
    gradleBuilds.map((b) => b.dir).filter((d): d is string => d !== null),
  );
  const rootBuild = gradleBuilds.find((b) => b.dir === projectPath);
  if (rootBuild) {
    const memberDirs = new Set(
      rootBuild.members
        .map((m) => joinSubproject(projectPath, m))
        .filter((d) => d !== projectPath && !settingsDirs.has(d)),
    );
    if (memberDirs.size === 0) return [];
    return files.manifests.filter(
      (m) => isGradleManifest(m) && m.dir !== null && memberDirs.has(m.dir),
    );
  }

  // Submodule scoped run (e.g. `app/`): pull the enclosing Gradle root's version catalog.
  const parentBuild = gradleBuilds.find((b) => {
    const dir = b.dir;
    return (
      dir !== null &&
      dir !== projectPath &&
      b.members.some((m) => joinSubproject(dir, m) === projectPath)
    );
  });
  if (!parentBuild?.dir) return [];
  return files.manifests.filter(
    (m) =>
      m.ecosystem === 'maven' &&
      m.dir === parentBuild.dir &&
      GRADLE_CATALOG_FILE.test(m.path),
  );
}

/** The PostHog SDKs one project declares, while versioned SDK skills are on. */
export function declaredSdks(
  session: ProgramSession,
  projectPath: string = session.runProject,
): DeclaredSdk[] {
  if (session.frameworkContext[VERSIONED_SDK_SKILLS_ENABLED_KEY] !== true) {
    return [];
  }
  const own = manifestsOf(session, projectPath);
  const companion = gradleBuildManifests(session, projectPath);
  return posthogSdkVersions(
    companion.length > 0 ? [...own, ...companion] : own,
  );
}

function frameworkOf(session: ProgramSession, projectPath: string) {
  const detected = getDiscovery(session)?.detected[projectPath];
  if (isRunProject(session, projectPath)) {
    // The program's own detection wins; a program that runs none reads the scan's.
    return session.integration ?? detected?.framework;
  }
  // A scoped step in a folder discovery detected nothing in keeps what its own prep found.
  if (!detected && projectPath === session.runProject) {
    return session.integration ?? undefined;
  }
  return detected?.framework;
}

/** The workspace that holds the project as its root or as a member, innermost first. */
function workspaceOf(session: ProgramSession, projectPath: string) {
  const workspaces = getDiscovery(session)?.projects.workspaces ?? [];
  return [...workspaces]
    .reverse()
    .find(
      (workspace) =>
        workspace.members.includes(projectPath) ||
        workspace.root === projectPath,
    );
}

/** One scan's MCP server files by project, kept while the scan, its directory and the project list stay the same. */
const MCP_SERVERS = new WeakMap<
  readonly string[],
  { installDir: string; projects: unknown; byProject: Map<string, string[]> }
>();

/** The MCP servers of the run's scan by project: each one, a file or an app's folder, goes to the deepest project that holds it. */
export function scannedMcpServers(
  session: ProgramSession,
): ReadonlyMap<string, readonly string[]> {
  const candidates = session.mcpServerCandidates;
  const discovery = getDiscovery(session);
  // No discovery: the one project is the one the scan read.
  if (!discovery) return new Map([[detectedProjectOf(session), candidates]]);
  const projects = discovery.projects.projects;
  let kept = MCP_SERVERS.get(candidates);
  if (
    !kept ||
    kept.installDir !== session.installDir ||
    kept.projects !== projects
  ) {
    const byProject = new Map<string, string[]>();
    const scanned = detectedProjectOf(session);
    for (const candidate of candidates) {
      const file = path
        .relative(
          discovery.rootDir,
          path.resolve(session.installDir, candidate),
        )
        .split(path.sep)
        .join('/');
      let owner: string | undefined;
      for (const project of projects) {
        // The scan names a server by its file or by its app's folder, which can be the project itself.
        const holds =
          project.path === '.' ||
          file === project.path ||
          file.startsWith(`${project.path}/`);
        if (holds && (!owner || project.path.length > owner.length)) {
          owner = project.path;
        }
      }
      // A file outside every project stays with the project the scan ran in.
      const home =
        owner !== undefined && !file.startsWith('..') ? owner : scanned;
      const fromHome =
        home !== owner || home === '.'
          ? file
          : file.slice(home.length + 1) || '.';
      byProject.set(home, [...(byProject.get(home) ?? []), fromHome]);
    }
    kept = { installDir: session.installDir, projects, byProject };
    MCP_SERVERS.set(candidates, kept);
  }
  return kept.byProject;
}

/** One project's MCP server files: the run's scan, else what an earlier scan left in the discovery. */
function mcpServersOf(
  session: ProgramSession,
  projectPath: string,
): readonly string[] {
  const scanned = scannedMcpServers(session).get(projectPath);
  if (scanned || isRunProject(session, projectPath)) return scanned ?? [];
  return getDiscovery(session)?.detected[projectPath]?.mcpServers ?? [];
}

/** Config-only packages: lint, format, compiler and test presets. */
const TOOLING_NAME =
  /(^|[-_])(eslint|prettier|tsconfig|typescript|stylelint|jest|babel)([-_]|$)|(^|[-_])configs?$|^tooling$/;

/** The first path segment of a workspace's library members. */
const LIBRARY_DIRS = new Set(['packages', 'libs', 'libraries']);

/** Files that make a folder an app a framework runs, not a package that only depends on the framework. */
const APP_ENTRY_FILE =
  /^((next|nuxt|astro|svelte|remix|vite|gatsby|react-router|vue|quasar|solid)\.config\.[cm]?[jt]s|angular\.json|app\.json|manage\.py|artisan|config\.ru)$/;

/** Whether the walk saw an app entry file directly in `projectPath`. Unknown counts as yes, so a missing or cut-short walk changes nothing. */
function hasAppEntryFile(
  session: ProgramSession,
  projectPath: string,
): boolean {
  const walk = getDiscovery(session)?.files;
  // A walk cut short may have missed the file.
  if (!walk || walk.truncated) return true;
  const files = walk.files;
  const prefix = projectPath === '.' ? '' : `${projectPath}/`;
  return files.some(
    (file) =>
      file.startsWith(prefix) &&
      !file.slice(prefix.length).includes('/') &&
      APP_ENTRY_FILE.test(file.slice(prefix.length)),
  );
}

/** The language fallbacks match any manifest of their language, so one alone does not make a package an app. */
const LANGUAGE_FALLBACKS: ReadonlySet<Integration> = new Set([
  Integration.python,
  Integration.ruby,
  Integration.javascript_web,
  Integration.javascriptNode,
]);

/** Whether a framework is a language fallback, which says what a package is written in, not what app it is. */
export function isLanguageFallback(framework: Integration): boolean {
  return LANGUAGE_FALLBACKS.has(framework);
}

/** Every trait, declared once. */
export const TRAITS: { readonly [K in TraitName]: TraitDefinition<K> } = {
  framework: {
    detect: frameworkOf,
    fallback: STATIC,
    matchKey: true,
  },
  frameworkVariant: {
    detect: (session, projectPath) => {
      if (!isRunProject(session, projectPath)) {
        return getDiscovery(session)?.detected[projectPath]?.frameworkVariant;
      }
      return session.integration
        ? FRAMEWORK_REGISTRY[session.integration].metadata.getVariant?.(
            session.frameworkContext,
          )
        : undefined;
    },
    fallback: STATIC,
    matchKey: true,
  },
  callsLlmApi: {
    detect: (session, projectPath) => {
      const calls = isRunProject(session, projectPath)
        ? session.discoveredFeatures.includes(DiscoveredFeature.LLM)
        : manifestsOf(session, projectPath).some((m) =>
            usesLlmSdk(m.ecosystem, m.packages),
          );
      return calls ? 'yes' : undefined;
    },
    fallback: STATIC,
  },
  serverHttpHook: {
    detect: (session, projectPath) => {
      if (isRunProject(session, projectPath)) {
        if (session.discoveredFeatures.includes(DiscoveredFeature.HttpLog)) {
          return 'yes';
        }
        // The run project's scan reads its Worker and middleware files too, so once the walk has read the
        // project, finding no hook is a `no`. Before that, detection has said nothing.
        return manifestsOf(session, projectPath).length > 0 ? 'no' : undefined;
      }
      return manifestsOf(session, projectPath).some(
        (m) => m.ecosystem === 'npm' && usesCloudflareWorkers(m.packages),
      )
        ? 'yes'
        : undefined;
    },
    fallback: STATIC,
  },
  mcpServers: {
    detect: (session, projectPath) =>
      nonEmpty(mcpServersOf(session, projectPath)),
    fallback: STATIC,
  },
  warehouseSources: {
    detect: (session, projectPath) =>
      nonEmpty(
        isRunProject(session, projectPath)
          ? getDetectedWarehouseSources(session).map((s) => s.kind)
          : getDiscovery(session)?.detected[projectPath]?.warehouseSources ??
              [],
      ),
    fallback: STATIC,
  },
  posthogInstalled: {
    detect: (session, projectPath) => {
      // A project marker lists no dependency, so it says nothing either way.
      const manifests = manifestsOf(session, projectPath).filter(
        (manifest) => !MARKER_ECOSYSTEMS.has(manifest.ecosystem),
      );
      if (manifests.length === 0) return undefined;
      return sdksIn(manifests.flatMap((m) => m.packages)).includes(POSTHOG_SDK)
        ? 'yes'
        : 'no';
    },
    fallback: STATIC,
  },
  installedSdks: {
    detect: (session, projectPath) =>
      nonEmpty(sdksIn(packagesOf(session, projectPath))),
    fallback: STATIC,
  },
  emailProviders: {
    detect: (session, projectPath) => {
      const discovery = getDiscovery(session);
      if (!discovery) return undefined;
      return nonEmpty(
        detectedEmailProviders(discovery, projectPath).map(
          (provider) => provider.kind,
        ),
      );
    },
    fallback: STATIC,
  },
  posthogSdks: {
    detect: (session, projectPath) =>
      nonEmpty([
        ...new Set(
          declaredSdks(session, projectPath).map(
            ({ ecosystem, name, version }) =>
              `${ecosystem}:${name.toLowerCase()}@${version.split('.')[0]}`,
          ),
        ),
      ]),
    fallback: STATIC,
    matchKey: true,
  },
  projectRole: {
    detect: (session, projectPath) => {
      const framework = frameworkOf(session, projectPath);
      const workspace = workspaceOf(session, projectPath);
      const fromRoot =
        workspace && workspace.root !== projectPath
          ? path.posix.relative(workspace.root, projectPath)
          : '';
      const inLibraryDir = LIBRARY_DIRS.has(fromRoot.split('/')[0]);
      if (framework && !LANGUAGE_FALLBACKS.has(framework)) {
        // A shared package that depends on a framework is a library until it holds what runs an app.
        return inLibraryDir && !hasAppEntryFile(session, projectPath)
          ? 'library'
          : 'app';
      }
      if (TOOLING_NAME.test(path.posix.basename(projectPath))) return 'tooling';
      if (inLibraryDir) return 'library';
      return framework ? 'app' : undefined;
    },
    fallback: STATIC,
  },
  workspaceRoot: {
    detect: (session, projectPath) => workspaceOf(session, projectPath)?.root,
    fallback: STATIC,
  },
  webFrontend: {
    detect: (session, projectPath) => {
      const framework = frameworkOf(session, projectPath);
      return framework && FRAMEWORK_REGISTRY[framework].metadata.webFrontend
        ? 'yes'
        : undefined;
    },
    fallback: STATIC,
  },
  mainApp: {
    // No static detector: only a model source or the person names the main app.
    detect: () => undefined,
    fallback: ['agentic', 'decisions'],
  },
};

/** Every trait name, in registry order. */
export const TRAIT_NAMES = Object.keys(TRAITS) as TraitName[];
