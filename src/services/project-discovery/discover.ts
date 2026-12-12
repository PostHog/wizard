/**
 * The run's one discovery: what the wizard learns by reading the repo. Every
 * run discovers once, before its program's detection, and every reader reads
 * that result instead of looking on its own, so local suggestions, the
 * warehouse flow, the self-driving prompt and the report all agree. Each
 * program derives its own view from it in `onReady`; discovery writes no
 * program's keys, so a composed run sees only what its own program chose.
 *
 * Discovery always runs; consent only gates reporting (see `report.ts`).
 */

import fs from 'fs';
import path from 'path';
import type { Integration } from '@shared/constants';
import { analytics } from '@utils/analytics';
import { logToFile } from '@utils/debug';
import type {
  ProgramReadyContext,
  ProgramConfig,
} from '@programs/program-contract';
import type { ProgramSession, Project } from '@programs/program-contract';
import { gatherFrameworkContext } from '../detection/context';
import { detectFramework } from '../detection/framework';
import { FRAMEWORK_REGISTRY } from '../frameworks/registry';
import {
  toWarehouseDestinations,
  toWarehouseSources,
} from '../warehouse-sources/detect';
import { loadSourceDetectors } from '../warehouse-sources/registry';
import type {
  DetectedDestination,
  DetectedSource,
  SourceDetector,
} from '../warehouse-sources/types';
import { discoverProjects, type DiscoveredProjects } from './projects';
import {
  catalogScriptHosts,
  discoverTools,
  toolsUnder,
  type DetectedTool,
  type DiscoveredTools,
} from './tools';
import { getTraits } from './traits/store';
import {
  emptyRepoFiles,
  findWorkspaceRoot,
  readScriptHosts,
  walkRepo,
  walkRepoFiles,
  type RepoFiles,
  type RepoWalk,
} from './walk';

/** frameworkContext key holding the run's discovery, every discovered tool included. */
export const DISCOVERY_KEY = 'discovery';

export type Discovery = {
  /** The program whose detection ran discovery. */
  program: string;
  discoveredAt: string;
  /** The directory discovery walked: the workspace root, or the run directory with no workspace. */
  rootDir: string;
  /** The directory the run started in. */
  runDir: string;
  /**
   * The project the run started in, as a path from `rootDir`. A CI run can
   * narrow `installDir` later, so the report fingerprints this project.
   */
  runProject: string;
  /** The walk: tree, manifests, lockfiles, `.env` key names. Local only: never reported. */
  files: RepoFiles;
  tools: DiscoveredTools;
  projects: DiscoveredProjects;
  /**
   * What static detection read in each project, by path. Discovery fills it
   * for every project but the run project. The run project's entry is kept
   * once its program's detection has run, so a run that moves to another
   * project still knows it.
   */
  detected: Record<string, DetectedProject>;
  /** False when framework detection did not reach every project: more than its cap, or past its budget. */
  detectComplete: boolean;
  /** The projects framework detection did not reach. */
  undetected?: readonly string[];
};

/** Static detection in one project, kept apart from the session, which holds the run project's only. */
export type DetectedProject = {
  framework?: Integration;
  frameworkVariant?: string;
  /** The MCP server files a scan found in the project, kept once the run moves to another one. */
  mcpServers?: readonly string[];
  /** The kinds of data source whose signals sit in the project. */
  warehouseSources?: readonly string[];
};

type DiscoveryContext = Pick<
  ProgramReadyContext,
  'session' | 'setFrameworkContext' | 'setProjects'
>;

const FAILED_TOOLS: DiscoveredTools = {
  tools: [],
  complete: false,
  failed: true,
};

type ToolMatch = {
  tools: DiscoveredTools;
  detectors: readonly SourceDetector[];
};

/** The tool match, which needs the catalog download. Never throws: a failure is a `failed` match. */
async function matchTools(
  catalog: Promise<readonly SourceDetector[]>,
  walk: RepoWalk,
): Promise<ToolMatch> {
  const detectors = await catalog;
  // No catalog means discovery could not look, which is not the same as
  // finding nothing. The loader has already reported why.
  if (detectors.length === 0) return { tools: FAILED_TOOLS, detectors };
  try {
    walk.files.scriptHosts = readScriptHosts(
      walk.templates,
      catalogScriptHosts(detectors),
    );
    return { tools: discoverTools(walk.files, detectors), detectors };
  } catch (error) {
    analytics.captureException(
      error instanceof Error ? error : new Error(String(error)),
      { step: 'scanCodebase' },
    );
    return { tools: FAILED_TOOLS, detectors };
  }
}

/** Static detection runs in at most this many projects beside the run project. */
const MAX_DETECTED_PROJECTS = 50;

/** Static detection in the other projects gets this long in all; a project it has not reached stays undetected. */
const DETECT_BUDGET_MS = 5_000;

/** Static detection reads this many projects at once, so a lapsed budget leaves at most this many still running. */
const DETECT_CONCURRENCY = 4;

/** The framework of one project directory, with its variant when its config reads one. */
async function detectFrameworkIn(dir: string): Promise<DetectedProject> {
  const framework = await detectFramework(dir);
  if (!framework) return {};
  const { metadata } = FRAMEWORK_REGISTRY[framework];
  if (!metadata.getVariant) return { framework };
  const context = await gatherFrameworkContext(FRAMEWORK_REGISTRY[framework], {
    installDir: dir,
    ci: true,
    debug: false,
    benchmark: false,
    yaraReport: false,
  });
  const frameworkVariant = metadata.getVariant(context);
  return { framework, ...(frameworkVariant && { frameworkVariant }) };
}

/** Each project's tools: those with a signal at or below it. A project with none has no entry. */
export function toolsByProject(
  tools: readonly DetectedTool[],
  projects: readonly Project[],
): Map<string, DetectedTool[]> {
  const byProject = new Map<string, DetectedTool[]>();
  for (const project of projects) {
    const own = toolsUnder(tools, project.path);
    if (own.length > 0) byProject.set(project.path, own);
  }
  return byProject;
}

/**
 * Run `detect` for each project, at most {@link DETECT_CONCURRENCY} at a time,
 * and start none once `deadline` has passed. A project it did not reach stays
 * undetected.
 */
async function detectWithin(
  projectPaths: readonly string[],
  deadline: number,
  detect: (projectPath: string) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < projectPaths.length && Date.now() < deadline) {
      const projectPath = projectPaths[next];
      next += 1;
      await detect(projectPath);
    }
  };
  await Promise.all(Array.from({ length: DETECT_CONCURRENCY }, worker));
}

/** Static detection in every project: its framework, and beside the run project the sources among its tools. `complete` is false when a project was not reached. */
async function detectProjects(
  rootDir: string,
  runProject: string,
  projects: readonly Project[],
  match: ToolMatch,
): Promise<{
  detected: Record<string, DetectedProject>;
  complete: boolean;
  undetected: string[];
}> {
  const detected: Record<string, DetectedProject> = {};
  const candidates = projects.filter((project) => project.path !== runProject);
  const others = candidates.slice(0, MAX_DETECTED_PROJECTS);
  const reached = new Set<string>();
  // The run project goes first: a program that detects no framework still learns whether it started in an app.
  const frameworks = detectWithin(
    [runProject, ...others.map((project) => project.path)],
    Date.now() + DETECT_BUDGET_MS,
    async (projectPath) => {
      detected[projectPath] = await detectFrameworkIn(
        path.resolve(rootDir, projectPath),
      );
      reached.add(projectPath);
    },
  ).catch((error) => {
    logToFile(`[discovery] framework detection failed: ${String(error)}`);
  });
  // The timer covers a detection that hangs; the deadline stops new ones.
  await Promise.race([
    frameworks,
    new Promise((resolve) => setTimeout(resolve, DETECT_BUDGET_MS).unref()),
  ]);
  // Read before the tools add entries: a project with tools was not thereby detected.
  const undetected = candidates
    .filter((project) => !reached.has(project.path))
    .map((project) => project.path);
  const complete = undetected.length === 0;
  for (const [projectPath, tools] of toolsByProject(
    match.tools.tools,
    others,
  )) {
    const sources = toWarehouseSources(tools, match.detectors);
    if (sources.length === 0) continue;
    detected[projectPath] = {
      ...detected[projectPath],
      warehouseSources: sources.map((source) => source.kind),
    };
  }
  // A snapshot: detection past its budget writes to a copy nobody reads.
  return { detected: { ...detected }, complete, undetected };
}

/** `read()`, or `fallback()` when it throws, so discovery stays best-effort. */
function guarded<T>(step: string, read: () => T, fallback: () => T): T {
  try {
    return read();
  } catch (error) {
    analytics.captureException(
      error instanceof Error ? error : new Error(String(error)),
      { step },
    );
    return fallback();
  }
}

/** A walk that found nothing and says it is not complete, for a walk that threw. */
function failedWalk(dir: string): RepoWalk {
  return {
    files: { ...emptyRepoFiles(dir), complete: false },
    templates: [],
    durationMs: 0,
  };
}

/**
 * Discover once per run. Tools and projects fail apart: projects need only the
 * walk, tools also need the catalog. Best-effort: never throws.
 */
export async function runDiscovery(
  config: Pick<ProgramConfig, 'id'>,
  ctx: DiscoveryContext,
): Promise<void> {
  if (getDiscovery(ctx.session)) return;
  // Started first, so the download overlaps the walk.
  const catalog = loadCatalog(ctx.session);
  await discover(config, ctx, ctx.session.installDir, catalog);
}

/** The catalog download. Never rejects: no catalog is an empty one. */
function loadCatalog(
  session: ProgramSession,
): Promise<readonly SourceDetector[]> {
  return loadSourceDetectors(session.baseUrl).catch(
    (): readonly SourceDetector[] => [],
  );
}

async function discover(
  config: Pick<ProgramConfig, 'id'>,
  ctx: DiscoveryContext,
  runDir: string,
  catalog: Promise<readonly SourceDetector[]>,
): Promise<void> {
  // A workspace root that cannot be read leaves the run directory as the root.
  const atRunDir = () => ({ rootDir: runDir, runProject: '.' });
  const { rootDir, runProject } = guarded(
    'findWorkspaceRoot',
    () => findWorkspaceRoot(runDir),
    atRunDir,
  );
  const walk = guarded(
    'walkRepo',
    () => walkRepoFiles(rootDir, { runProject }),
    () => failedWalk(rootDir),
  );
  const projects = guarded(
    'discoverProjects',
    () => discoverProjects(walk.files, runProject),
    () => discoverProjects(emptyRepoFiles(rootDir), runProject),
  );
  ctx.setProjects(projects.projects, runProject);

  const match = await matchTools(catalog, walk);
  const detection = await detectProjects(
    rootDir,
    runProject,
    projects.projects,
    match,
  );
  ctx.setFrameworkContext(DISCOVERY_KEY, {
    program: config.id,
    discoveredAt: new Date().toISOString(),
    rootDir,
    runDir,
    runProject,
    files: walk.files,
    tools: match.tools,
    projects,
    detected: detection.detected,
    detectComplete: detection.complete,
    undetected: detection.undetected,
  } satisfies Discovery);

  logToFile(
    `[discovery] walked ${walk.files.files.length} file(s) in ${walk.durationMs}ms` +
      ` complete=${String(walk.files.complete)} truncated=${String(
        walk.files.truncated,
      )} detected=${String(detection.complete)}` +
      ` repoType=${projects.repoType} tool=${
        projects.workspaceTool ?? 'none'
      }` +
      ` runProject=${runProject} projects=${projects.projects
        .map((project) => project.path)
        .join(',')}`,
  );
  // The run project's own traits settle later, once its program's detection runs.
  logToFile(
    `[discovery] traits ${JSON.stringify(
      projects.projects
        .filter((project) => project.path !== runProject)
        .slice(0, MAX_DETECTED_PROJECTS)
        .map((project) => ({
          path: project.path,
          traits: getTraits(ctx.session, project.path),
        })),
    )}`,
  );
}

/** `dir` with its links resolved, or as given when it cannot be read. */
function realDir(dir: string): string {
  try {
    return fs.realpathSync(dir);
  } catch {
    return path.resolve(dir);
  }
}

/** The path of `dir` from the discovery root, as a project is named. Undefined before discovery, and for a directory outside the root. */
export function projectPathOf(
  session: Pick<ProgramSession, 'frameworkContext'>,
  dir: string,
): string | undefined {
  const rootDir = getDiscovery(session)?.rootDir;
  if (!rootDir) return undefined;
  // Real paths on both sides: one caller resolves its directory and another reads it through a link.
  const relative = path.relative(realDir(rootDir), realDir(dir));
  if (relative.startsWith('..') || path.isAbsolute(relative)) return undefined;
  return relative === '' ? '.' : relative.split(path.sep).join('/');
}

/** frameworkContext key of a step scoped to another folder: the project its copied detection fields still describe. */
export const DETECTED_PROJECT_KEY = 'detectedProject';

/** The project the session's own detection fields describe: its run project, unless a step was scoped away from it. */
export function detectedProjectOf(
  session: Pick<ProgramSession, 'frameworkContext' | 'runProject'>,
): string {
  const scopedFrom = session.frameworkContext[DETECTED_PROJECT_KEY];
  return typeof scopedFrom === 'string' ? scopedFrom : session.runProject;
}

/**
 * One project's tools, the run project's by default: the tools found at or
 * below it. Every reader takes tools from here, so a sibling project's tools
 * never reach the run's prompts, traits or offers.
 */
export function getTools(
  session: Pick<ProgramSession, 'frameworkContext' | 'runProject'>,
  projectPath: string = session.runProject,
): DetectedTool[] {
  const discovery = getDiscovery(session);
  return discovery ? toolsUnder(discovery.tools.tools, projectPath) : [];
}

/** The warehouse sources discovery found in the run project, for a program that offers them. */
export async function discoveredWarehouseSources(
  session: ProgramSession,
): Promise<DetectedSource[]> {
  const discovery = getDiscovery(session);
  if (!discovery) return [];
  // Resolves at once: discovery already waited for the same download.
  return toWarehouseSources(
    getTools(session),
    await loadSourceDetectors(session.baseUrl),
  );
}

/** The warehouses discovery found in the run project that PostHog can export to. */
export async function discoveredWarehouseDestinations(
  session: ProgramSession,
): Promise<DetectedDestination[]> {
  const discovery = getDiscovery(session);
  if (!discovery) return [];
  return toWarehouseDestinations(
    getTools(session),
    await loadSourceDetectors(session.baseUrl),
  );
}

export function getDiscovery(
  session: Pick<ProgramSession, 'frameworkContext'>,
): Discovery | undefined {
  return session.frameworkContext[DISCOVERY_KEY] as Discovery | undefined;
}

/** frameworkContext key caching a walk of a directory discovery did not walk. Local only: never reported. */
const REPO_FILES_KEY = 'repoFiles';

/** The walk of `session.installDir`: discovery's when it walked that directory, else walked once and cached. */
export function getRepoFiles(
  session: ProgramSession,
  setFrameworkContext?: (key: string, value: unknown) => void,
): RepoFiles {
  const discovered = getDiscovery(session)?.files;
  if (discovered?.dir === session.installDir) return discovered;
  const kept = session.frameworkContext[REPO_FILES_KEY] as
    | RepoFiles
    | undefined;
  if (kept?.dir === session.installDir) return kept;
  const files = guarded(
    'walkRepo',
    () => walkRepo(session.installDir),
    () => failedWalk(session.installDir).files,
  );
  setFrameworkContext?.(REPO_FILES_KEY, files);
  return files;
}
