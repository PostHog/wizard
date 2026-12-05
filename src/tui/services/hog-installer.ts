/** HogInstaller: what the hog install screen calls, so its tests swap in a fake. */
import {
  planHogInstall,
  runHogInstall,
  type HogInstallPlan,
  type HogInstallResult,
} from '@shared/hog-project/hog-install';

export interface HogInstaller {
  /** How to install hog in this project, or null when nothing should be offered. */
  plan(installDir: string): HogInstallPlan | null;
  install(plan: HogInstallPlan, installDir: string): Promise<HogInstallResult>;
}

export function createHogInstaller(): HogInstaller {
  return {
    plan: (installDir) => planHogInstall(installDir),
    install: runHogInstall,
  };
}
