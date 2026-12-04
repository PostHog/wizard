/** The program contract: what a program is and what it runs on. Services and programs both import it. */
export {
  DEFAULT_PACKAGE_INSTALLATION,
  PYTHON_PACKAGE_INSTALLATION,
  SPINNER_MESSAGE,
  type FrameworkConfig,
  type SetupQuestion,
} from './framework-config';
export {
  nothingToSetUp,
  ProgramAbort,
  type NothingToSetUpHelp,
} from './program-abort';
export type { ProgramRun } from './program-run';
export type {
  DiscoveryData,
  DiscoveryProjectData,
  DiscoveryReport,
  DiscoveryResult,
  DiscoveryResultProject,
  ProgramSession,
  ProjectOptionData,
} from './program-session';
export type {
  Project,
  Trait,
  TraitClaims,
  TraitName,
  TraitSource,
  Traits,
} from './project-traits';
export type {
  DecisionQuestionKey,
  ProgramConfig,
  ProgramId,
  ProgramReadyContext,
  ProgramRunStep,
  ProjectCandidate,
  ProjectExclusion,
  RankSource,
  SdkFeature,
} from './program-step';
export type { CiRunnerContext, RunnerContext } from './runner-context';
