/** What a run knows once its project selection is built, as `--discovery-only` prints it for a caller that starts the run afterwards. */

import { VERSION } from '@shared/version';
import type {
  DiscoveryResult,
  ProgramSession,
  ProjectExclusion,
} from '@programs/program-contract';
import { getDiscovery } from './discover';
import { cappedProjectOptions, projectOptionData } from './discovery-data';
import {
  hasMultipleEligibleProjects,
  type ProjectSelection,
} from './project-selection';
import { getProjects } from './traits/store';

/** The discovery result of one program: the repo, the selection under the discovery cap with its default first, and why a run would find nothing to set up. */
export function buildDiscoveryResult(
  session: ProgramSession,
  programId: string,
  outcome: {
    /** Null for a program that picks no project. */
    projectSelection: ProjectSelection | null;
    /** A project the caller named, such as `--project`: there is then no choice to make. */
    requestedProjectPath?: string;
    rankedBy: 'decisions' | null;
    nothingToSetUp:
      | (Pick<ProjectExclusion, 'reason'> & { message: string })
      | null;
  },
): DiscoveryResult {
  const discovery = getDiscovery(session);
  const { projectSelection } = outcome;
  return {
    program_id: programId,
    wizard_version: VERSION,
    run_project: session.runProject,
    repo_type: discovery?.projects.repoType ?? 'single',
    workspace_tool: discovery?.projects.workspaceTool ?? null,
    complete:
      (discovery?.projects.complete ?? true) &&
      (discovery?.detectComplete ?? true),
    project_count: getProjects(session).length,
    ranked_by: outcome.rankedBy,
    selection: projectSelection && {
      projects: cappedProjectOptions(
        projectSelection,
        projectSelection.selectedProjectPath,
      ).map((project) => ({
        ...projectOptionData(project),
        pickable: project.pickable === true,
        exclusion_label: project.eligible
          ? null
          : project.exclusionLabel ?? null,
        is_run_project: project.isRunProject === true,
      })),
      default_project: projectSelection.selectedProjectPath,
      has_choice:
        outcome.requestedProjectPath === undefined &&
        hasMultipleEligibleProjects(session, projectSelection),
    },
    nothing_to_set_up: outcome.nothingToSetUp && {
      reason: outcome.nothingToSetUp.reason,
      message: outcome.nothingToSetUp.message,
    },
  };
}
