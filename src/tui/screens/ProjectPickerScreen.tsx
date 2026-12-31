/**
 * ProjectPickerScreen: after login, lists the repo's projects and lets the person pick
 * the one the run works in. The folder the run started in is always the first
 * row and always pickable, whatever its reason. The cursor starts on the
 * run's default, so Enter keeps it. A project left out on a guess stays
 * pickable below the eligible ones, with its reason. Any other project that
 * is not eligible stays listed, greyed, with the reason its program gives.
 */

import { Box, Text } from '@tui/ink';
import { useSyncExternalStore } from 'react';
import type { ProjectOption } from '@programs/types';
import type { WizardStore } from '@tui/store';
import {
  LoadingBox,
  PickerMenu,
  type PickerOption,
} from '@tui/primitives/index';
import { Colors, Icons } from '@tui/styles';

interface ProjectPickerScreenProps {
  store: WizardStore;
}

/** The project's path from the repo root, written as a relative path. */
const where = (project: ProjectOption): string =>
  project.path === '.' ? './' : `./${project.path}`;

/** One project as a picker row: its path, its framework, and why the program leaves it out. */
export function pickerOption(
  project: ProjectOption,
  selectedProjectPath: string,
): PickerOption<string> {
  const isSelected = project.path === selectedProjectPath;
  const hints = [
    // The root's reason already names it when it is listed as a workspace root.
    project.path === '.' && project.exclusionReason !== 'workspace-root'
      ? 'repo root'
      : undefined,
    project.frameworkName,
    project.isMainApp ? 'main app' : undefined,
    project.exclusionLabel,
    // The folder the person ran the wizard in stays theirs to pick.
    project.isRunProject ? 'where you started' : undefined,
  ].filter((hint): hint is string => hint !== undefined);
  const canPick =
    project.eligible || project.pickable === true || project.isRunProject;
  return {
    label: where(project),
    value: project.path,
    hint: hints.join(` ${Icons.bullet} `) || undefined,
    disabled: !canPick,
    // Every row a person can pick carries a diamond: filled for the run's default, open for the rest.
    icon: canPick
      ? { glyph: isSelected ? Icons.diamond : Icons.diamondOpen }
      : undefined,
  };
}

/** The picker's rows: the folder the run started in, then the selected project when it is eligible, then the other eligible ones, then the ones still pickable, then the rest. */
export function pickerOptions(
  projects: readonly ProjectOption[],
  selectedProjectPath: string,
): PickerOption<string>[] {
  const rank = (project: ProjectOption): number => {
    if (project.isRunProject) return -1;
    if (!project.eligible) return project.pickable ? 2 : 3;
    return project.path === selectedProjectPath ? 0 : 1;
  };
  return [...projects]
    .sort((a, b) => rank(a) - rank(b))
    .map((project) => pickerOption(project, selectedProjectPath));
}

/** The row the cursor starts on: the run's default when the rule accepts it, else the first project the rule accepts, else the default. */
export function pickerInitialValue(
  projects: readonly ProjectOption[],
  selectedProjectPath: string,
): string {
  const eligible = projects.filter((project) => project.eligible);
  return (
    (
      eligible.find((project) => project.path === selectedProjectPath) ??
      eligible[0]
    )?.path ?? selectedProjectPath
  );
}

export const ProjectPickerScreen = ({ store }: ProjectPickerScreenProps) => {
  useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot(),
  );

  const picker = store.projectSelection;
  if (!picker) return <LoadingBox message="Looking for your projects..." />;
  const { selection } = picker;

  return (
    <Box flexDirection="column">
      <Box flexDirection="column" marginBottom={1}>
        <Text bold color={Colors.accent}>
          {Icons.check} Found{' '}
          {selection.repoType === 'monorepo'
            ? `a ${selection.workspaceTool ?? ''} monorepo`.replace('  ', ' ')
            : 'several projects'}
        </Text>
        {!selection.isDiscoveryComplete && (
          <Text dimColor>
            This repo is large, so some projects were not checked or may be
            missing. To set up one that is not listed, run the wizard in its
            folder.
          </Text>
        )}
      </Box>

      <PickerMenu
        message="Which project should PostHog be set up in?"
        options={pickerOptions(
          selection.projects,
          selection.selectedProjectPath,
        )}
        initialValue={pickerInitialValue(
          selection.projects,
          selection.selectedProjectPath,
        )}
        onSelect={(value) => {
          const projectPath = Array.isArray(value) ? value[0] : value;
          store.confirmProjectPick(projectPath);
        }}
      />
    </Box>
  );
};
