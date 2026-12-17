/**
 * Orchestrator-mode execution on pi: one fresh pi session per unit of work —
 * the seed plan, or one drained task. The linear pipeline's concerns (skill
 * menu, todo panel, event-plan cleanup) stay in `index.ts`; this module builds
 * the leaner per-task session: gateway model, security fence, the task's
 * allowed coding tools, the wizard env tools, and the in-process orchestrator
 * queue tools.
 *
 * The task's `allowedTools` / `disallowedTools` arrive in the wizard's tool
 * vocabulary (`Read`, `Edit`, `Glob`, …, plus MCP-qualified orchestrator names
 * from `agentRunTools`). pi is where they become real: allowed names decide
 * which pi tool definitions get registered at all, and the disallow list is
 * ALSO handed to the security fence, so a name that never got registered stays
 * blocked even if the model hallucinates it.
 *
 * Loaded lazily from `index.ts` (typebox/ESM constraint, same as tools.ts).
 */

import { logToFile } from '@utils/debug';
import { analytics } from '@utils/analytics';
import {
  Harness,
  Sequence,
  WIZARD_REMARK_EVENT_NAME,
  wizardUserAgentForProgram,
} from '@shared/constants';
import {
  allowsPostHogMcp,
  queueTools,
  renderToolInventory,
} from '../../../agent-prompt-loader';
import {
  AgentErrorType,
  REMARK_INSTRUCTION,
  policyAbortReason,
} from '@agent/signals';
import { AgentOutputSignals } from '../../../output-signals';
import {
  taskReported,
  type OrchestratorToolsContext,
} from '../../sequence/orchestrator/queue-tools';
import type { AgentResult, TaskRunInputs } from '../types';
import { gatewayAuth, type GatewayAuth } from '../../../gateway-session';
import { currentAccessToken } from '@shared/oauth-session';
import {
  buildGatewayProvider,
  GATEWAY_PROVIDER,
  withGatewayRemint,
  createGatewayRuntime,
} from './gateway';
import { createStreamStallWatcher } from './stream-stall';
import { runErrorType, setupSignalFailure } from './completion';
import { triageBudgetSpent } from '../../../triage-classifier';
import { bindPiCancellation } from './cancellation';
import { loggedToolArgs } from './logged-tool-args';
import type { SecurityState } from './security';
import { classifyRunFailure } from '@shared/errors';
import { assembleCommandments } from '../../switchboard/commandments';
import {
  applyOutroMarkers,
  buildScrubbedEnv,
  extractText,
  lastStatusLine,
  piAuthFailure,
  withBashTimeout,
  withMode,
} from './index';
import { createAioCapture } from '../../../aio-capture';
import { machineHogPath } from '@shared/hog-install';
import { wizardPiSettings } from './settings';

/** wizard tool vocabulary → the pi tool definitions it unlocks. */
const CODING_TOOL_MAP: Record<string, readonly string[]> = {
  Read: ['read'],
  Edit: ['edit'],
  Write: ['write'],
  Bash: ['bash'],
  Glob: ['find', 'ls'],
  Grep: ['grep'],
};

/** `mcp__wizard-tools__wizard_ask` → `wizard_ask`; native names pass through. */
function shortToolName(name: string): string {
  return name.replace(/^mcp__.+?__/, '');
}

/**
 * The pi coding tools a task may use. An empty allow list means "no
 * restriction" (mirrors the SDK), so every coding tool registers.
 */
export function allowedPiCodingTools(
  allowedTools: readonly string[] | undefined,
): Set<string> {
  const allowed = (allowedTools ?? []).map(shortToolName);
  const names = allowed.length
    ? allowed.flatMap((name) => CODING_TOOL_MAP[name] ?? [])
    : Object.values(CODING_TOOL_MAP).flat();
  return new Set(names);
}

/**
 * The orchestrator queue tools this agent gets. Everything not disallowed:
 * the seed's frontmatter disallows `complete_task` (it is not a task), a
 * task's disallows `enqueue_task` (the seed owns the graph).
 */
export function allowedOrchestratorTools(
  disallowedTools: readonly string[] | undefined,
): Set<string> {
  return new Set(queueTools(disallowedTools ?? []));
}

/**
 * The wizard tools a task gets. Five are always on: their handlers are fenced
 * and the coding tasks depend on them. The rest are opt-in per task through
 * its frontmatter: `wizard_ask` stops the run until a person answers, and the
 * skill-menu pair (`load_skill_menu`, `install_skill`) lets a task pull its
 * own skill variant.
 */
const ALWAYS_ON_WIZARD_TOOLS = [
  'check_env_keys',
  'set_env_values',
  'detect_package_manager',
  'publish_handoff',
  // Read-only text the hog commandment points every task that changes PostHog to.
  'hog_setup_reference',
];

const OPT_IN_WIZARD_TOOLS = [
  'wizard_ask',
  'load_skill_menu',
  'install_skill',
  // Audit programs only: they declare the ledger tools on `allowedTools`.
  'audit_seed_checks',
  'audit_add_checks',
  'audit_resolve_checks',
  // The one task that writes the run's machine-readable result (spend audit).
  'publish_program_result',
  // Installs hog on the machine, for a task that asked the person first.
  'install_hog',
  'connect_sources',
];

export function allowedPiWizardTools(
  allowedTools: readonly string[] | undefined,
): Set<string> {
  const allowed = (allowedTools ?? []).map(shortToolName);
  return new Set([
    ...ALWAYS_ON_WIZARD_TOOLS,
    ...OPT_IN_WIZARD_TOOLS.filter((tool) => allowed.includes(tool)),
  ]);
}

/**
 * The disallow list for the security fence: the wizard-vocabulary names as
 * given (the fence translates pi built-ins to the same vocabulary) plus the
 * short names, so a disallowed orchestrator tool is blocked under the name pi
 * would call it by.
 */
export function fenceDisallowList(
  disallowedTools: readonly string[] | undefined,
): string[] {
  const names = disallowedTools ?? [];
  return [...new Set([...names, ...names.map(shortToolName)])];
}

/** Nudges when the session returns without the work reaching a terminal state. */
const MAX_TASK_NUDGES = 3;

const TASK_NUDGE =
  'You have not called complete_task yet. Finish your task now: if the work is done, call complete_task with your handoff; if it cannot be done, call it with status "failed" or "not needed" and say why.';

const SEED_NUDGE =
  'The queue is still empty. Seed it now with enqueue_task calls for the task graph you planned.';

/** Whether this unit of work has reached its terminal state. */
function isSettled(ctx: OrchestratorToolsContext): boolean {
  if (!ctx.currentTaskId) {
    // The seed's job is a seeded queue, not a complete_task call.
    return ctx.store.list().length > 0;
  }
  return taskReported(ctx);
}

/** Whether a failed tool call's detail is pi's bash timeout, which has no flag of its own. */
export function isBashTimeout(toolName: string, detail: string): boolean {
  return toolName === 'bash' && detail.includes('Command timed out after');
}

export async function runPiTask(inputs: TaskRunInputs): Promise<AgentResult> {
  if (inputs.signal?.aborted) {
    return {
      kind: 'abort',
      classification: AgentErrorType.ABORT,
      message: 'Agent run cancelled',
    };
  }
  const {
    config,
    input,
    boot,
    emit,
    prompt,
    spinner,
    model: modelId,
    effort,
    allowedTools,
    disallowedTools,
    askBridge,
    connectSources,
    orchestrator,
    spinnerMessage,
    successMessage,
    errorMessage,
    requestRemark,
    analyticsProperties,
  } = inputs;

  if (spinnerMessage) spinner.start(spinnerMessage);

  const capture = createAioCapture({
    enabled: input.flags.captureAio,
    projectApiKey: boot.credentials.projectApiKey,
    apiHost: boot.credentials.host.apiHost,
    runTags: boot.wizardMetadata,
  });

  const startTime = Date.now();
  const signals = new AgentOutputSignals();
  let assistantTurns = 0;
  const runDurations = () => {
    const durationMs = Date.now() - startTime;
    return {
      duration_ms: durationMs,
      duration_seconds: Math.round(durationMs / 1000),
    };
  };
  // How this task run failed: the closed AgentErrorType it is about to return.
  // Without it every terminal path below — a security termination, a rate
  // limit, a gateway error — arrived as the same unlabelled event, so a task
  // agent that died could be counted but not diagnosed. A security stop is not
  // an error, hence "failure mode" over "error".
  //
  // Not `reason`: the linear sequence emits this same event with a `reason`
  // holding the agent's free-text [ABORT] string, and one property cannot be
  // both a closed enum and unbounded prose without making either unreadable.
  // `source` tells a gateway policy refusal apart from a program's [ABORT].
  const captureAborted = (
    failureMode: AgentErrorType,
    source?: 'gateway_policy' | 'decision_cap',
  ) =>
    analytics.wizardCapture('agent aborted', {
      failure_mode: failureMode,
      ...(source && { source }),
      ...runDurations(),
      model: modelId,
      ...analyticsProperties,
    });

  let mcpCleanup: (() => void) | undefined;
  let aioFailed = true;
  let cancellation: ReturnType<typeof bindPiCancellation> | undefined;
  let streamStall: ReturnType<typeof createStreamStallWatcher> | undefined;
  let securityState: SecurityState | undefined;
  let abortReason: string | undefined;
  let remarkTurn = false;
  const securityStop = (blockedCount: number): AgentResult => {
    const capSpent = triageBudgetSpent(inputs.boot.triageProvider);
    spinner.stop(
      capSpent ? 'Wizard review budget reached' : 'Security violation detected',
    );
    logToFile(
      capSpent
        ? '[pi-task] terminated: decision triage cap reached'
        : `[pi-task] terminated: YARA violation (blocked ${blockedCount} call(s))`,
    );
    captureAborted(
      AgentErrorType.YARA_VIOLATION,
      capSpent ? 'decision_cap' : undefined,
    );
    return { kind: 'failure', classification: AgentErrorType.YARA_VIOLATION };
  };
  try {
    const sdk = await import('@earendil-works/pi-coding-agent');
    const {
      createAgentSession,
      DefaultResourceLoader,
      SessionManager,
      SettingsManager,
      getAgentDir,
      createLsToolDefinition,
      createFindToolDefinition,
      createGrepToolDefinition,
      createBashToolDefinition,
      createReadToolDefinition,
      createEditToolDefinition,
      createWriteToolDefinition,
    } = sdk;

    // Reads the live OAuth token, so a mid-run rotation re-mints on the new one.
    const refreshAuth = async () =>
      gatewayAuth(
        boot.credentials.host,
        await currentAccessToken(boot.credentials),
        boot.programId,
      );
    const auth = await refreshAuth();
    const providerInputs = (current: GatewayAuth) => ({
      gatewayUrl: current.gatewayUrl,
      accessToken: current.token,
      teamId: current.teamId,
      wizardMetadata: boot.wizardMetadata,
      wizardFlags: boot.wizardFlags,
      modelId,
      // Per-task agents own their effort via the prompt frontmatter, falling
      // back to the model table.
      effort,
    });
    const { provider, caps, api } = buildGatewayProvider(providerInputs(auth));
    const registry = await createGatewayRuntime(provider);
    const model = registry.getModel(GATEWAY_PROVIDER, modelId);
    if (!model) {
      return {
        kind: 'failure',
        classification: AgentErrorType.API_ERROR,
        message: 'pi: gateway model could not be resolved',
      };
    }

    // Shared flag: true while a wizard_ask overlay is open. The ask tool sets
    // it (onAskPendingChange, below); the security fence reads it to pause
    // Write/Edit until the answer comes back. Wired the same way as the linear
    // pi run — without it the warehouse task could mutate files while its
    // credential prompt sits open (up to LONGER_ASK_TIMEOUT_MS).
    const askState = { pending: false };

    // The same fail-closed fence as the linear run, with the task's disallow
    // list layered in (both the wizard-vocabulary and pi-short names).
    const { createSecurityExtension } = await import('./security');
    const security = createSecurityExtension({
      signal: inputs.signal,
      disallowedTools: fenceDisallowList(disallowedTools),
      posthogTools: config.posthogTools,
      deniedPosthogTools: config.deniedPosthogTools,
      refuseTextAsks: config.refuseTextAsks,
      appHost: boot.credentials.host.appHost,
      triageProvider: boot.triageProvider,
      getWizardAskPending: () => askState.pending,
      workingDirectory: input.installDir,
      hogPath: () => machineHogPath(input.installDir),
    });
    securityState = security.state;
    const { prewarmYaraScanner } = await import('../../../yara-hooks');
    void prewarmYaraScanner();

    // PostHog MCP, for the tasks whose prompt requests it. Tasks that never
    // asked skip the handshake and never see a posthog tool.
    const extensionFactories = [security.factory] as Array<
      (pi: unknown) => void
    >;
    let posthogMcp = false;
    if (allowsPostHogMcp(allowedTools)) {
      try {
        const { setupPostHogMcp } = await import('./mcp');
        const mcp = await setupPostHogMcp({
          mcpUrl: boot.credentials.host.mcpUrl,
          accessToken: await currentAccessToken(boot.credentials),
          // Same `program:` marker as the linear run, so a task's MCP writes are
          // attributed to the program that queued it. `anthropic/index.ts` uses
          // `programId` as the label on the task path too.
          userAgent: wizardUserAgentForProgram(config.programId),
        });
        extensionFactories.push(mcp.extensionFactory);
        mcpCleanup = mcp.cleanup;
        posthogMcp = true;
      } catch (err) {
        try {
          mcpCleanup?.();
        } catch {
          /* Setup cleanup is best effort. */
        }
        mcpCleanup = undefined;
        // Silent here reads as a task failure minutes later: a task that asked
        // for this tool can only skip or fail without it.
        logToFile(`[pi-task] PostHog MCP setup skipped: ${String(err)}`);
        analytics.wizardCapture('mcp setup failed', {
          harness: 'pi',
          scope: 'task',
          error: String(err).slice(0, 300),
        });
      }
    }

    const codingTools = allowedPiCodingTools(allowedTools);
    const orchestratorTools = allowedOrchestratorTools(disallowedTools);

    const settingsManager = wizardPiSettings(SettingsManager);
    const resourceLoader = new DefaultResourceLoader({
      cwd: input.installDir,
      agentDir: getAgentDir(),
      settingsManager,
      systemPrompt: assembleCommandments({
        program: config.programId,
        sequence: Sequence.orchestrator,
        harness: Harness.pi,
        caps: { bash: codingTools.has('bash'), posthogMcp },
      }),
      noExtensions: true,
      noSkills: true,
      noContextFiles: true,
      noPromptTemplates: true,
      noThemes: true,
      extensionFactories,
    });
    await resourceLoader.reload();

    // The task's coding tools, gated by its allow list. Reads and searches run
    // in parallel; mutating tools stay sequential. Bash subprocesses get the
    // scrubbed env, same as the linear run.
    const dir = input.installDir;
    const codingToolFactories = {
      read: () => withMode(createReadToolDefinition(dir), 'parallel'),
      edit: () => withMode(createEditToolDefinition(dir), 'sequential'),
      write: () => withMode(createWriteToolDefinition(dir), 'sequential'),
      bash: () =>
        withMode(
          withBashTimeout(
            createBashToolDefinition(dir, {
              spawnHook: (ctx) => ({ ...ctx, env: buildScrubbedEnv() }),
            }),
            inputs.deadlineAt,
          ),
          'sequential',
        ),
      ls: () => withMode(createLsToolDefinition(dir), 'parallel'),
      find: () => withMode(createFindToolDefinition(dir), 'parallel'),
      grep: () => withMode(createGrepToolDefinition(dir), 'parallel'),
    } as const;
    const codingToolDefs = Object.entries(codingToolFactories)
      .filter(([name]) => codingTools.has(name))
      .map(([, make]) => make());

    // Wizard env + package-manager tools are always on — their handlers are
    // fenced, and init/build tasks depend on them. publish_handoff rides
    // along (it only emits) so the report task can publish the handoff; every
    // other task is told, on the call, that it still owes a complete_task.
    const { createWizardPiTools } = await import('./tools');
    const wizardToolNames = allowedPiWizardTools(allowedTools);
    const wizardTools = createWizardPiTools({
      workingDirectory: dir,
      skillsBaseUrl: boot.skillsBaseUrl,
      triageProvider: boot.triageProvider,
      detectPackageManager: config.run.detectPackageManager,
      matchKeys: boot.matchKeys,
      emit,
      taskAgent: orchestrator.currentTaskId !== undefined,
      programId: boot.programId,
      handoffNotebook: boot.handoffNotebook,
      handoffAppendix: boot.handoffAppendix,
      allowedTools,
      // The task's and the run's deny lists, so a run-wide refusal holds in every task.
      deniedTools: [
        ...(disallowedTools ?? []),
        ...(config.disallowedTools ?? []),
      ],
      // Present only for a task allowed to ask; without it wizard_ask errors
      // instead of hanging on a prompt nobody will ever see.
      askBridge,
      connectSources,
      // Pause Write/Edit while the ask overlay is open (see askState above).
      onAskPendingChange: (pending) => {
        askState.pending = pending;
      },
    }).filter((t) => wizardToolNames.has(t.name));

    const { createPiOrchestratorTools } = await import('./orchestrator-tools');
    const queueTools = createPiOrchestratorTools(orchestrator).filter((t) =>
      orchestratorTools.has(t.name),
    );

    const customTools = [...codingToolDefs, ...wizardTools, ...queueTools];
    const { session: agentSession } = await createAgentSession({
      model,
      modelRuntime: registry,
      thinkingLevel: caps.thinkingLevel,
      cwd: dir,
      sessionManager: SessionManager.inMemory(dir),
      settingsManager,
      resourceLoader,
      noTools: 'builtin',
      customTools,
    });
    cancellation = bindPiCancellation(inputs.signal, agentSession, (error) => {
      logToFile(`[pi-task] abort failed: ${String(error)}`);
    });
    await agentSession.bindExtensions({});

    // A turn that ends on a 401 from an aged bearer re-mints once and
    // continues with the nudge the task would get anyway.
    const turns = withGatewayRemint({
      signal: inputs.signal,
      session: agentSession,
      registry,
      auth,
      refreshAuth,
      providerInputs,
      continueText: () =>
        orchestrator.currentTaskId ? TASK_NUDGE : SEED_NUDGE,
      onRemint: () => {
        logToFile('[pi-task] gateway token renewed after a 401; continuing');
        analytics.wizardCapture('gateway token reminted', { harness: 'pi' });
      },
    });

    // The one complete list: exactly the tools registered on this session, in
    // the names the agent will call them by. posthog_exec binds as an extension.
    const toolNames = [
      ...customTools.map((t) => t.name),
      ...(posthogMcp ? ['posthog_exec'] : []),
    ];
    logToFile(`[pi-task] tools passed to model: ${toolNames.join(', ')}`);
    const taskPrompt = `${prompt}\n\n${renderToolInventory(toolNames)}`;

    streamStall = createStreamStallWatcher({
      sequence: Sequence.orchestrator,
      model: modelId,
      effort: caps.thinkingLevel,
      api,
      tag: 'pi-task',
      analyticsProperties,
    });
    const unsubscribe = agentSession.subscribe((event) => {
      // Mirror the turn into AIO. No-op when --capture-aio is off. Runs
      // before the role guard so the module's own filter is authoritative.
      capture.captureFromPiMessageEndEvent(event);
      streamStall?.onEvent(event);

      switch (event.type) {
        case 'message_end': {
          // User prompts also emit message_end; only assistant turns count.
          if ((event.message as { role?: string })?.role !== 'assistant') {
            break;
          }
          assistantTurns += 1;
          turns.noteAssistantTurn(event.message);
          const assistant = extractText(event.message).trim();
          // The refusal marker ends the run from a work turn, not the remark or a turn after complete_task.
          if (!remarkTurn && !taskReported(orchestrator))
            abortReason ??= policyAbortReason(assistant);
          if (abortReason) cancellation?.abort();
          if (assistant) {
            logToFile(`[pi-task] assistant: ${assistant.slice(0, 1000)}`);
            applyOutroMarkers(assistant, emit);
            const statusText = lastStatusLine(assistant);
            if (statusText) {
              emit({ kind: 'status', message: statusText });
              spinner.message(statusText);
            }
            for (const line of assistant.split('\n')) signals.push(line);
          }
          break;
        }
        case 'tool_execution_start': {
          if (event.toolName === 'bash') {
            const command = (event.args as { command?: unknown } | undefined)
              ?.command;
            inputs.onBashCommand?.(
              typeof command === 'string' ? command : undefined,
            );
          }
          const args = loggedToolArgs(event.toolName, event.args);
          logToFile(`[pi-task] → ${event.toolName} ${args}`);
          break;
        }
        case 'tool_execution_end': {
          if (event.toolName === 'bash') inputs.onBashCommand?.(undefined);
          const detail = !event.isError
            ? ''
            : typeof event.result === 'string'
            ? event.result
            : JSON.stringify(event.result ?? '');
          if (event.isError) {
            logToFile(`[pi-task] ✗ ${event.toolName}: ${detail.slice(0, 300)}`);
          }
          analytics.wizardCapture('agent tool call completed', {
            ...analyticsProperties,
            tool_name: event.toolName,
            duration_ms: event.durationMs,
            is_error: event.isError,
            timed_out: isBashTimeout(event.toolName, detail),
          });
          if (security.state.criticalViolation) cancellation?.abort();
          break;
        }
        case 'auto_retry_start': {
          logToFile(
            `[pi-task] model request retry ${event.attempt}/${
              event.maxAttempts
            } in ${event.delayMs}ms: ${event.errorMessage.slice(0, 200)}`,
          );
          break;
        }
        default:
          break;
      }
    });

    // Seed AIO capture with this task's prompt — includes any handoff data
    // from prior tasks (the orchestrator bakes it into the prompt string
    // before it reaches this call site).
    capture.setInitialPrompt(taskPrompt);

    let terminal = turns.terminalFailure();
    let nudges = 0;
    try {
      if (inputs.signal?.aborted)
        return {
          kind: 'abort',
          classification: AgentErrorType.ABORT,
          message: 'Agent run cancelled',
        };
      await turns.prompt(taskPrompt);
      terminal = turns.terminalFailure();

      // pi's prompt() resolves the moment a turn carries no tool call — which
      // an agent mid-plan does emit. While the work has not reached its
      // terminal state (task not reported, seed queue still empty), nudge.
      while (
        nudges < MAX_TASK_NUDGES &&
        !security.state.criticalViolation &&
        !inputs.signal?.aborted &&
        !terminal &&
        !abortReason &&
        !setupSignalFailure(signals) &&
        !isSettled(orchestrator)
      ) {
        nudges += 1;
        logToFile(
          `[pi-task] completion guard: not settled, nudge ${nudges}/${MAX_TASK_NUDGES}`,
        );
        await turns.prompt(
          orchestrator.currentTaskId ? TASK_NUDGE : SEED_NUDGE,
        );
        terminal = turns.terminalFailure();
      }

      if (
        requestRemark &&
        !security.state.criticalViolation &&
        !terminal &&
        !abortReason &&
        !setupSignalFailure(signals) &&
        !inputs.signal?.aborted
      ) {
        remarkTurn = true;
        try {
          await agentSession.prompt(REMARK_INSTRUCTION);
        } catch (err) {
          logToFile(`[pi-task] remark request failed: ${String(err)}`);
        }
      }
    } finally {
      try {
        unsubscribe();
      } catch {
        /* Keep the terminal result. */
      }
    }

    if (inputs.signal?.aborted) {
      // Abort waits for idle, so a scan still in flight latches before this reads it.
      await cancellation?.settle();
      if (!security.state.criticalViolation) {
        return {
          kind: 'abort',
          classification: AgentErrorType.ABORT,
          message: 'Agent run cancelled',
        };
      }
    }

    if (abortReason)
      terminal = { classification: AgentErrorType.ABORT, message: abortReason };
    if (terminal && !security.state.criticalViolation) {
      if (errorMessage || spinnerMessage)
        spinner.stop(errorMessage ?? 'Task failed');
      captureAborted(
        terminal.classification,
        abortReason ? 'gateway_policy' : undefined,
      );
      if (terminal.status === 401) {
        return piAuthFailure(terminal.message, input.host, auth.gatewayUrl);
      }
      return terminal.classification === AgentErrorType.ABORT
        ? {
            kind: 'abort',
            classification: AgentErrorType.ABORT,
            message: terminal.message,
          }
        : {
            kind: 'failure',
            classification: terminal.classification,
            message: terminal.message,
          };
    }

    if (security.state.criticalViolation) {
      return securityStop(security.state.blockedCount);
    }

    const setupFailure = setupSignalFailure(signals);
    if (setupFailure) {
      spinner.stop('Agent could not access setup instructions');
      logToFile(`[pi-task] setup failed: ${setupFailure}`);
      captureAborted(setupFailure);
      return { kind: 'failure', classification: setupFailure };
    }

    const remark = signals.remark();
    if (remark) {
      analytics.capture(WIZARD_REMARK_EVENT_NAME, { remark });
    }

    const stats = agentSession.getSessionStats();
    const durations = runDurations();
    analytics.wizardCapture('agent completed', {
      ...durations,
      model: modelId,
      num_turns: assistantTurns,
      completion_nudges: nudges,
      input_tokens: stats.tokens.input,
      output_tokens: stats.tokens.output,
      cache_creation_input_tokens: stats.tokens.cacheWrite,
      cache_read_input_tokens: stats.tokens.cacheRead,
      ...analyticsProperties,
    });
    // Per-task usage on one parseable line so a run's per-task time and cost are
    // observable from the log, not only from analytics.
    const taskType =
      typeof (analyticsProperties as { task_type?: unknown })?.task_type ===
      'string'
        ? (analyticsProperties as { task_type: string }).task_type
        : modelId;
    logToFile(
      `[pi-task] usage task=${taskType} model=${modelId} effort=${caps.thinkingLevel} dur=${durations.duration_seconds}s turns=${assistantTurns} in=${stats.tokens.input} out=${stats.tokens.output} cacheR=${stats.tokens.cacheRead} cacheW=${stats.tokens.cacheWrite}`,
    );
    if (successMessage) spinner.stop(successMessage);
    aioFailed = false;
    return { kind: 'success' };
  } catch (err) {
    if (inputs.signal?.aborted) {
      await cancellation?.settle();
      if (securityState?.criticalViolation) {
        return securityStop(securityState.blockedCount);
      }
      return {
        kind: 'abort',
        classification: AgentErrorType.ABORT,
        message: 'Agent run cancelled',
      };
    }
    if (securityState?.criticalViolation) {
      return securityStop(securityState.blockedCount);
    }
    const message = err instanceof Error ? err.message : String(err);
    logToFile(`[pi-task] run error: ${message}`);
    streamStall?.noteTransportError(message);
    if (errorMessage || spinnerMessage) {
      spinner.stop(errorMessage ?? 'Task failed');
    }
    const coded = classifyRunFailure(err);
    if (coded.coded && err instanceof Error) {
      captureAborted(AgentErrorType.API_ERROR);
      return {
        kind: 'decided_failure',
        failure: { code: coded.code, message: coded.message, error: err },
      };
    }
    const classification = runErrorType(message);
    captureAborted(classification);
    return {
      kind: 'failure',
      classification,
      message,
      error: err instanceof Error ? err : undefined,
    };
  } finally {
    await cancellation?.settle();
    streamStall?.dispose({ cancelled: Boolean(inputs.signal?.aborted) });
    try {
      mcpCleanup?.();
    } catch {
      /* Keep the terminal result. */
    }
    try {
      capture.finishPiRun(aioFailed);
    } catch {
      /* Telemetry is best effort. */
    }
  }
}
