/**
 * McpScreen — MCP server install/remove flow.
 *
 * Uses an McpInstaller service (passed via props) instead of
 * importing business logic directly. Testable, no dynamic imports.
 *
 * Supports two modes via the `mode` prop:
 *   - 'install': detect clients → (with `confirmInstall`, ask first) → install
 *     in every local client → results → open the connector page of each
 *     account client the user picks
 *   - 'remove': detect installed local clients → pick which (esc cancels) → remove
 *
 * A successful install ends on one screen: a row per client, any login
 * commands, sample prompts and the tutorial command. When done, calls
 * store.setMcpComplete().
 */

import { Box, Text, useInput } from '@tui/ink';
import { Spinner } from '@inkjs/ui';
import { useState, useEffect, useRef } from 'react';
import { useSyncExternalStore } from 'react';
import type { WizardStore, McpInstallBreakdown } from '@tui/store';
import { McpOutcome } from '@shared/run-state';
import { PickerMenu } from '@tui/primitives/index';
import { Colors, Icons } from '@tui/styles';
import { useKeyBindings, KeyMatch } from '@tui/hooks/useKeyBindings';
import { analytics } from '@utils/analytics';
import type {
  McpInstaller,
  McpClientInfo,
  McpClientResult,
} from '@tui/services/mcp-installer';
import {
  McpClientStatus,
  namesWithStatus,
  isOk,
  summarizeFailure,
} from '@shared/mcp-clients/results';
import {
  ALL_FEATURE_VALUES,
  isAllFeaturesSelected,
} from '@shared/mcp-clients/defaults';
import { mcpTutorialCommandLine, wizardCommand } from '@shared/launcher';

export type McpMode = 'install' | 'remove';

interface McpScreenProps {
  store: WizardStore;
  installer: McpInstaller;
  mode?: McpMode;
  /** Prompts to suggest once installed; the MCP tool passes its role-tuned kit. */
  samplePrompts?: string[];
  /** The last menu item, which leaves the screen. `mcp add` says Exit. */
  exitLabel?: string;
  /**
   * Ask before writing to any coding agent's user-wide config. The setup flow
   * sets it: there the install is a side step the user didn't ask for. `mcp
   * add` leaves it off, since running that command is the request.
   */
  confirmInstall?: boolean;
}

enum Phase {
  Detecting = 'detecting',
  Ask = 'ask',
  Working = 'working',
  Done = 'done',
  Assistants = 'assistants',
  None = 'none',
}

/** The results menu's leave option; never a client name. */
const CONTINUE = '\u0000continue';

/** Where a client's install has got to. `done` rows read their result. */
enum RowState {
  Waiting = 'waiting',
  Installing = 'installing',
  Done = 'done',
}

const markDone = (
  store: WizardStore,
  outcome: McpOutcome,
  clients: string[] = [],
  featuresSelected?: 'all' | string[],
  loginCommands: string[] = [],
  failedClients: string[] = [],
) => {
  store.setMcpComplete(
    outcome,
    clients,
    featuresSelected,
    loginCommands,
    failedClients,
  );
};

/** Report the outcome as the results show, and complete the step on Enter. */
const doneOnEnter = (
  store: WizardStore,
  outcome: McpOutcome,
  clients: string[] = [],
  featuresSelected?: 'all' | string[],
  loginCommands: string[] = [],
  breakdown?: McpInstallBreakdown,
  failedClients: string[] = [],
): (() => void) => {
  store.reportMcpOutcome(outcome, clients, featuresSelected, breakdown);
  return () =>
    markDone(
      store,
      outcome,
      clients,
      featuresSelected,
      loginCommands,
      failedClients,
    );
};

/** The clients with a failed result and no working one. */
const clientsThatFailed = (
  results: McpClientResult[],
  ready: string[],
): string[] => [
  ...new Set(
    results
      .filter(
        (r) => r.status === McpClientStatus.Failed && !ready.includes(r.name),
      )
      .map((r) => r.name),
  ),
];

/**
 * The editor-owned login commands to run after this install: config entries
 * use the client's own server name, plugin-provided servers their `plugin:`
 * name. One entry per client. An entry that was already there still gets its
 * command, as a plugin does: nothing here knows whether the user signed in.
 */
const pendingLoginCommands = (
  clients: McpClientInfo[],
  mcpResult: McpClientResult[],
  pluginResult: McpClientResult[],
): string[] => {
  const commands = new Map<string, string>();
  for (const r of pluginResult) {
    const command = clients.find((c) => c.name === r.name)?.pluginLoginCommand;
    if (isOk(r) && command) commands.set(r.name, command);
  }
  for (const r of mcpResult) {
    const command = clients.find((c) => c.name === r.name)?.loginCommand;
    // A fresh entry's command wins; an existing one never replaces the plugin's.
    if (!isOk(r) || !command) continue;
    if (r.status === McpClientStatus.Changed || !commands.has(r.name))
      commands.set(r.name, command);
  }
  return [...commands.values()];
};

/**
 * Sort each client by its MCP and plugin results: new when anything changed,
 * already installed when everything was in place, failed when nothing worked.
 */
const installBreakdown = (
  local: McpClientInfo[],
  results: McpClientResult[],
): McpInstallBreakdown => {
  const breakdown: McpInstallBreakdown = {
    newlyInstalled: [],
    alreadyInstalled: [],
    failed: [],
  };
  for (const c of local) {
    const mine = results.filter((r) => r.name === c.name);
    if (mine.length === 0) continue;
    if (!mine.some(isOk)) breakdown.failed.push(c.name);
    else if (mine.some((r) => r.status === McpClientStatus.Changed))
      breakdown.newlyInstalled.push(c.name);
    else breakdown.alreadyInstalled.push(c.name);
  }
  return breakdown;
};

const reportFeatures = (features: string[]): 'all' | string[] =>
  isAllFeaturesSelected(features) ? 'all' : features;

const errorText = (err: unknown): string =>
  summarizeFailure(err instanceof Error ? err.message : String(err)) ??
  'unknown error';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * One "✔ <title>" / "✖ <title>" block with a bullet per client, plus an optional
 * dim explanation underneath. Rendered only when it has something to say.
 */
const ResultGroup = ({
  title,
  items,
  color,
  icon,
  note,
}: {
  title: string;
  items: string[];
  color: string;
  icon: string;
  note?: string;
}) => {
  if (items.length === 0) return null;
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Text color={color} bold>
        {icon} {title}
      </Text>
      {items.map((item, i) => (
        <Text key={`${title}-${i}`}>
          {' '}
          {'•'} {item}
        </Text>
      ))}
      {note && <Text dimColor> {note}</Text>}
    </Box>
  );
};

/** How one client row reads: its icon, status label and color. */
const rowDisplay = (
  state: RowState,
  results: McpClientResult[],
): { icon: string; label: string; color?: string; detail?: string } => {
  if (state === RowState.Waiting) return { icon: '·', label: 'Waiting' };
  // ClientRows draws a spinner in place of this icon.
  if (state === RowState.Installing)
    return { icon: '›', label: 'Installing…', color: Colors.accent };
  const failed = results.filter((r) => r.status === McpClientStatus.Failed);
  if (results.length === 0 || failed.length === results.length)
    return {
      icon: '✖',
      label: "Couldn't install",
      color: 'red',
      detail: failed[0]?.detail,
    };
  if (failed.length > 0)
    return {
      icon: '✖',
      label: 'Partly installed',
      color: 'red',
      detail: failed[0]?.detail,
    };
  const changed = results.some((r) => r.status === McpClientStatus.Changed);
  return {
    icon: '✔',
    label: changed ? 'Installed' : 'Already installed',
    color: 'green',
  };
};

/** One row per client: name, what it gets, and how its install went. */
const ClientRows = ({
  clients,
  rows,
  results,
  pluginNames,
}: {
  clients: McpClientInfo[];
  rows: Record<string, RowState>;
  results: McpClientResult[];
  pluginNames: string[];
}) => {
  const nameWidth = Math.max(...clients.map((c) => c.name.length)) + 3;
  const viaWidth = 16;
  return (
    <Box flexDirection="column">
      {clients.map((c) => {
        const state = rows[c.name] ?? RowState.Waiting;
        const row = rowDisplay(
          state,
          results.filter((r) => r.name === c.name),
        );
        const via = pluginNames.includes(c.name) ? 'plugin + MCP' : 'MCP';
        return (
          <Box key={c.name} flexDirection="column">
            <Box>
              <Text>{'  '}</Text>
              {state === RowState.Installing ? (
                <Spinner />
              ) : (
                <Text color={row.color} dimColor={!row.color}>
                  {row.icon}
                </Text>
              )}
              <Text>
                {' '}
                {c.name.padEnd(nameWidth)}
                <Text dimColor>{via.padEnd(viaWidth)}</Text>
                <Text color={row.color} dimColor={!row.color}>
                  {row.label}
                </Text>
              </Text>
            </Box>
            {row.detail && (
              <Text dimColor>
                {' '.repeat(4 + nameWidth + viaWidth)}
                {row.detail}
              </Text>
            )}
          </Box>
        );
      })}
    </Box>
  );
};

/**
 * Done-phase prompt — Enter dismisses the results screen and moves the flow on.
 * Explicit acknowledgement instead of a timeout: the previous 2s auto-dismiss
 * whipped past too fast to read on a normal install, especially when several
 * result groups were stacked.
 */
const DoneContinue = ({
  onContinue,
  label = 'Continue',
}: {
  onContinue: () => void;
  label?: string;
}) => {
  useInput((_input, key) => {
    if (key.return) {
      onContinue();
    }
  });
  return (
    <Box marginTop={1}>
      <Text color={Colors.primary}>
        Press enter to {label.toLowerCase()} {Icons.triangleRight}
      </Text>
    </Box>
  );
};

export const McpScreen = ({
  store,
  installer,
  mode = 'install',
  samplePrompts = [],
  exitLabel = 'Continue',
  confirmInstall = false,
}: McpScreenProps) => {
  useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot(),
  );

  // Keep stdin active from mount so Windows cmd.exe doesn't drop
  // the first keypress when a picker appears after detection.
  useInput(() => undefined);

  const isRemove = mode === 'remove';

  const [phase, setPhase] = useState<Phase>(Phase.Detecting);
  const [clients, setClients] = useState<McpClientInfo[]>([]);
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [mcpResults, setMcpResults] = useState<McpClientResult[]>([]);
  const [pluginResults, setPluginResults] = useState<McpClientResult[]>([]);
  // Detection and the remove call can both blow up. Keep the reason so a crash
  // reads as a crash instead of as "you have nothing installed".
  const [detectError, setDetectError] = useState<string | null>(null);
  const [flowError, setFlowError] = useState<string | null>(null);
  const [loginCommands, setLoginCommands] = useState<string[]>([]);
  // The action that finishes the screen once the user has read the results.
  // Held in a ref so the useInput handler inside DoneContinue can invoke the
  // freshest closure without re-registering listeners on every render.
  const finishFlow = useRef<null | (() => void)>(null);
  // What Step 1 installed, so leaving Step 2 completes the step with both.
  const stepOne = useRef<{
    outcome: McpOutcome;
    ready: string[];
    features: 'all' | string[];
    logins: string[];
    failed: string[];
  } | null>(null);
  const [opened, setOpened] = useState<McpClientResult[]>([]);

  // An api-key install bakes the key into the client config — no OAuth ever
  // runs, so those flows never get a login command. OAuth flows ask nothing:
  // access is chosen on the OAuth consent screen.
  const oauthFlow = !store.session.apiKey;

  const localClients = clients.filter((c) => c.kind === 'local');
  const accountClients = clients.filter((c) => c.kind === 'account');
  const twoSteps = localClients.length > 0 && accountClients.length > 0;
  // OAuth: plugin-capable clients get the plugin. Api-key installs write
  // key-authed direct entries only — the plugin's server never carries the key.
  const pluginNames = oauthFlow
    ? localClients.filter((c) => c.supportsPlugin).map((c) => c.name)
    : [];
  // OAuth clients whose existing plugin already serves PostHog: a direct entry
  // next to it would give the editor two copies of every PostHog tool.
  const existingPlugin = (client: McpClientInfo) =>
    oauthFlow &&
    !client.supportsPlugin &&
    client.pluginBundlesMcp &&
    client.pluginInstalled === true;
  const viaPluginNames = [
    ...pluginNames,
    ...localClients.filter(existingPlugin).map((c) => c.name),
  ];

  useEffect(() => {
    void (async () => {
      try {
        const detected = isRemove
          ? await installer.detectInstalled(store.session.localMcp)
          : await installer.detectClients();
        const local = detected.filter((c) => c.kind === 'local');
        if (detected.length === 0) {
          setPhase(Phase.None);
          setTimeout(() => markDone(store, McpOutcome.NoClients), 1500);
        } else if (isRemove) {
          setClients(detected);
          setPhase(Phase.Ask);
        } else if (local.length === 0) {
          setClients(detected);
          setPhase(Phase.Assistants);
        } else if (confirmInstall) {
          setClients(detected);
          setPhase(Phase.Ask);
        } else {
          setClients(detected);
          void installAll(local);
        }
      } catch (err) {
        setDetectError(errorText(err));
        // Long error text — wait for enter instead of a 3s auto-dismiss the
        // user can't finish reading.
        finishFlow.current = doneOnEnter(store, McpOutcome.Failed);
        setPhase(Phase.None);
      }
    })();
  }, [installer]); // eslint-disable-line

  const setRow = (name: string, state: RowState) =>
    setRows((prev) => ({ ...prev, [name]: state }));

  const installDirect = async (
    name: string,
    features: string[],
  ): Promise<McpClientResult[]> => {
    try {
      return await installer.install([name], features, store.session.apiKey);
    } catch (err) {
      return [{ name, status: McpClientStatus.Failed, detail: errorText(err) }];
    }
  };

  const installPluginsFor = async (
    names: string[],
  ): Promise<McpClientResult[]> => {
    try {
      return await installer.installPlugins(names);
    } catch (err) {
      return names.map((name) => ({
        name,
        status: McpClientStatus.Failed,
        detail: errorText(err),
      }));
    }
  };

  // A direct entry for everyone not getting, or already having, a plugin that
  // ships the MCP server (codex's plugin is skills-only; claude's bundles it).
  // TODO(mcp-plugin): drop the `existingPlugin` half once the wizard installs
  // the plugin again; `supportsPlugin` covers it then.
  const needsDirect = (client: McpClientInfo) =>
    !oauthFlow ||
    !client.pluginBundlesMcp ||
    (!client.supportsPlugin && !existingPlugin(client));

  /** The plugin already on the machine, reported as already installed. */
  const existingPluginResults = (local: McpClientInfo[]): McpClientResult[] =>
    local
      .filter(existingPlugin)
      .map((c) => ({ name: c.name, status: McpClientStatus.Unchanged }));

  /** Show the results and arm Enter with what ended up installed. */
  const settle = (
    local: McpClientInfo[],
    mcpResult: McpClientResult[],
    pluginResult: McpClientResult[],
    features: string[],
  ) => {
    // Already-installed counts as installed: the user ends up with a working
    // MCP either way.
    const ready = [
      ...new Set(
        [...mcpResult, ...pluginResult].filter(isOk).map((r) => r.name),
      ),
    ];
    const outcome = ready.length > 0 ? McpOutcome.Installed : McpOutcome.Failed;
    const logins = oauthFlow
      ? pendingLoginCommands(local, mcpResult, pluginResult)
      : [];
    setLoginCommands(logins);
    const failed = clientsThatFailed([...mcpResult, ...pluginResult], ready);
    stepOne.current = {
      outcome,
      ready,
      features: reportFeatures(features),
      logins,
      failed,
    };
    // Reports once per store, so a retry only updates what Enter completes;
    // `mcp install retried` carries the retry's result.
    finishFlow.current = doneOnEnter(
      store,
      outcome,
      ready,
      reportFeatures(features),
      logins,
      installBreakdown(local, [...mcpResult, ...pluginResult]),
      failed,
    );
    setPhase(Phase.Done);
  };

  const installAll = async (local: McpClientInfo[]) => {
    setRows(Object.fromEntries(local.map((c) => [c.name, RowState.Waiting])));
    setPhase(Phase.Working);

    const features = store.mcpFeatures ?? [...ALL_FEATURE_VALUES];
    const plugins = oauthFlow
      ? local.filter((c) => c.supportsPlugin).map((c) => c.name)
      : [];
    const mcpResult: McpClientResult[] = [];
    const pluginResult: McpClientResult[] = existingPluginResults(local);
    setPluginResults([...pluginResult]);

    for (const client of local) {
      if (!needsDirect(client)) continue;
      setRow(client.name, RowState.Installing);
      mcpResult.push(...(await installDirect(client.name, features)));
      setMcpResults([...mcpResult]);
      // A plugin client still has its plugin to come.
      setRow(
        client.name,
        plugins.includes(client.name) ? RowState.Waiting : RowState.Done,
      );
    }

    // One batch, so `mcp plugins installed` stays one event per run.
    if (plugins.length > 0) {
      plugins.forEach((name) => setRow(name, RowState.Installing));
      pluginResult.push(...(await installPluginsFor(plugins)));
      setPluginResults([...pluginResult]);
    }

    setRows(Object.fromEntries(local.map((c) => [c.name, RowState.Done])));
    settle(local, mcpResult, pluginResult, features);
  };

  const retry = async (name: string) => {
    const client = localClients.find((c) => c.name === name);
    if (!client) return;
    const features = store.mcpFeatures ?? [...ALL_FEATURE_VALUES];
    const others = (results: McpClientResult[]) =>
      results.filter((r) => r.name !== name);
    setRow(name, RowState.Installing);
    const mcpResult = needsDirect(client)
      ? [...others(mcpResults), ...(await installDirect(name, features))]
      : mcpResults;
    const pluginResult = pluginNames.includes(name)
      ? [...others(pluginResults), ...(await installPluginsFor([name]))]
      : pluginResults;
    setMcpResults(mcpResult);
    setPluginResults(pluginResult);
    setRow(name, RowState.Done);
    analytics.wizardCapture('mcp install retried', {
      client: name,
      success: [...mcpResult, ...pluginResult].some(
        (r) => r.name === name && isOk(r),
      ),
    });
    settle(localClients, mcpResult, pluginResult, features);
  };

  /** Leave Step 1: on to the AI assistants, or out when there are none. */
  const leaveStepOne = () => {
    if (accountClients.length > 0) setPhase(Phase.Assistants);
    else finishFlow.current?.();
  };

  // A second Enter can land before the list redraws; open each page once.
  const openedNames = useRef(new Set<string>());

  const openAssistant = async (name: string) => {
    if (openedNames.current.has(name)) return;
    openedNames.current.add(name);
    let result: McpClientResult[];
    try {
      result = await installer.install([name]);
    } catch (err) {
      result = [
        { name, status: McpClientStatus.Failed, detail: errorText(err) },
      ];
    }
    analytics.wizardCapture('mcp assistant opened', {
      client: name,
      opened: result.some(isOk),
    });
    setOpened((prev) => [...prev, ...result]);
  };

  /** Complete the step with Step 1's installs plus the assistants opened. */
  const leaveAssistants = () => {
    const openedNames = opened.filter(isOk).map((r) => r.name);
    const one = stepOne.current;
    if (one) {
      markDone(
        store,
        one.outcome === McpOutcome.Installed || openedNames.length === 0
          ? one.outcome
          : McpOutcome.Installed,
        [...one.ready, ...openedNames],
        one.features,
        one.logins,
        one.failed,
      );
      return;
    }
    // `mcp complete` counts coding agents only, and there were none; the
    // assistants are counted by `mcp assistant opened`.
    store.reportMcpOutcome(McpOutcome.NoClients, []);
    markDone(
      store,
      openedNames.length > 0 ? McpOutcome.Installed : McpOutcome.Skipped,
      openedNames,
    );
  };

  useKeyBindings(
    'mcp-assistants-skip',
    phase === Phase.Assistants
      ? [
          {
            match: KeyMatch.Escape,
            label: 'esc',
            action: 'skip',
            handler: leaveAssistants,
          },
        ]
      : [],
  );

  /** The user declined the install: write nothing, and go on to the assistants. */
  const declineInstall = () => {
    if (accountClients.length === 0) {
      markDone(store, McpOutcome.Skipped);
      return;
    }
    stepOne.current = {
      outcome: McpOutcome.Skipped,
      ready: [],
      features: reportFeatures(store.mcpFeatures ?? [...ALL_FEATURE_VALUES]),
      logins: [],
    };
    setPhase(Phase.Assistants);
  };

  // The pickers have no escape binding of their own; esc removes or installs
  // nothing.
  useKeyBindings(
    'mcp-remove-cancel',
    phase === Phase.Ask
      ? [
          {
            match: KeyMatch.Escape,
            label: 'esc',
            action: 'cancel',
            handler: isRemove
              ? () => markDone(store, McpOutcome.Skipped)
              : declineInstall,
          },
        ]
      : [],
  );

  const doRemove = async (names: string[]) => {
    setPhase(Phase.Working);
    let result: McpClientResult[] = [];
    try {
      result = await installer.remove(names, store.session.localMcp);
    } catch (err) {
      setFlowError(errorText(err));
    }
    setMcpResults(result);
    const removed = result.filter(isOk).map((r) => r.name);
    const outcome =
      removed.length > 0 ? McpOutcome.Installed : McpOutcome.Failed;
    finishFlow.current = doneOnEnter(
      store,
      outcome,
      removed,
      undefined,
      [],
      undefined,
      clientsThatFailed(result, removed),
    );
    setPhase(Phase.Done);
  };

  const allResults = [...mcpResults, ...pluginResults];
  const readyCount = localClients.filter((c) =>
    allResults.some((r) => r.name === c.name && isOk(r)),
  ).length;
  const installSucceeded = !isRemove && readyCount > 0;
  const failedNames = localClients
    .filter(
      (c) =>
        rows[c.name] === RowState.Done &&
        allResults.some(
          (r) => r.name === c.name && r.status === McpClientStatus.Failed,
        ),
    )
    .map((c) => c.name);
  const retrying = Object.values(rows).includes(RowState.Installing);

  const heading = isRemove
    ? 'Remove the PostHog MCP'
    : phase === Phase.Ask
    ? 'Add the PostHog MCP to your coding agents?'
    : phase === Phase.Assistants
    ? 'Connect PostHog to your AI assistants'
    : phase !== Phase.Done
    ? 'Adding the PostHog MCP to your coding agents'
    : readyCount === 0
    ? "Couldn't add the PostHog MCP to your coding agents"
    : readyCount === localClients.length
    ? `The PostHog MCP is ready in ${plural(readyCount, 'coding agent')}`
    : `The PostHog MCP is ready in ${readyCount} of ${plural(
        localClients.length,
        'coding agent',
      )}`;

  const stepLabel = isRemove
    ? null
    : phase === Phase.Assistants
    ? twoSteps
      ? 'Step 2 of 2 · AI assistants'
      : 'AI assistants'
    : twoSteps
    ? 'Step 1 of 2 · Coding agents'
    : null;
  // Step 1 leaves the screen only when no AI assistant step follows.
  const stepOneExit = accountClients.length > 0 ? 'Continue' : exitLabel;
  const assistantOptions = [
    ...accountClients
      .filter((c) => !opened.some((r) => r.name === c.name))
      .map((c) => ({
        label: c.name,
        value: c.name,
        hint: 'opens in your browser',
        prominent: true,
      })),
    { label: exitLabel, value: CONTINUE, spaced: true },
  ];

  const removedNow = namesWithStatus(mcpResults, McpClientStatus.Changed);
  const alreadyRemoved = namesWithStatus(mcpResults, McpClientStatus.Unchanged);
  // A failure the user can act on — the name alone says nothing, so carry the
  // reason the underlying CLI or file write gave us.
  const removeFailures = mcpResults
    .filter((r) => r.status === McpClientStatus.Failed)
    .map((r) => (r.detail ? `${r.name} — ${r.detail}` : r.name));

  return (
    <Box flexDirection="column" flexGrow={1}>
      {stepLabel && <Text dimColor>{stepLabel}</Text>}
      <Text bold color={Colors.accent}>
        {heading}
      </Text>

      <Box marginTop={1} flexDirection="column">
        {phase === Phase.Detecting && (
          <Text dimColor>
            {isRemove
              ? 'Looking for coding agents with the PostHog MCP...'
              : 'Looking for coding agents...'}
          </Text>
        )}

        {phase === Phase.None &&
          (detectError ? (
            <Box flexDirection="column">
              <Text color="red" bold>
                {'✖'} Couldn&apos;t check which editors are installed
              </Text>
              <Text dimColor> {detectError}</Text>
              <Text dimColor>
                {' '}
                Run with --debug for the full output, or report it at
                github.com/PostHog/wizard/issues.
              </Text>
              <DoneContinue onContinue={() => finishFlow.current?.()} />
            </Box>
          ) : (
            <Text dimColor>
              {isRemove
                ? 'No coding agent has the PostHog MCP installed. Skipping...'
                : 'No supported coding agents detected. Skipping...'}
            </Text>
          ))}

        {phase === Phase.Ask && !isRemove && (
          <Box flexDirection="column">
            <Box marginBottom={1} flexDirection="column">
              <Text>
                Found {plural(localClients.length, 'coding agent')}:{' '}
                {localClients.map((c) => c.name).join(', ')}.
              </Text>
              <Text dimColor>
                Adding it writes a posthog server to each agent&apos;s own
                config, outside this project.
              </Text>
            </Box>
            <PickerMenu
              options={[
                { label: 'Add the PostHog MCP', value: 'install' },
                { label: 'Skip', value: 'skip' },
              ]}
              onSelect={(value) => {
                const picked = Array.isArray(value) ? value[0] : value;
                if (picked === 'install') void installAll(localClients);
                else declineInstall();
              }}
            />
          </Box>
        )}

        {phase === Phase.Ask && isRemove && (
          <PickerMenu
            message="Select the coding agents to remove the PostHog MCP from"
            mode="multi"
            options={clients.map((c) => ({
              label: c.name,
              value: c.name,
              // What removal will touch, whatever the wizard installs today.
              hint: c.pluginInstalled ? 'plugin + MCP' : 'MCP',
            }))}
            onSelect={(selected) => {
              const names = Array.isArray(selected) ? selected : [selected];
              // Confirming with nothing ticked removes nothing.
              if (names.length === 0) markDone(store, McpOutcome.Skipped);
              else void doRemove(names);
            }}
          />
        )}

        {phase === Phase.Working && isRemove && (
          <Box flexDirection="row" gap={1}>
            <Text dimColor>Removing MCP server...</Text>
            <Spinner />
          </Box>
        )}

        {phase === Phase.Working && !isRemove && (
          <Box flexDirection="column">
            <Box marginBottom={1}>
              <Text dimColor>
                Found {plural(localClients.length, 'coding agent')}. Setting
                each one up on this computer.
              </Text>
            </Box>
            <ClientRows
              clients={localClients}
              rows={rows}
              results={allResults}
              pluginNames={viaPluginNames}
            />
          </Box>
        )}

        {phase === Phase.Done && !isRemove && (
          <Box flexDirection="column">
            <Box marginBottom={1}>
              <ClientRows
                clients={localClients}
                rows={rows}
                results={allResults}
                pluginNames={viaPluginNames}
              />
            </Box>
            {loginCommands.length > 0 && (
              <Box flexDirection="column" marginBottom={1}>
                {/* A step still to do, so not the green of the results. */}
                <Text>Authenticate to finish (opens your browser):</Text>
                {loginCommands.map((command) => (
                  <Text key={command}>
                    {'  '}
                    <Text dimColor>$ </Text>
                    <Text bold color={Colors.primary}>
                      {command}
                    </Text>
                  </Text>
                ))}
              </Box>
            )}
            {installSucceeded && samplePrompts.length > 0 && (
              <Box flexDirection="column" marginBottom={1}>
                <Text>Open one and try a prompt like:</Text>
                {samplePrompts.map((prompt) => (
                  <Text key={prompt}>
                    {'  '}
                    <Text color={Colors.primary}>
                      {Icons.triangleSmallRight}
                    </Text>{' '}
                    <Text dimColor>{prompt}</Text>
                  </Text>
                ))}
              </Box>
            )}
            {readyCount < localClients.length && (
              <Text dimColor>
                Run with --debug for the full output, or report it at
                github.com/PostHog/wizard/issues.
              </Text>
            )}
            {installSucceeded && (
              <>
                <Text dimColor>
                  Take the guided tour anytime with{' '}
                  <Text bold>
                    {mcpTutorialCommandLine(store.session.noTelemetry)}
                  </Text>
                </Text>
                <Text dimColor>
                  To remove it, exit and run{' '}
                  <Text bold>{wizardCommand()} mcp remove</Text>.
                </Text>
              </>
            )}
            {retrying ? null : failedNames.length > 0 ? (
              <Box marginTop={1}>
                <PickerMenu
                  key={failedNames.join(',')}
                  options={[
                    { label: stepOneExit, value: CONTINUE },
                    ...failedNames.map((name) => ({
                      label: `Retry ${name}`,
                      value: name,
                    })),
                  ]}
                  onSelect={(value) => {
                    const picked = Array.isArray(value) ? value[0] : value;
                    if (picked === CONTINUE) leaveStepOne();
                    else if (picked) void retry(picked);
                  }}
                />
              </Box>
            ) : (
              <DoneContinue onContinue={leaveStepOne} label={stepOneExit} />
            )}
          </Box>
        )}

        {phase === Phase.Assistants && (
          <Box flexDirection="column">
            <Box flexDirection="column" marginBottom={1}>
              <Text>
                Connect PostHog to your chat apps and AI assistants. Sign in to
                your account and connect.
              </Text>
            </Box>
            {opened.map((r) => {
              const client = accountClients.find((c) => c.name === r.name);
              return isOk(r) ? (
                <Box key={r.name} flexDirection="column" marginBottom={1}>
                  <Text>
                    {'  '}
                    <Text color="green">{'\u2714'}</Text> {r.name}{' '}
                    <Text color="green">Opened in your browser</Text>
                  </Text>
                  {client?.finish && (
                    <>
                      <Text dimColor>
                        {'    '}
                        {client.finish.instruction}
                      </Text>
                      <Text>
                        {'    '}
                        <Text dimColor>Didn&apos;t open? </Text>
                        <Text color="cyan">{client.finish.url}</Text>
                      </Text>
                    </>
                  )}
                </Box>
              ) : (
                <Box key={r.name} flexDirection="column" marginBottom={1}>
                  <Text>
                    {'  '}
                    <Text color="red">{'\u2716'}</Text> {r.name}{' '}
                    <Text color="red">Couldn&apos;t open</Text>
                  </Text>
                  {r.detail && (
                    <Text dimColor>
                      {'    '}
                      {r.detail}
                    </Text>
                  )}
                </Box>
              );
            })}
            <PickerMenu
              key={opened.map((r) => r.name).join(',')}
              options={assistantOptions}
              onSelect={(value) => {
                const picked = Array.isArray(value) ? value[0] : value;
                if (picked === CONTINUE) leaveAssistants();
                else if (picked) void openAssistant(picked);
              }}
            />
          </Box>
        )}

        {phase === Phase.Done && isRemove && (
          <Box flexDirection="column">
            {removedNow.length + alreadyRemoved.length + removeFailures.length >
            0 ? (
              <>
                <ResultGroup
                  title="MCP server removed from:"
                  items={removedNow}
                  color="green"
                  icon={'✔'}
                />
                <ResultGroup
                  title="No PostHog entry left to remove for:"
                  items={alreadyRemoved}
                  color="green"
                  icon={'✔'}
                  note="It was already gone, so nothing was changed."
                />
                <ResultGroup
                  title="Couldn't remove from:"
                  items={removeFailures}
                  color="red"
                  icon={'✖'}
                  note="Run with --debug for the full output, or report it at github.com/PostHog/wizard/issues."
                />
              </>
            ) : flowError ? (
              <Box flexDirection="column">
                <Text color="red" bold>
                  {'✖'} Removal failed
                </Text>
                <Text dimColor> {flowError}</Text>
                <Text dimColor>
                  {' '}
                  Run with --debug for the full output, or report it at
                  github.com/PostHog/wizard/issues.
                </Text>
              </Box>
            ) : (
              <Text dimColor>
                Nothing to remove {'—'} the PostHog MCP server wasn&apos;t
                configured for any editor.
              </Text>
            )}
            <DoneContinue onContinue={() => finishFlow.current?.()} />
          </Box>
        )}
      </Box>
    </Box>
  );
};
