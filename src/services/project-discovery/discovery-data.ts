/** What discovery found and what was picked, as the run's row and the discovery report carry it. Built once the project is picked. */

import type {
  DiscoveryData,
  DiscoveryProjectData,
  ProgramSession,
  ProjectOptionData,
} from '@programs/program-contract';
import { getDiscovery } from './discover';
import type { ProjectOption, ProjectSelection } from './project-selection';
import { getProjects, getTraitClaims } from './traits/store';

/** The server's limits, which the wizard applies before it sends. */
export const MAX_DISCOVERY_PROJECTS = 25;
export const MAX_PROJECT_PATH_LENGTH = 512;
export const MAX_DISCOVERY_BYTES = 64 * 1024;
export const MAX_PROJECT_TRAITS = 64;
export const MAX_TRAIT_NAME_LENGTH = 64;
export const MAX_SOURCE_ANSWERS = 8;
/** The entries a list-valued trait keeps when one project alone passes the byte limit. */
const MAX_TRAIT_LIST_ITEMS = 20;

/** Who picked the project: the person on the picker, a caller's `--project`, or nobody. */
export type PickedBy = 'person' | 'caller' | 'default';

/** The pick a run made from its project selection. */
export type ProjectPick = {
  programId: string;
  projectSelection: ProjectSelection;
  /** The project the run works in. */
  selected: string;
  pickedBy: PickedBy;
};

/** One project of a selection, as PostHog reads it. */
export const projectOptionData = (
  project: ProjectOption,
): ProjectOptionData => ({
  path: project.path,
  framework: project.framework ?? null,
  framework_name: project.frameworkName ?? null,
  eligible: project.eligible,
  exclusion_reason: project.eligible ? null : project.exclusionReason ?? null,
  is_main_app: project.isMainApp,
});

/** A selection's projects under the cap, at most {@link MAX_DISCOVERY_PROJECTS}: `lead` first, then the project the run started in, then the eligible ones. */
export function cappedProjectOptions(
  projectSelection: ProjectSelection,
  lead: string,
): ProjectOption[] {
  const start = projectSelection.projects.find(
    (project) => project.isRunProject,
  )?.path;
  return capped(
    projectSelection.projects,
    [lead, start],
    MAX_DISCOVERY_PROJECTS,
    rankOf(projectSelection),
  );
}

/** A selection's projects as PostHog reads them, under the same cap. */
export function projectOptionsData(
  projectSelection: ProjectSelection,
  lead: string,
): ProjectOptionData[] {
  return cappedProjectOptions(projectSelection, lead).map(projectOptionData);
}

/** A project's place under the cap: the main app first, so a person sees why it is or is not the default, then eligible ones, then the ones still pickable, then the rest. */
function rankOf(
  projectSelection: ProjectSelection | undefined,
): (projectPath: string) => number {
  const ranks = new Map(
    (projectSelection?.projects ?? []).map((project) => [
      project.path,
      project.isMainApp ? -1 : project.eligible ? 0 : project.pickable ? 1 : 2,
    ]),
  );
  return (projectPath) => ranks.get(projectPath) ?? 2;
}

/** The first `limit` of `items` in `rank` order, with `leads` ahead of them in their order: the project a run works in and the one it started in are never dropped, and an eligible one goes last. */
function capped<T extends { path: string }>(
  items: readonly T[],
  leads: readonly (string | undefined)[],
  limit: number,
  rank: (projectPath: string) => number,
): T[] {
  const sendable = items.filter(
    (item) => item.path.length <= MAX_PROJECT_PATH_LENGTH,
  );
  const first = [...new Set(leads)].flatMap((lead) =>
    sendable.filter((item) => item.path === lead),
  );
  // A stable sort, so each rank keeps its scan order.
  const rest = sendable
    .filter((item) => !first.includes(item))
    .sort((a, b) => rank(a.path) - rank(b.path));
  return [...first, ...rest].slice(0, limit);
}

/** At most {@link MAX_PROJECT_TRAITS} entries, each under a name the server takes. */
function cappedTraits<T>(
  entries: readonly (readonly [string, T])[],
): [string, T][] {
  return entries
    .filter(([name]) => name.length <= MAX_TRAIT_NAME_LENGTH)
    .slice(0, MAX_PROJECT_TRAITS)
    .map(([name, value]) => [name, value]);
}

const bytesOf = (data: DiscoveryData): number =>
  Buffer.byteLength(JSON.stringify(data), 'utf8');

/**
 * The discovery data of a run: the repo, at most {@link MAX_DISCOVERY_PROJECTS}
 * projects with their settled traits and what each source said, and the
 * selection with its pick. `pick` is null for a program that picks no project.
 * A project carries at most {@link MAX_PROJECT_TRAITS} traits and
 * {@link MAX_SOURCE_ANSWERS} answers a trait. The whole stays under
 * {@link MAX_DISCOVERY_BYTES}: the sources go first, then projects from the
 * end, then the long lists and at last every trait of the one project left.
 */
export function buildDiscoveryData(
  session: ProgramSession,
  pick: ProjectPick | null,
): DiscoveryData {
  const discovery = getDiscovery(session);
  const all = getProjects(session);
  const selected = pick?.selected ?? session.runProject;
  const projects: DiscoveryProjectData[] = capped(
    all,
    [selected],
    MAX_DISCOVERY_PROJECTS,
    rankOf(pick?.projectSelection),
  ).map((project) => ({
    path: project.path,
    traits: Object.fromEntries(cappedTraits(Object.entries(project.traits))),
    sources: Object.fromEntries(
      cappedTraits(Object.entries(getTraitClaims(session, project.path))).map(
        ([trait, claims]) => [
          trait,
          claims.slice(0, MAX_SOURCE_ANSWERS).map((claim) => ({
            source: claim.source,
            value: claim.value,
            ...(claim.confidence !== undefined && {
              confidence: claim.confidence,
            }),
          })),
        ],
      ),
    ),
    unsettled: [...(project.unsettled ?? [])],
  }));
  const data: DiscoveryData = {
    repo_type: discovery?.projects.repoType ?? 'single',
    workspace_tool: discovery?.projects.workspaceTool ?? null,
    // The walk hit no cap and framework detection reached every project.
    complete:
      (discovery?.projects.complete ?? true) &&
      (discovery?.detectComplete ?? true),
    app_count: all.length,
    apps: projects,
    selection: pick && {
      program_id: pick.programId,
      apps: projectOptionsData(pick.projectSelection, pick.selected),
      default_app: pick.projectSelection.selectedProjectPath,
      selected_app: pick.selected,
      picked_by: pick.pickedBy,
    },
  };
  if (bytesOf(data) <= MAX_DISCOVERY_BYTES) return data;
  // Too large: what each source said goes first, since the settled traits already hold the answer.
  for (const project of data.apps) project.sources = {};
  while (bytesOf(data) > MAX_DISCOVERY_BYTES && data.apps.length > 1) {
    data.apps.pop();
  }
  // One project can pass the limit alone, such as one with hundreds of MCP server files.
  const [last] = data.apps;
  if (last && bytesOf(data) > MAX_DISCOVERY_BYTES) {
    last.traits = Object.fromEntries(
      Object.entries(last.traits).map(([name, value]) => [
        name,
        Array.isArray(value) ? value.slice(0, MAX_TRAIT_LIST_ITEMS) : value,
      ]),
    );
  }
  if (last && bytesOf(data) > MAX_DISCOVERY_BYTES) last.traits = {};
  return data;
}
