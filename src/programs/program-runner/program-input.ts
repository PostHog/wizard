/** The `runProgram` contract: what a caller passes in, the capabilities it may supply, and what comes back. */
import type { RunOutcome } from '@shared/run-state';
import type { AgentInteraction, AgentProgress, RunResult } from '@agent/types';
import type { SettingsConflict } from '@shared/claude-settings';
import type { WizardReadinessResult } from '@shared/health-checks/readiness';
import type {
  CredentialsProvider,
  ResolvedProgramCredentials,
} from './credentials';
import type { ProgramConfig, ProgramId } from '@programs/program-contract';
import type { ProjectSelection } from '@services/project-discovery';
import type { SessionStore } from '@services/session';
import type { WizardFlagSnapshot } from '@shared/wizard-flags';

/** What one invocation runs on. The caller owns the store; `runProgram` writes the run into it. */
export interface ProgramInput {
  store: SessionStore; // launch values, detection results and run state
  project?: string; // the pair's project, as a path from the workspace root; else the project the run started in
  config?: Partial<ProgramConfig>; // laid over the registered config
  credentials?: ResolvedProgramCredentials; // a login you hold; else the store's, else options.credentials
  runId?: string; // labels the program's own run; generated when absent
  composed?: boolean; // true for a run inside another's: its caller writes the success outro; a failure still records its error outro and the phase, a caller cancel its cancel outro
  wizardFlags?: Record<string, string>; // a flag snapshot; else options.featureFlags
  wizardFlagPayloads?: Record<string, unknown>; // payloads for wizardFlags
  discoveryOnly?: boolean; // stop once the project selection is built and return it as `discovery`: no agent runs and no file changes
}

/** What a run knows once its project selection is built, for a caller that stops there with `discoveryOnly`. */
export type DiscoveryOutcome = {
  /** The selection the run would pick from, or null for a program that picks no project. */
  projectSelection: ProjectSelection | null;
  /** The model source that ranked the projects, or null when none did: the program has no ranking, its flag is off, or the run stopped first. */
  rankedBy: 'decisions' | null;
  /** Why the run would find nothing to set up with nobody to pick, or null when it has a project. */
  nothingToSetUp: { reason: string; message: string } | null;
};

/** A point where the run waits on the host. */
export type ProgramStep =
  // An agent run: a composed sub-run from `runSteps`, or the program's own, `run`.
  | { kind: 'run'; stepId: string; programId: ProgramId }
  // The organization hasn't approved AI processing.
  | { kind: 'ai-approval'; programId: ProgramId; installDir: string }
  // A service the run needs is down.
  | {
      kind: 'service-outage';
      programId: ProgramId;
      installDir: string;
      readiness: WizardReadinessResult;
    }
  // Several projects are eligible: `selectProject` names the one the run works in.
  | {
      kind: 'project-selection';
      programId: ProgramId;
      installDir: string;
      projectSelection: ProjectSelection;
      selectProject: (projectPath: string) => void;
    }
  // A Claude settings file redirects the agent and can't be neutralized; `fix` backs it up and removes it.
  | {
      kind: 'settings-conflict';
      programId: ProgramId;
      installDir: string;
      conflicts: SettingsConflict[];
      fix: () => boolean;
    };

/** The host's decisions, as data in and a yes or no out. */
export interface ProgramWorkflowConnector {
  /** Resolve true to go on: run the step, accept, continue past the outage, or run with the conflict fixed. */
  confirmStep(
    step: ProgramStep,
    context: { signal: AbortSignal },
  ): Promise<boolean>;
  /** An agent run step settled. */
  finishStep?(
    step: Extract<ProgramStep, { kind: 'run' }>,
    result: RunResult,
  ): void;
}

export interface ProgramOptions {
  credentials?: CredentialsProvider; // resolves the login when neither input nor the store has one
  interaction?: AgentInteraction; // answers the agent's questions and notices; absent means no asks
  onProgress?: (progress: ProgramProgress) => void; // every event, copied, in order, never awaited
  workflow?: ProgramWorkflowConnector; // the host's steps; absent runs only the program's own run
  featureFlags?: () => Promise<WizardFlagSnapshot>; // loads flags when input has none
  signal?: AbortSignal; // cancels the run
}

/** One progress event, labelled with the agent run and host step it came from. */
export type ProgramProgress = {
  runId: string;
  stepId?: string;
  event: AgentProgress;
};

/** A progress observer that threw, or an event after its run settled, kept instead of breaking the run. */
export type ProgramDiagnostic = {
  runId: string;
  eventKind: AgentProgress['kind'];
  message: string;
};

export interface ProgramRunOutcome {
  programId: string; // the program that ran
  outcome: RunOutcome; // success, aborted, failed or crashed
  runResults: RunResult[]; // one per agent run, in order
  artifacts: { reportFile?: string }; // where the program's own run writes its report
  failure?: RunResult['failure']; // code and message on any non-success
  discovery?: DiscoveryOutcome; // set by a `discoveryOnly` call that reached the selection
  diagnostics: ProgramDiagnostic[]; // observer failures and late events
}
