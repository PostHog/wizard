/** Run a registered program on a session store the caller owns. It never exits the process. */
import path from 'path';
import { randomUUID } from 'crypto';
import {
  DEFAULT_BINDING,
  runAgent,
  RunOutcome,
  usesAnthropicHarness,
  WIZARD_TOOL_NAMES,
} from '@agent';
import { hogInstallRefused } from '@shared/hog-install';
import type {
  AgentProgress,
  AgentRunDefinition,
  RunHooks,
  RunInput,
  RunResult,
} from '@agent/types';
import {
  getSkillsBaseUrl,
  WIZARD_VERSIONED_SDK_SKILLS_FLAG_KEY,
  type Integration,
} from '@shared/constants';
import { listSkillFolders, removeRunSkills } from '@shared/skill-install';
import { classifyRunFailure, ErrorCodes, type ErrorCode } from '@shared/errors';
import {
  preflightClaudeSettings,
  unfixableSettingsMessage,
  restoreClaudeSettings,
} from '@shared/claude-settings';
import {
  evaluateWizardReadiness,
  getBlockingServiceKeys,
  SERVICE_LABELS,
  WizardReadiness,
} from '@shared/health-checks/readiness';
import { OutroKind } from '@shared/outro';
import { RunPhase } from '@shared/run-state';
import {
  configureOAuthSession,
  currentCredentials,
} from '@shared/oauth-session';
import { analytics } from '@utils/analytics';
import { registerCleanup } from '@utils/cleanup';
import { logToFile } from '@utils/debug';
import { removeAuditLedger, startAuditLedgerWatcher } from '@programs/audit';
import { FRAMEWORK_REGISTRY } from '@services/frameworks';
import {
  buildProjectSelection,
  getTraits,
  maySendDiscovery,
  picksProject,
  askUserToSelectProject,
  reportDiscovery,
  reportProjectsDiscovered,
  reportProjectsSelected,
  sdkFeatureGaps,
  settleProjects,
  toMatchKeys,
  toTraitKeys,
  type PickedBy,
  type ProjectPick,
  type ProjectSelection,
  VERSIONED_SDK_SKILLS_ENABLED_KEY,
  whyNothingToSetUp,
} from '@services/project-discovery';
import { findProgramConfig, getProgramConfig } from './program-registry';
import { nothingToSetUp, ProgramAbort } from '@programs/program-contract';
import { detectionFailure, detectProgram } from './detect-program';
import {
  rotateCredentials,
  type ResolvedProgramCredentials,
} from './credentials';
import {
  DECISIONS_USE_KEY,
  decisionsUse,
  questionFacts,
  runDecisionsSource,
  type QuestionKey,
  type RankOutcome,
} from '@services/detection/decisions';
import { logIn } from './login';
import { applyAgentProgress, type SessionStore } from '@services/session';
import type { WizardSession } from '@services/session';
import type { ProgramConfig, ProgramRunStep } from '@programs/program-contract';
import type { ProgramRun } from '@programs/program-contract';
import type { ProgramSession } from '@programs/program-contract';
import type {
  CiRunnerContext,
  RunnerContext,
} from '@programs/program-contract';
import type {
  ProgramDiagnostic,
  ProgramInput,
  ProgramOptions,
  ProgramProgress,
  ProgramRunOutcome,
  ProgramStep,
} from './program-input';
import type { WizardFlagSnapshot } from '@shared/wizard-flags';

/** The session's frameworkContext slot holding an orchestrated run's final task outcomes. */
export const TASK_OUTCOMES_KEY = 'orchestrator-task-outcomes';

/** Handed to the caller's capabilities when it supplied no signal. */
const NEVER_ABORTED = new AbortController().signal;

const MAX_DIAGNOSTICS = 10;

/** How long a run that has ended waits for a Decisions comparison call that is still in flight. */
const COMPARISON_GRACE_MS = 3_000;

type Failure = NonNullable<RunResult['failure']>;

/** What a person reads when no project was found and discovery could not check the whole repo. */
const INCOMPLETE_MESSAGE =
  'Could not check the whole repo, and found no project to set up in the part that was checked.\n\n' +
  "Run the wizard from your app's own directory.";

/** Fields that carry functions, class instances or the caller's store; everything else is data. */
const KEPT_BY_REFERENCE = [
  'store',
  'config',
  'credentials',
] as const satisfies readonly (keyof ProgramInput)[];

/** Copy the caller's input, so a later caller write cannot reach the run or its hooks. */
function snapshotProgramInput(input: ProgramInput): ProgramInput {
  const data: Partial<ProgramInput> = { ...input };
  for (const key of KEPT_BY_REFERENCE) delete data[key];
  return { ...input, ...structuredClone(data) };
}

/** One agent run of the invocation: a composed sub-run from `runSteps`, or the program's own. */
type PlannedRun = {
  stepId: string; // the host's step: a `runSteps` key, or `run`
  config: ProgramConfig; // the program whose agent runs
  runStep?: ProgramRunStep; // the run's prep, or the program it composes
  own: boolean; // the program's own run, not a composed one
};

/**
 * Run a registered program: detection, readiness, login, the host's gates,
 * then each agent run in order. Every write lands in `input.store`, and the
 * store ends settled even when the call rejects.
 */
export async function runProgram(
  programId: string,
  callerInput: ProgramInput,
  options: ProgramOptions = {},
): Promise<ProgramRunOutcome> {
  try {
    return await invokeProgram(programId, callerInput, options);
  } catch (error) {
    recordThrown(callerInput.store, error);
    throw error;
  }
}

/** The reason of a nothing-to-set-up stop that names none. */
const SHARED_NOTHING_REASON = 'not-applicable';

async function invokeProgram(
  programId: string,
  callerInput: ProgramInput,
  options: ProgramOptions,
): Promise<ProgramRunOutcome> {
  const input = snapshotProgramInput(callerInput);
  const { store } = input;
  analytics.setProgramTags();
  // An unregistered id runs on input.config alone.
  const config = {
    ...findProgramConfig(programId),
    ...input.config,
    id: programId,
  } as ProgramConfig;
  const signal = options.signal ?? NEVER_ABORTED;
  const runId = input.runId ?? randomUUID();
  const progress = createProgress(options.onProgress);
  const runResults: RunResult[] = [];
  const artifacts: ProgramRunOutcome['artifacts'] = {};

  const settle = (
    outcome: RunOutcome,
    failure?: Failure,
  ): ProgramRunOutcome => {
    // A caller cancel through the signal is not a run failure, so no host shows a failure screen for it.
    if (failure && signal.aborted) recordCancel(store, failure);
    else if (failure) recordFailure(store, failure);
    else recordSuccess(store);
    // Nothing to set up is an ending, not a failure, so it is counted under its own name.
    if (failure?.code === ErrorCodes.DetectNothingToSetUp && !signal.aborted) {
      analytics.wizardCapture('nothing to set up', {
        program_id: programId,
        ...failure.detail,
      });
    }
    // A throwing progress handler is kept as a diagnostic, so log it.
    const diagnostics = progress.diagnostics();
    for (const diagnostic of diagnostics) {
      logToFile(
        `[agent-runner] progress diagnostic (${diagnostic.eventKind} run=${diagnostic.runId}): ${diagnostic.message}`,
      );
    }
    // A discovery-only run that stopped with nothing to set up still carries the selection that says why.
    const stoppedDiscovery =
      input.discoveryOnly && failure?.code === ErrorCodes.DetectNothingToSetUp
        ? {
            projectSelection: picksProject(config)
              ? buildProjectSelection(store.session, config, input.project)
              : null,
            // The run stopped before any model source was asked.
            rankedBy: null,
            nothingToSetUp: {
              reason:
                typeof failure.detail?.reason === 'string'
                  ? failure.detail.reason
                  : SHARED_NOTHING_REASON,
              message: failure.message,
            },
          }
        : undefined;
    return {
      programId,
      outcome,
      runResults,
      artifacts,
      diagnostics,
      ...(failure && { failure }),
      ...(stoppedDiscovery && { discovery: stoppedDiscovery }),
    };
  };
  const fail = (
    message: string,
    code: ErrorCode = ErrorCodes.InternalUnhandled,
  ) => settle(RunOutcome.Failed, { code, message });
  const abort = (message: string) =>
    settle(RunOutcome.Aborted, { code: ErrorCodes.AgentAbort, message });
  const cancelled = () => abort('Run cancelled by the caller.');
  /** A program's decided stop. Nothing to set up ends the run aborted, with its reason and outro; any other stop ends it as `otherwise`. */
  const stopOn = (
    stop: ProgramAbort,
    otherwise: RunOutcome,
  ): ProgramRunOutcome =>
    stop.code === ErrorCodes.DetectNothingToSetUp
      ? settle(RunOutcome.Aborted, {
          code: stop.code,
          message: stop.message,
          detail: stop.detail,
          outroData: stop.outroData,
        })
      : settle(otherwise, { code: stop.code, message: stop.message });
  /**
   * The stop of a run with no project to work in, or null when it has one.
   * With `picked`, a pick the program cannot run in stops the run too.
   * Discovery that could not check the whole repo fails the run instead,
   * since the project to work in may be the part it missed.
   */
  const nothingToWorkIn = (
    projectSelection: ProjectSelection,
    picked?: string,
  ): ProgramRunOutcome | null => {
    const why = whyNothingToSetUp(
      store.session,
      config,
      projectSelection,
      picked,
    );
    if (!why) return null;
    if (!projectSelection.isDiscoveryComplete) {
      return fail(INCOMPLETE_MESSAGE, ErrorCodes.DetectIncomplete);
    }
    return stopOn(nothingToSetUp(why), RunOutcome.Aborted);
  };
  /** The stop of a run that stays where its program stopped it: in a repo with other projects the selection's reason, else the program's own. */
  const stopWhereDetected = (
    stop: ProgramAbort,
    otherwise: RunOutcome,
  ): ProgramRunOutcome => {
    if (stop.code === ErrorCodes.DetectNothingToSetUp && picksProject(config)) {
      const projectSelection = buildProjectSelection(
        store.session,
        config,
        input.project,
      );
      if (projectSelection.projects.length > 1) {
        const nothing = nothingToWorkIn(projectSelection);
        if (nothing) return nothing;
      } else if (!projectSelection.isDiscoveryComplete) {
        return fail(INCOMPLETE_MESSAGE, ErrorCodes.DetectIncomplete);
      }
    }
    return stopOn(stop, otherwise);
  };

  /** What detection found that stops the run: a missing prerequisite is nothing to set up, anything else a failure. */
  const settleDetection = (failure: Failure): ProgramRunOutcome =>
    settle(
      failure.code === ErrorCodes.DetectNothingToSetUp
        ? RunOutcome.Aborted
        : RunOutcome.Failed,
      failure,
    );

  if (signal.aborted) return cancelled();
  if (!config.run)
    return fail(`Program "${programId}" has no run configuration.`);

  /** Await a caller capability; a caller abort wins over its answer. */
  const park = <T>(work: Promise<T>): Promise<T> => parkOn(signal, work);
  // Log lines and the spinner from program code arrive as the program's own run's progress.
  const emit = (event: AgentProgress) => progress.deliver(runId, event);
  const runner = storeRunner(store, emit);
  const login = () =>
    park(
      logIn(programId, store, {
        credentials: input.credentials,
        provider: options.credentials,
        signal,
        completionScopeOptional: config.completionScopeOptional,
      }),
    );

  /**
   * The picker can still move the run: no caller named a project, and the
   * selection has an eligible one other than the project the run started in.
   * What stops the run in that first project then waits for the pick, so a
   * workspace root with no framework of its own still reaches the picker.
   */
  const mayMove = (): boolean =>
    picksProject(config) &&
    input.project === undefined &&
    buildProjectSelection(store.session, config).projects.some(
      (project) =>
        project.eligible && project.path !== store.session.runProject,
    );
  /** What stopped the run in the project it started in, kept while the picker can move it. */
  let stopped: (() => ProgramRunOutcome) | null = null;

  try {
    // A pair's project the store is not scoped to yet needs its own detection.
    if (
      !store.session.detectionComplete ||
      (input.project !== undefined &&
        input.project !== store.session.runProject)
    ) {
      await detectProgram(
        config,
        store,
        {
          log: runner.log,
          authenticate: async () => {
            await login();
          },
          onProgress: emit,
        } satisfies CiRunnerContext,
        input.project,
      );
    }
  } catch (error) {
    // A decided stop ends the run cancelled, as main's wizardAbort({ code, message }) did.
    if (error instanceof ProgramAbort) {
      const stop = () => stopWhereDetected(error, RunOutcome.Aborted);
      if (!mayMove()) return stop();
      stopped = stop;
    } else if (signal.aborted) return cancelled();
    else {
      // A crash keeps its error, so the host reports its stack.
      const { code, message } = classifyRunFailure(error);
      return settle(RunOutcome.Crashed, {
        code,
        message,
        error: error instanceof Error ? error : new Error(message),
      });
    }
  }
  const blocked = stopped ? null : detectionFailure(config, store.session);
  if (blocked) {
    const stop = () => settleDetection(blocked);
    if (!mayMove()) return stop();
    stopped = stop;
  }
  // A program no model source ranks for has its answer before login: no project is eligible.
  if (
    !stopped &&
    !input.discoveryOnly &&
    picksProject(config) &&
    !config.rankWith?.includes('decisions')
  ) {
    const nothing = nothingToWorkIn(
      buildProjectSelection(store.session, config, input.project),
    );
    if (nothing) return nothing;
  }
  // The run is one (program, project) pair: its skills resolve for its own project.
  const pair = {
    program: programId,
    project: { path: store.session.runProject },
  };
  logToFile(
    `[agent-runner] pair program=${pair.program} project=${
      pair.project.path
    } applies=${String(
      config.appliesTo?.(getTraits(store.session, pair.project.path)) ?? true,
    )}`,
  );

  // Started before the run resolves: an audit seeds the ledger from inside its recipe.
  const installDir = store.session.installDir;
  // A discovery-only run changes no file, and the ledger is one.
  const ledgerFile = input.discoveryOnly ? undefined : config.auditLedgerFile;
  let ledgerDir = installDir;
  let ledger = ledgerFile
    ? startAuditLedgerWatcher(ledgerDir, ledgerFile, runner)
    : null;
  let ledgerReleased = false;
  const releaseLedger = () => {
    if (ledgerReleased || !ledgerFile) return;
    ledgerReleased = true;
    // Read a last write the watch debounce hasn't picked up before stopping.
    ledger?.refresh();
    ledger?.stop();
    removeAuditLedger(ledgerDir, ledgerFile);
  };
  /** The ledger follows a run the pick moved: the old directory's is removed and the new one's is watched. */
  const moveLedger = (dir: string): void => {
    if (!ledgerFile) return;
    releaseLedger();
    ledgerDir = dir;
    ledger = startAuditLedgerWatcher(ledgerDir, ledgerFile, runner);
    ledgerReleased = false;
  };
  const unregisterLedger = ledger ? registerCleanup(releaseLedger) : undefined;
  let plainSettings: { backedUp: boolean } | undefined;
  /** A Decisions call that runs beside the agent run, for comparison only. */
  let comparing: Promise<unknown> | undefined;
  try {
    let run: ProgramRun | undefined;
    /** The run is resolved: tag the analytics, name the skill and report the start, once. */
    const started = (resolved: ProgramRun, report: boolean): void => {
      analytics.setProgramTags(resolved.analyticsTags);
      store.setSkillId(resolved.skillId ?? resolved.integrationLabel);
      if (!report) return;
      analytics.wizardCapture('agent started', {
        integration: resolved.integrationLabel,
        program_id: programId,
        skill_id: resolved.skillId ?? null,
      });
    };
    // A discovery-only run starts no agent, so it resolves no run.
    if (!stopped && !input.discoveryOnly) {
      try {
        run = await resolveRun(config, store, runner);
      } catch (error) {
        if (!(error instanceof ProgramAbort)) throw error;
        const stop = () => stopWhereDetected(error, RunOutcome.Failed);
        if (!mayMove()) return stop();
        stopped = stop;
      }
    }

    const plannedRuns = planRuns(config, options);
    const outage = await checkReadiness(programId, config, store, {
      workflow: options.workflow,
      park,
      signal,
      emit,
    });
    if (outage) return settle(RunOutcome.Failed, outage);

    // A run whose start waits for the pick reports it once the pick resolves it.
    const reportedStart = run !== undefined;
    if (run) started(run, true);

    // Everything before the first agent run: a rejection fails the run, unless the caller aborted.
    let credentials: ResolvedProgramCredentials;
    let flags: WizardFlagSnapshot = {
      flags: { ...input.wizardFlags },
      payloads: { ...input.wizardFlagPayloads },
    };
    try {
      // Pre-login Claude settings preflight runs only when a plain planned step resolves to the Anthropic harness. Prepared or composed steps check after prep.
      if (
        !input.discoveryOnly &&
        plannedRuns.some(
          (planned) =>
            !planned.runStep && plannedUsesAnthropic(planned, store.session),
        )
      ) {
        const settings = await checkSettingsConflicts(programId, installDir, {
          workflow: options.workflow,
          park,
          signal,
        });
        if ('failure' in settings) {
          return settle(RunOutcome.Failed, settings.failure);
        }
        plainSettings = settings;
      }
      credentials = await login();
      // The run that follows a discovery-only one sends the report.
      if (!input.discoveryOnly) reportDiscovery(store);
      if (needsAiApproval(store.session, credentials)) {
        if (!options.workflow) {
          return fail(
            'AI processing approval is required before this program can run.',
          );
        }
        const approved = await park(
          options.workflow.confirmStep(
            { kind: 'ai-approval', programId, installDir },
            { signal },
          ),
        );
        if (!approved) return abort('AI processing approval declined.');
      }
      if (!input.wizardFlags && options.featureFlags) {
        flags = await park(options.featureFlags());
      }
      const gate = config.rolloutGate;
      if (gate && flags.flags[gate.flagKey] !== 'true') {
        return fail(gate.unavailableMessage, ErrorCodes.CliFlagUnavailable);
      }
    } catch (error) {
      if (signal.aborted) return cancelled();
      if (error instanceof ProgramAbort) return fail(error.message, error.code);
      return fail(error instanceof Error ? error.message : String(error));
    }

    // Logged in, AI approved and flags known: Decisions answers for a program that ranks with it, when its flag allows.
    const use = config.rankWith?.includes('decisions')
      ? decisionsUse(flags.flags)
      : 'off';
    // Every Decisions request reads this, so `off` stops them all.
    store.setFrameworkContext(DECISIONS_USE_KEY, use);
    const versionedSdkSkills =
      flags.flags[WIZARD_VERSIONED_SDK_SKILLS_FLAG_KEY] === 'true';
    store.setFrameworkContext(
      VERSIONED_SDK_SKILLS_ENABLED_KEY,
      versionedSdkSkills,
    );
    if (versionedSdkSkills) settleProjects(store.readyContext());
    // The answers become traits only when the flag says so.
    const decisionsAsTraits = use === 'traits';
    /** How the Decisions ranking ended; undefined until it is asked. */
    let ranked: RankOutcome | undefined;
    /** One Decisions call about the project the run works in now. */
    const askDecisions = (rankProjects: boolean) =>
      runDecisionsSource(decisionKeys(config, plannedRuns), {
        session: store.session,
        setFrameworkContext: (key, value) =>
          store.setFrameworkContext(key, value),
        programId,
        ...(decisionsAsTraits && { sink: store.readyContext() }),
        rankProjects,
        onRanked: (outcome) => {
          ranked = outcome;
        },
      });
    // A comparison waits for the pick, so it describes the project the run works in.
    const compareAfterPick =
      use !== 'off' && !decisionsAsTraits && picksProject(config);
    if (use !== 'off' && !compareAfterPick) {
      // Only a program that picks its project reads a ranking of them.
      const asking = askDecisions(picksProject(config));
      if (decisionsAsTraits) {
        // The run waits for the answers it will read as traits.
        try {
          await park(asking);
        } catch (error) {
          if (signal.aborted) return cancelled();
          logToFile(`[decisions] skipped: ${String(error)}`);
        }
      } else {
        // Otherwise the call runs beside the agent run, and its answers reach only the log.
        comparing = asking;
      }
    }

    // A discovery-only run stops here: every source has answered, and nothing has run or changed.
    if (input.discoveryOnly) {
      const projectSelection = picksProject(config)
        ? buildProjectSelection(store.session, config, input.project)
        : null;
      // The selection reads the ranking, so one built without it would pass for the real one.
      if (projectSelection && decisionsAsTraits && ranked !== 'ranked') {
        // A fixed message: the mint's own text stays out of exception telemetry.
        if (typeof ranked === 'object') {
          return fail(
            "PostHog refused this run's gateway token, so Decisions could not rank the projects of this repo. The log has the mint's reason.",
            ranked.mintRefused,
          );
        }
        return fail(
          'Decisions could not rank the projects of this repo, so the project selection was not built. The log has the cause.',
          ErrorCodes.DetectIncomplete,
        );
      }
      const why =
        projectSelection &&
        whyNothingToSetUp(
          store.session,
          config,
          projectSelection,
          input.project,
        );
      // As in a run: a repo discovery could not check in full may hold the project it missed.
      if (why && !projectSelection.isDiscoveryComplete) {
        return fail(INCOMPLETE_MESSAGE, ErrorCodes.DetectIncomplete);
      }
      return {
        programId,
        outcome: RunOutcome.Success,
        runResults,
        artifacts,
        diagnostics: progress.diagnostics(),
        discovery: {
          projectSelection,
          rankedBy: projectSelection && decisionsAsTraits ? 'decisions' : null,
          nothingToSetUp: why && {
            reason: why.reason,
            message: nothingToSetUp(why).message,
          },
        },
      };
    }

    /** The pick the run made, for a program that picks its project. */
    let projectPick: ProjectPick | null = null;
    // One project per run: the host picks among the projects the program is offered.
    if (picksProject(config)) {
      const ciRunner = {
        log: runner.log,
        authenticate: async () => {
          await login();
        },
        onProgress: emit,
      } satisfies CiRunnerContext;
      try {
        const pick = await park(
          pickProject(config, store, {
            requestedProjectPath: input.project,
            workflow: options.workflow,
            signal,
          }),
        );
        if (pick === null) return abort('Project selection cancelled.');
        // Every source has answered: no project is eligible, or the pick is one the program cannot run in.
        // A default is no one's choice, so only a person's or a caller's pick is read as one.
        const nothing = nothingToWorkIn(
          pick.projectSelection,
          pick.pickedBy === 'default' ? undefined : pick.selected,
        );
        if (nothing) {
          // No project was picked, so the report goes out without a selection.
          reportDiscovery(store, null);
          return nothing;
        }
        projectPick = pick;
        const target = pick.selected;
        // Nobody picked and the run leaves where it started: say where it works.
        if (
          pick.pickedBy === 'default' &&
          target !== store.session.runProject
        ) {
          runner.log.info(
            `Working in ./${target}. Pass --project to work in another project.`,
          );
        }
        // A pick elsewhere moves the run.
        if (target !== store.session.runProject) {
          // The settings were checked for the directory the run started in.
          if (plainSettings?.backedUp) restoreClaudeSettings(installDir);
          plainSettings = undefined;
          // What stopped the run where it was first detected no longer applies.
          stopped = null;
          await detectProgram(config, store, ciRunner, target);
          moveLedger(store.session.installDir);
          const unmet = detectionFailure(config, store.session);
          if (unmet) return settleDetection(unmet);
          run = await resolveRun(config, store, runner);
          started(run, !reportedStart);
          pair.project.path = target;
          // The questions were asked of the project the run started in; the pair's project gets its own answers.
          if (decisionsAsTraits) await park(askDecisions(false));
        }
      } catch (error) {
        if (signal.aborted) return cancelled();
        if (error instanceof ProgramAbort) {
          return stopOn(error, RunOutcome.Failed);
        }
        throw error;
      }
    }

    // The project is settled and its detection has run: the report and the run's row take the discovery data.
    reportDiscovery(store, projectPick);

    // The run stayed in the project it started in, so what stopped it there stands.
    if (stopped) return stopped();
    if (!run) return fail(`Program "${programId}" resolved no run.`);
    const ownRunDefinition = run;
    // The pick is settled, so the comparison runs beside the agent run for the project it works in.
    if (compareAfterPick) comparing = askDecisions(false);

    // Every rotation of this login, before or during a run, lands in the store.
    configureOAuthSession(credentials.posthog, {
      rotate: (held) => rotateCredentials(held, store.session.baseUrl),
      onRefreshed: (refreshed) => {
        const current = store.session.credentials;
        // A refresh replaces only the token fields; the login keeps its host.
        store.setAccessToken(
          current
            ? {
                ...current,
                accessToken: refreshed.accessToken,
                refreshToken: refreshed.refreshToken,
                expiresAt: refreshed.expiresAt,
              }
            : refreshed,
        );
      },
    });

    /** One agent run in its own directory; a settled outcome when it can't start. */
    const runOne = async (
      planned: PlannedRun,
      ownRun: AgentRunDefinition | undefined,
      checked: { backedUp: boolean } | undefined,
    ): Promise<RunResult | ProgramRunOutcome> => {
      // A prepared run works on its own copy of the session; its writes don't leak into later runs.
      const scoped = planned.runStep
        ? await scopeSession(planned.runStep, store.session, runner)
        : null;
      if (
        scoped?.detectedFrameworkLabel &&
        scoped.detectedFrameworkLabel !== store.session.detectedFrameworkLabel
      ) {
        store.setDetectedFramework(scoped.detectedFrameworkLabel);
      }
      const session = (): WizardSession => scoped ?? store.session;
      const sdkGap = planned.config.sdkFeature
        ? sdkFeatureGaps(session(), [planned.config.sdkFeature]).find(
            (gap) => gap.blocking,
          )
        : undefined;
      if (sdkGap) {
        return settle(RunOutcome.Failed, {
          code: ErrorCodes.DetectSdkTooOld,
          message: sdkGap.message,
        });
      }
      const runDir = session().installDir;
      // A run with prep resolves on the session its prep wrote to, so it reads what the prep found.
      const agentRun =
        ownRun && !(scoped && typeof planned.config.run === 'function')
          ? ownRun
          : await resolveRun(planned.config, store, runner, scoped);
      if (!ownRun) {
        analytics.wizardCapture('agent started', {
          integration: agentRun.integrationLabel,
          program_id: planned.config.id,
          skill_id: agentRun.skillId ?? null,
        });
      }

      const settings =
        checked ??
        (plannedUsesAnthropic(planned, session())
          ? await checkSettingsConflicts(programId, runDir, {
              workflow: options.workflow,
              park,
              signal,
            })
          : { backedUp: false });
      if ('failure' in settings) {
        return settle(RunOutcome.Failed, settings.failure);
      }
      // The skills a run installs are for its agent only; remove them when it ends, however it ends.
      const skillsBefore = listSkillFolders(runDir);
      const removeSkills = () => removeRunSkills(runDir, skillsBefore);
      const unregisterSkills = registerCleanup(removeSkills);
      try {
        // Not parked: a rotation spends the old refresh token, so the new one is kept before a cancel returns.
        const posthog = await currentCredentials(credentials.posthog);
        if (signal.aborted) return cancelled();

        if (planned.own) {
          artifacts.reportFile = path.resolve(runDir, agentRun.reportFile);
        }
        const agentRunId = planned.own ? runId : randomUUID();
        const observer = progress.beginRun(
          agentRunId,
          planned.own ? undefined : planned.stepId,
        );
        const current = session();
        const result = await runAgent(
          {
            programId: planned.config.id,
            run: agentRun,
            composed: planned.own ? input.composed ?? false : true,
            // The agent resolves CLI, then flag, then this binding, and reports the pick.
            routing: {
              binding: planned.config.binding ?? DEFAULT_BINDING,
              overrides: {
                harness: current.harness,
                sequence: current.sequence,
                model: current.model,
              },
            },
            skillsBaseUrl: getSkillsBaseUrl(),
            wizardFlags: { ...flags.flags },
            wizardFlagPayloads: { ...flags.payloads },
            allowedTools: planned.config.allowedTools,
            // On the run's deny list, a refused install holds for every task too, whatever its own allow list says.
            disallowedTools: hogInstallRefused(current)
              ? [
                  ...(planned.config.disallowedTools ?? []),
                  WIZARD_TOOL_NAMES.installHog,
                ]
              : planned.config.disallowedTools,
            // An optional step's tools extend the allowlist; without an allowlist every tool already passes.
            posthogTools: planned.config.posthogTools && [
              ...planned.config.posthogTools,
              ...(planned.config.optionalPosthogTools?.(current) ?? []),
            ],
            deniedPosthogTools: planned.config.deniedPosthogTools,
            refuseTextAsks: planned.config.refuseTextAsks,
            subagentPosthogTools:
              planned.config.subagentPosthogTools?.(current),
            handoffNotebook:
              agentRun.handoffNotebook ?? planned.config.handoffNotebook,
            agentFlow: planned.config.agentFlow,
            accountOwnerContext: planned.config.accountOwnerContext,
            agentPrompts: planned.config.agentPrompts,
            excludedTaskTypes: planned.config.excludedTaskTypes
              ? (runFlags) =>
                  planned.config.excludedTaskTypes!(runFlags, session())
              : undefined,
            seedTasks: planned.config.seedTasks
              ? () => planned.config.seedTasks!(session())
              : undefined,
            matchKeys: () => toMatchKeys(getTraits(session())),
            traitKeys: () => toTraitKeys(getTraits(session())),
            reportDiscoveryTelemetry: () => maySendDiscovery(session()),
            projectFacts:
              planned.config.decisions || planned.config.detectedFacts
                ? () => [
                    ...(planned.config.decisions
                      ? questionFacts(session(), planned.config.decisions)
                      : []),
                    ...(planned.config.detectedFacts?.(
                      flags.flags,
                      session(),
                    ) ?? []),
                  ]
                : undefined,
            hooks: sessionHooks(agentRun, session, (outcomes) => {
              if (scoped) scoped.frameworkContext[TASK_OUTCOMES_KEY] = outcomes;
              else store.setFrameworkContext(TASK_OUTCOMES_KEY, outcomes);
            }),
          },
          {
            installDir: runDir,
            credentials: posthog,
            project: credentials.project,
            apiUser: credentials.apiUser,
            skillId: agentRun.skillId ?? agentRun.integrationLabel,
            integration: current.integration,
            frameworkDocsUrl: frameworkDocsUrl(current),
            flags: runFlags(current),
            host: {
              projectId: current.projectId,
              apiKey: current.apiKey,
              baseUrl: current.baseUrl,
              region: current.region,
            },
          },
          {
            interaction: options.interaction,
            onProgress: (event) =>
              observer.onEvent(event, () => applyAgentProgress(store, event)),
            signal: options.signal,
          },
        );
        observer.finish();
        return result;
      } finally {
        // The run neutralized its directory's settings; put them back whatever happened.
        if (settings.backedUp) restoreClaudeSettings(runDir);
        unregisterSkills();
        removeSkills();
      }
    };

    for (const planned of plannedRuns) {
      const step: Extract<ProgramStep, { kind: 'run' }> = {
        kind: 'run',
        stepId: planned.stepId,
        programId: planned.config.id,
      };
      let result: RunResult | ProgramRunOutcome;
      try {
        if (options.workflow) {
          const go = await park(options.workflow.confirmStep(step, { signal }));
          if (!go) continue;
        }
        result = await runOne(
          planned,
          planned.own ? ownRunDefinition : undefined,
          planned.runStep ? undefined : plainSettings,
        );
      } catch (error) {
        if (signal.aborted) return cancelled();
        if (error instanceof ProgramAbort) {
          return stopOn(error, RunOutcome.Failed);
        }
        throw error;
      }
      if ('programId' in result) return result;
      runResults.push(result);
      options.workflow?.finishStep?.(step, result);
      if (result.outcome !== RunOutcome.Success) {
        return settle(result.outcome, result.failure);
      }
    }
    return settle(RunOutcome.Success);
  } finally {
    // A run that ends before the comparison call does gives it a moment to log.
    if (comparing) {
      await Promise.race([
        comparing,
        new Promise((resolve) =>
          setTimeout(resolve, COMPARISON_GRACE_MS).unref(),
        ),
      ]);
    }
    // A plain run's settings were neutralized before login; put them back if the run never started.
    if (plainSettings?.backedUp) restoreClaudeSettings(installDir);
    releaseLedger();
    unregisterLedger?.();
  }
}

/**
 * The project the run works in. Asks the host when there is a choice. A run
 * with no host to ask takes the selection's default. Reports the list and the
 * pick, and returns the pick with the selection it was made from. Null when
 * the host declined.
 */
async function pickProject(
  config: ProgramConfig,
  store: SessionStore,
  context: {
    requestedProjectPath?: string;
    workflow?: ProgramOptions['workflow'];
    signal: AbortSignal;
  },
): Promise<ProjectPick | null> {
  const { requestedProjectPath, workflow, signal } = context;
  const projectSelection: ProjectSelection = buildProjectSelection(
    store.session,
    config,
    requestedProjectPath,
  );
  let picked = projectSelection.selectedProjectPath;
  let pickedBy: PickedBy =
    requestedProjectPath === undefined ? 'default' : 'caller';
  const asks =
    workflow !== undefined &&
    askUserToSelectProject(
      store.session,
      config,
      projectSelection,
      requestedProjectPath,
    );
  if (asks) {
    const go = await workflow.confirmStep(
      {
        kind: 'project-selection',
        programId: config.id,
        installDir: store.session.installDir,
        projectSelection,
        selectProject: (projectPath) => {
          picked = projectPath;
          pickedBy = 'person';
        },
      },
      { signal },
    );
    if (!go) return null;
  }
  reportProjectsDiscovered(store.session, projectSelection, config.id);
  reportProjectsSelected(
    store.session,
    projectSelection,
    picked,
    config.id,
    pickedBy,
  );
  return {
    programId: config.id,
    projectSelection,
    selected: picked,
    pickedBy,
  };
}

/** The program's own run, and before it every composed sub-run a host workflow can confirm. */
function planRuns(
  config: ProgramConfig,
  options: ProgramOptions,
): PlannedRun[] {
  const own: PlannedRun = { stepId: 'run', config, own: true };
  // Run steps are the host's flow: with no workflow to confirm them, only the program's own run runs.
  if (!options.workflow) return [own];
  const composed: PlannedRun[] = [];
  for (const [stepId, runStep] of Object.entries(config.runSteps ?? {})) {
    if (runStep.runProgramId) {
      composed.push({
        stepId,
        config: getProgramConfig(runStep.runProgramId),
        runStep,
        own: false,
      });
    } else {
      own.stepId = stepId;
      own.runStep = runStep;
    }
  }
  return [...composed, own];
}

/** The question keys of the program, the programs it requires, and its composed runs. */
export function decisionKeys(
  config: ProgramConfig,
  plannedRuns: readonly PlannedRun[],
): QuestionKey[] {
  const seen = new Set<string>();
  const keys = new Set<QuestionKey>();
  const visit = (program: ProgramConfig | undefined) => {
    if (!program || seen.has(program.id)) return;
    seen.add(program.id);
    for (const key of program.decisions ?? []) keys.add(key);
    for (const id of program.requires ?? []) visit(findProgramConfig(id));
  };
  visit(config);
  for (const planned of plannedRuns) visit(planned.config);
  return [...keys];
}

/** A program's run definition. A `run` function writes to the session copy it is handed. */
async function resolveRun(
  config: ProgramConfig,
  store: SessionStore,
  runner: RunnerContext,
  scoped?: WizardSession | null,
): Promise<ProgramRun> {
  const run = config.run;
  if (!run) {
    throw new ProgramAbort({
      code: ErrorCodes.InternalUnhandled,
      message: `Program "${config.id}" has no run configuration.`,
    });
  }
  if (typeof run !== 'function') return run;
  if (scoped) return run(scoped, runner);
  return store.edit((draft) => run(draft, runner));
}

/** The session a prepared run works on: a copy with its own framework context, after the step's prep. */
async function scopeSession(
  runStep: ProgramRunStep,
  live: WizardSession,
  runner: RunnerContext,
): Promise<WizardSession | null> {
  if (!runStep.onRunPrep) return null;
  const session: WizardSession = {
    ...live,
    frameworkContext: { ...live.frameworkContext },
  };
  await runStep.onRunPrep(session, runner.log);
  return session;
}

function needsAiApproval(
  session: WizardSession,
  credentials: ResolvedProgramCredentials,
): boolean {
  return (
    !session.ci &&
    credentials.apiUser?.organization?.is_ai_data_processing_approved !== true
  );
}

/** Await `work`; an abort rejects at once, and wins over an answer that lands after it. */
function parkOn<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        if (signal.aborted) reject(abortReason(signal));
        else resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new Error('Run cancelled by the caller.');
}

/** The program's run effects, through the store and the invocation's progress. */
function storeRunner(
  store: SessionStore,
  emit: (event: AgentProgress) => void,
): RunnerContext {
  return {
    getFrameworkContext: (key) => store.getFrameworkContext(key),
    setFrameworkContext: (key, value) => store.setFrameworkContext(key, value),
    log: {
      info: (message) => emit({ kind: 'log', level: 'info', message }),
      warn: (message) => emit({ kind: 'log', level: 'warn', message }),
    },
    spinner: () => ({
      start: (message) => emit({ kind: 'spinner', action: 'start', message }),
      stop: (message) => emit({ kind: 'spinner', action: 'stop', message }),
      message: (message) =>
        emit({ kind: 'spinner', action: 'message', message }),
    }),
  };
}

/** The program's completion hooks, reading the run's session when they fire. */
function sessionHooks(
  run: ProgramRun,
  session: () => ProgramSession,
  recordTaskOutcomes: NonNullable<RunHooks['recordTaskOutcomes']>,
): RunHooks {
  return {
    postRun: run.postRun
      ? (creds) => run.postRun!(session(), creds)
      : undefined,
    buildOutroData: run.buildOutroData
      ? (creds) => run.buildOutroData!(session(), creds) ?? undefined
      : undefined,
    buildOutroNextSteps: run.buildOutroNextSteps
      ? (creds, completed) =>
          run.buildOutroNextSteps!(session(), creds, completed)
      : undefined,
    recordTaskOutcomes,
  };
}

function runFlags(session: WizardSession): RunInput['flags'] {
  return {
    ci: session.ci,
    debug: session.debug,
    e2eAsk: session.e2eAsk,
    localMcp: session.localMcp,
    captureAio: session.captureAio,
    benchmark: session.benchmark,
    yaraReport: session.yaraReport,
  };
}

function frameworkDocsUrl(session: ProgramSession): string | undefined {
  const framework = session.integration ?? session.skillId;
  return framework
    ? FRAMEWORK_REGISTRY[framework as Integration]?.metadata.docsUrl
    : undefined;
}

/** A settled success: a run the agent started ends completed; its outro came from the agent or is its caller's. */
function recordSuccess(store: SessionStore): void {
  if (store.session.runPhase === RunPhase.Running) {
    store.setRunPhase(RunPhase.Completed);
  }
}

/** A rejection, recorded as its error outro before it reaches the caller; never masks the error. */
function recordThrown(store: SessionStore, error: unknown): void {
  try {
    const { code, message } = classifyRunFailure(error);
    recordFailure(store, { code, message });
  } catch (recordError) {
    logToFile('[run-program] could not record the rejection:', recordError);
  }
}

/** A settled failure, recorded in the store: the error outro and the phase. */
function recordFailure(store: SessionStore, failure: Failure): void {
  store.batch(() => {
    store.setOutroData(
      failure.outroData ?? {
        kind: OutroKind.Error,
        message: failure.message,
        errorCode: failure.code,
        ...(failure.detail && { errorDetail: failure.detail }),
      },
    );
    store.setRunPhase(RunPhase.Error);
  });
}

/** A settled caller cancel, recorded in the store: the cancel outro and the phase. */
function recordCancel(store: SessionStore, failure: Failure): void {
  store.batch(() => {
    store.setOutroData({ kind: OutroKind.Cancel, message: failure.message });
    store.setRunPhase(RunPhase.Error);
  });
}

type StepContext = {
  workflow: ProgramOptions['workflow'];
  park: <T>(work: Promise<T>) => Promise<T>;
  signal: AbortSignal;
};

/** Service health, once per invocation, unless the host already checked it. A failure stops the run. */
async function checkReadiness(
  programId: string,
  config: ProgramConfig,
  store: SessionStore,
  context: StepContext & { emit: (event: AgentProgress) => void },
): Promise<Failure | null> {
  const known = store.session.readinessResult;
  if (known) {
    logToFile(
      `[agent-runner] readiness pre-computed by the host: decision=${known.decision} — skipping re-check`,
    );
    return null;
  }
  if (config.healthCheck === false) return null;
  logToFile('[agent-runner] evaluating wizard readiness');
  const readiness = await evaluateWizardReadiness();
  logToFile(`[agent-runner] readiness=${readiness.decision}`);
  store.setReadinessResult(readiness);
  const warn = (message: string) =>
    context.emit({ kind: 'log', level: 'warn', message });
  if (readiness.decision === WizardReadiness.No) {
    const blockingLabels = getBlockingServiceKeys(readiness.health).map(
      (k) => `${SERVICE_LABELS[k]} (${readiness.health[k].status})`,
    );
    logToFile(`[agent-runner] blocked by: ${blockingLabels.join(', ')}`);
    const go = context.workflow
      ? await context.park(
          context.workflow.confirmStep(
            {
              kind: 'service-outage',
              programId,
              installDir: store.session.installDir,
              readiness,
            },
            { signal: context.signal },
          ),
        )
      : true;
    if (!go) {
      return {
        code: ErrorCodes.EnvServiceOutage,
        message:
          'Cannot start — external services are down:\n' +
          blockingLabels.map((l) => `  - ${l}`).join('\n') +
          '\n\nPlease try again later.',
      };
    }
    if (!context.workflow) {
      warn('Service health issues detected.');
      const blockingKeys = getBlockingServiceKeys(readiness.health);
      if (blockingKeys.length > 0) {
        warn('Blocking services:');
        for (const key of blockingKeys) {
          const { status, error } = readiness.health[key];
          warn(
            `✖ ${SERVICE_LABELS[key]}: ${status}${error ? ` — ${error}` : ''}`,
          );
        }
      }
      for (const reason of readiness.reasons) warn(reason);
      warn(
        'Continuing anyway — health checks are advisory in non-interactive runs.',
      );
    }
  } else if (readiness.decision === WizardReadiness.YesWithWarnings) {
    warn('Service health warnings detected.');
    for (const reason of readiness.reasons) warn(reason);
  }
  return null;
}

/** Whether `planned` resolves to the Anthropic harness and needs Claude settings preflight. */
function plannedUsesAnthropic(
  planned: PlannedRun,
  session: WizardSession,
): boolean {
  return usesAnthropicHarness(planned.config.binding ?? DEFAULT_BINDING, {
    harness: session.harness,
  });
}

/** Claude settings in the run's directory; `backedUp` when the run must restore them. */
async function checkSettingsConflicts(
  programId: string,
  installDir: string,
  context: StepContext,
): Promise<{ backedUp: boolean } | { failure: Failure }> {
  const { conflicts, warnOnly, neutralized, unfixable } =
    preflightClaudeSettings(installDir);
  logToFile(
    `[agent-runner] settings conflicts: ${
      conflicts.length > 0
        ? conflicts.map((c) => `${c.source}(${c.keys.join(',')})`).join('; ')
        : 'none'
    }`,
  );
  if (conflicts.length === 0) return { backedUp: false };

  for (const conflict of conflicts) {
    const level = conflict.source === 'managed' ? 'org' : conflict.source;
    analytics.wizardCapture('settings conflict detected', {
      level,
      keys: conflict.keys,
    });
  }

  // User-global and project-local files are already neutralized — the agent
  // runs with settingSources:['project'], so the SDK never reads them. Record
  // it and move on; don't make the user act on a setting that can't bite.
  for (const conflict of warnOnly) {
    logToFile(
      `[agent-runner] settings conflict in ${conflict.source} (${conflict.path}) ` +
        `neutralized by settingSources:['project'] — not blocking`,
    );
    analytics.wizardCapture('settings conflict neutralized', {
      level: conflict.source,
      keys: conflict.keys,
    });
  }

  // Writable project settings files were backed up and removed for the run.
  let backedUp = neutralized.length > 0;
  if (backedUp) {
    logToFile('[agent-runner] auto-neutralized writable settings conflict');
    analytics.wizardCapture('settings conflict auto-neutralized', {
      keys: neutralized.flatMap((c) => c.keys),
    });
  }
  if (unfixable.length === 0) return { backedUp };

  // What can't be neutralized (org-managed, or a writable file that failed to
  // back up) must be fixed by the user, through the host, or the run stops.
  logToFile('[agent-runner] unneutralized settings conflict — failing closed');
  const failure: Failure = {
    code: ErrorCodes.SettingsUnfixableConflict,
    message: unfixableSettingsMessage(unfixable),
  };
  // The run owns the restore only once this returns success; until then, put moved files back here.
  let resolved = false;
  try {
    if (context.workflow) {
      resolved = await context.park(
        context.workflow.confirmStep(
          {
            kind: 'settings-conflict',
            programId,
            installDir,
            conflicts: unfixable,
            fix: () => {
              const retry = preflightClaudeSettings(installDir);
              backedUp ||= retry.neutralized.length > 0;
              return retry.unfixable.length === 0;
            },
          },
          { signal: context.signal },
        ),
      );
    }
  } finally {
    if (!resolved && backedUp) restoreClaudeSettings(installDir);
  }
  if (!resolved) return { failure };
  logToFile('[agent-runner] settings override resolved');
  return { backedUp };
}

/** Progress to the caller's observer: copied, never awaited, and a throw kept as a diagnostic. */
function createProgress(observer: ProgramOptions['onProgress']) {
  const diagnostics: ProgramDiagnostic[] = [];
  const record = (
    runId: string,
    eventKind: AgentProgress['kind'],
    error: unknown,
  ) => {
    diagnostics.push({
      runId,
      eventKind,
      message: error instanceof Error ? error.message : String(error),
    });
    if (diagnostics.length > MAX_DIAGNOSTICS) diagnostics.shift();
  };
  const deliver = (runId: string, event: AgentProgress, stepId?: string) => {
    if (!observer) return;
    const progress: ProgramProgress = {
      runId,
      ...(stepId !== undefined && { stepId }),
      event: structuredClone(event),
    };
    try {
      const delivery: unknown = observer(progress);
      if (
        delivery &&
        typeof (delivery as PromiseLike<unknown>).then === 'function'
      ) {
        void Promise.resolve(delivery).catch((error: unknown) =>
          record(runId, event.kind, error),
        );
      }
    } catch (error) {
      record(runId, event.kind, error);
    }
  };
  return {
    deliver: (runId: string, event: AgentProgress) => deliver(runId, event),
    /** One agent run's events: recorded as run state, then observed, until it finishes. */
    beginRun(runId: string, stepId?: string) {
      let finished = false;
      return {
        onEvent(event: AgentProgress, applyToStore: () => void) {
          if (finished) {
            record(runId, event.kind, 'progress after finish');
            return;
          }
          try {
            applyToStore();
          } catch (error) {
            record(runId, event.kind, error);
          }
          deliver(runId, event, stepId);
        },
        finish() {
          finished = true;
        },
      };
    },
    diagnostics: () => diagnostics.map((d) => ({ ...d })),
  };
}
