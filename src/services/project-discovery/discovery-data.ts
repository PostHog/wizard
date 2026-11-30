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

/** Who picked the project: the person on the picker, a caller's `--project`, the app a cloud run asked, or nobody. */
export type PickedBy = 'person' | 'caller' | 'default' | 'app';

/** The pick a run made from its project selection. */
export type ProjectPick = {
  programId: string;
  projectSelection: ProjectSelection;
  /** The project the run works in. */
  selected: string;
  pickedBy: PickedBy;
};

const toOption = (project: ProjectOption): ProjectOptionData => ({
  path: project.path,
  framework: project.framework ?? null,
  framework_name: project.frameworkName ?? null,
  eligible: project.eligible,
  exclusion_reason: project.eligible ? null : project.exclusionReason ?? null,
  is_main_app: project.isMainApp,
});

/** A selection's projects as PostHog reads them, at most {@link MAX_DISCOVERY_PROJECTS}, with `lead` first. */
export function projectOptionsData(
  projectSelection: ProjectSelection,
  lead: string,
): ProjectOptionData[] {
  return capped(projectSelection.projects, lead, MAX_DISCOVERY_PROJECTS).map(
    toOption,
  );
}

/** The first `limit` of `items`, with `first` among them: the project a run works in is never the one dropped. */
function capped<T extends { path: string }>(
  items: readonly T[],
  first: string | undefined,
  limit: number,
): T[] {
  const sendable = items.filter(
    (item) => item.path.length <= MAX_PROJECT_PATH_LENGTH,
  );
  const lead = sendable.filter((item) => item.path === first);
  const rest = sendable.filter((item) => item.path !== first);
  return [...lead, ...rest].slice(0, limit);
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
 * {@link MAX_DISCOVERY_BYTES}: the sources go first, then projects from the end.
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
    selected,
    MAX_DISCOVERY_PROJECTS,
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
    project_count: all.length,
    projects,
    selection: pick && {
      program_id: pick.programId,
      projects: projectOptionsData(pick.projectSelection, pick.selected),
      default_project: pick.projectSelection.selectedProjectPath,
      selected_project: pick.selected,
      picked_by: pick.pickedBy,
    },
  };
  if (bytesOf(data) <= MAX_DISCOVERY_BYTES) return data;
  // Too large: what each source said goes first, since the settled traits already hold the answer.
  for (const project of data.projects) project.sources = {};
  while (bytesOf(data) > MAX_DISCOVERY_BYTES && data.projects.length > 1) {
    data.projects.pop();
  }
  return data;
}
