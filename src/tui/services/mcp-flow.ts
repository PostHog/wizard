/**
 * McpFlow — the work behind the MCP install and remove screen, with no UI.
 *
 *   - 'install': detect clients → install in every local client → results
 *     → open the connector page of each account client the user picks
 *   - 'remove': detect installed local clients → pick which → remove
 *
 * Every path ends in `store.setMcpComplete()`.
 */

import { atom } from 'nanostores';
import type { WizardStore, McpInstallBreakdown } from '@tui/store';
import { McpOutcome } from '@shared/run-state';
import { analytics } from '@utils/analytics';
import type {
  McpInstaller,
  McpClientInfo,
  McpClientResult,
} from './mcp-installer.js';
import {
  McpClientStatus,
  isOk,
  summarizeFailure,
} from '@shared/mcp-clients/results';
import {
  ALL_FEATURE_VALUES,
  isAllFeaturesSelected,
} from '@shared/mcp-clients/defaults';

export type McpMode = 'install' | 'remove';

export enum McpPhase {
  Detecting = 'detecting',
  Ask = 'ask',
  Working = 'working',
  Done = 'done',
  Assistants = 'assistants',
  None = 'none',
}

/** Where a client's install has got to. `done` rows read their result. */
export enum RowState {
  Waiting = 'waiting',
  Installing = 'installing',
  Done = 'done',
}

export type McpFlowState = {
  phase: McpPhase;
  clients: McpClientInfo[];
  rows: Record<string, RowState>;
  mcpResults: McpClientResult[];
  pluginResults: McpClientResult[];
  /** Why detection failed, so a crash never reads as "nothing installed". */
  detectError: string | null;
  /** Why the removal failed as a whole. */
  flowError: string | null;
  loginCommands: string[];
  /** The assistants whose connector page the user opened, or failed to. */
  opened: McpClientResult[];
};

/** How long "nothing to do" stays up before the step completes itself. */
const NO_CLIENTS_MS = 1500;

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

/** What the step completes with. */
type Completion = {
  outcome: McpOutcome;
  clients?: string[];
  features?: 'all' | string[];
  logins?: string[];
  failed?: string[];
};

export class McpFlow {
  readonly $state = atom<McpFlowState>({
    phase: McpPhase.Detecting,
    clients: [],
    rows: {},
    mcpResults: [],
    pluginResults: [],
    detectError: null,
    flowError: null,
    loginCommands: [],
    opened: [],
  });
  private started = false;
  /** What leaving the results completes the step with, once they show. */
  private settled: Completion | null = null;
  // A second Enter can land before the list redraws; open each page once.
  private readonly openedNames = new Set<string>();

  constructor(
    private readonly store: WizardStore,
    private readonly installer: McpInstaller,
    readonly mode: McpMode,
  ) {}

  get state(): McpFlowState {
    return this.$state.get();
  }

  get localClients(): McpClientInfo[] {
    return this.state.clients.filter((c) => c.kind === 'local');
  }

  get accountClients(): McpClientInfo[] {
    return this.state.clients.filter((c) => c.kind === 'account');
  }

  /** The clients PostHog reaches through its plugin, whether this run installs it or it was there. */
  get viaPluginNames(): string[] {
    return [
      ...this.pluginNames(this.localClients),
      ...this.localClients
        .filter((c) => this.hasServingPlugin(c))
        .map((c) => c.name),
    ];
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    void this.detect();
  }

  /** Leave the results: on to the AI assistants, or out when there are none. */
  continue(): void {
    if (this.mode === 'install' && this.accountClients.length > 0)
      this.set({ phase: McpPhase.Assistants });
    else if (this.settled) this.complete(this.settled);
  }

  async retry(name: string): Promise<void> {
    const client = this.localClients.find((c) => c.name === name);
    if (!client) return;
    const features = this.features();
    const others = (results: McpClientResult[]) =>
      results.filter((r) => r.name !== name);
    this.setRow(name, RowState.Installing);
    const mcpResults = this.needsDirect(client)
      ? [
          ...others(this.state.mcpResults),
          ...(await this.installDirect(name, features)),
        ]
      : this.state.mcpResults;
    const pluginResults = this.pluginNames([client]).includes(name)
      ? [
          ...others(this.state.pluginResults),
          ...(await this.installPlugins([name])),
        ]
      : this.state.pluginResults;
    this.set({ mcpResults, pluginResults });
    this.setRow(name, RowState.Done);
    analytics.wizardCapture('mcp install retried', {
      client: name,
      success: [...mcpResults, ...pluginResults].some(
        (r) => r.name === name && isOk(r),
      ),
    });
    this.settle(this.localClients, mcpResults, pluginResults, features);
  }

  async openAssistant(name: string): Promise<void> {
    if (this.openedNames.has(name)) return;
    this.openedNames.add(name);
    let result: McpClientResult[];
    try {
      result = await this.installer.install([name]);
    } catch (err) {
      result = [
        { name, status: McpClientStatus.Failed, detail: errorText(err) },
      ];
    }
    analytics.wizardCapture('mcp assistant opened', {
      client: name,
      opened: result.some(isOk),
    });
    this.set({ opened: [...this.state.opened, ...result] });
  }

  /** Complete the step with the coding agents' installs plus the assistants opened. */
  leaveAssistants(): void {
    const opened = this.state.opened.filter(isOk).map((r) => r.name);
    const installed = this.settled;
    if (installed) {
      this.complete({
        ...installed,
        outcome: opened.length === 0 ? installed.outcome : McpOutcome.Installed,
        clients: [...(installed.clients ?? []), ...opened],
      });
      return;
    }
    // `mcp complete` counts coding agents only, and there were none; the
    // assistants are counted by `mcp assistant opened`.
    this.store.reportMcpOutcome(McpOutcome.NoClients, []);
    this.complete({
      outcome: opened.length > 0 ? McpOutcome.Installed : McpOutcome.Skipped,
      clients: opened,
    });
  }

  /** Remove the server from `names`; naming nothing removes nothing. */
  async remove(names: string[]): Promise<void> {
    if (names.length === 0) {
      this.complete({ outcome: McpOutcome.Skipped });
      return;
    }
    this.set({ phase: McpPhase.Working });
    let result: McpClientResult[] = [];
    let flowError: string | null = null;
    try {
      result = await this.installer.remove(names, this.store.session.localMcp);
    } catch (err) {
      flowError = errorText(err);
    }
    const removed = result.filter(isOk).map((r) => r.name);
    this.report({
      outcome: removed.length > 0 ? McpOutcome.Installed : McpOutcome.Failed,
      clients: removed,
      failed: clientsThatFailed(result, removed),
    });
    this.set({ mcpResults: result, flowError, phase: McpPhase.Done });
  }

  private async detect(): Promise<void> {
    try {
      const clients =
        this.mode === 'remove'
          ? await this.installer.detectInstalled(this.store.session.localMcp)
          : await this.installer.detectClients();
      const local = clients.filter((c) => c.kind === 'local');
      if (clients.length === 0) {
        this.set({ phase: McpPhase.None });
        setTimeout(
          () => this.complete({ outcome: McpOutcome.NoClients }),
          NO_CLIENTS_MS,
        );
      } else if (this.mode === 'remove') {
        this.set({ clients, phase: McpPhase.Ask });
      } else if (local.length === 0) {
        this.set({ clients, phase: McpPhase.Assistants });
      } else {
        this.set({ clients });
        void this.installAll(local);
      }
    } catch (err) {
      this.report({ outcome: McpOutcome.Failed });
      this.set({ detectError: errorText(err), phase: McpPhase.None });
    }
  }

  private async installAll(local: McpClientInfo[]): Promise<void> {
    const features = this.features();
    const plugins = this.pluginNames(local);
    const mcpResults: McpClientResult[] = [];
    // A plugin already on the machine counts as already installed.
    const pluginResults: McpClientResult[] = local
      .filter((c) => this.hasServingPlugin(c))
      .map((c) => ({ name: c.name, status: McpClientStatus.Unchanged }));
    this.set({
      rows: Object.fromEntries(local.map((c) => [c.name, RowState.Waiting])),
      phase: McpPhase.Working,
      pluginResults: [...pluginResults],
    });

    for (const client of local) {
      if (!this.needsDirect(client)) continue;
      this.setRow(client.name, RowState.Installing);
      mcpResults.push(...(await this.installDirect(client.name, features)));
      this.set({ mcpResults: [...mcpResults] });
      // A plugin client still has its plugin to come.
      this.setRow(
        client.name,
        plugins.includes(client.name) ? RowState.Waiting : RowState.Done,
      );
    }

    // One batch, so `mcp plugins installed` stays one event per run.
    if (plugins.length > 0) {
      plugins.forEach((name) => this.setRow(name, RowState.Installing));
      pluginResults.push(...(await this.installPlugins(plugins)));
      this.set({ pluginResults: [...pluginResults] });
    }

    this.set({
      rows: Object.fromEntries(local.map((c) => [c.name, RowState.Done])),
    });
    this.settle(local, mcpResults, pluginResults, features);
  }

  /** Report what ended up installed and show the results. */
  private settle(
    local: McpClientInfo[],
    mcpResults: McpClientResult[],
    pluginResults: McpClientResult[],
    features: string[],
  ): void {
    const results = [...mcpResults, ...pluginResults];
    // Already-installed counts as installed: the user ends up with a working
    // MCP either way.
    const ready = [...new Set(results.filter(isOk).map((r) => r.name))];
    const logins = this.oauthFlow
      ? pendingLoginCommands(local, mcpResults, pluginResults)
      : [];
    this.report(
      {
        outcome: ready.length > 0 ? McpOutcome.Installed : McpOutcome.Failed,
        clients: ready,
        features: reportFeatures(features),
        logins,
        failed: clientsThatFailed(results, ready),
      },
      installBreakdown(local, results),
    );
    this.set({ loginCommands: logins, phase: McpPhase.Done });
  }

  // An api-key install bakes the key into the client config — no OAuth ever
  // runs, so those flows never get a login command. OAuth flows ask nothing:
  // access is chosen on the OAuth consent screen.
  private get oauthFlow(): boolean {
    return !this.store.session.apiKey;
  }

  // OAuth: plugin-capable clients get the plugin. Api-key installs write
  // key-authed direct entries only — the plugin's server never carries the key.
  private pluginNames(local: McpClientInfo[]): string[] {
    return this.oauthFlow
      ? local.filter((c) => c.supportsPlugin).map((c) => c.name)
      : [];
  }

  // OAuth clients whose existing plugin already serves PostHog: a direct entry
  // next to it would give the editor two copies of every PostHog tool.
  private hasServingPlugin(client: McpClientInfo): boolean {
    return (
      this.oauthFlow &&
      !client.supportsPlugin &&
      client.pluginBundlesMcp &&
      client.pluginInstalled === true
    );
  }

  // A direct entry for everyone not getting, or already having, a plugin that
  // ships the MCP server (codex's plugin is skills-only; claude's bundles it).
  // TODO(mcp-plugin): drop the `hasServingPlugin` half once the wizard installs
  // the plugin again; `supportsPlugin` covers it then.
  private needsDirect(client: McpClientInfo): boolean {
    return (
      !this.oauthFlow ||
      !client.pluginBundlesMcp ||
      (!client.supportsPlugin && !this.hasServingPlugin(client))
    );
  }

  private features(): string[] {
    return this.store.mcpFeatures ?? [...ALL_FEATURE_VALUES];
  }

  private async installDirect(
    name: string,
    features: string[],
  ): Promise<McpClientResult[]> {
    try {
      return await this.installer.install(
        [name],
        features,
        this.store.session.apiKey,
      );
    } catch (err) {
      return [{ name, status: McpClientStatus.Failed, detail: errorText(err) }];
    }
  }

  private async installPlugins(names: string[]): Promise<McpClientResult[]> {
    try {
      return await this.installer.installPlugins(names);
    } catch (err) {
      return names.map((name) => ({
        name,
        status: McpClientStatus.Failed,
        detail: errorText(err),
      }));
    }
  }

  // Reported as the results show, once per store: a retry only updates what
  // leaving them completes, and `mcp install retried` carries its result.
  private report(
    completion: Completion,
    breakdown?: McpInstallBreakdown,
  ): void {
    this.settled = completion;
    this.store.reportMcpOutcome(
      completion.outcome,
      completion.clients ?? [],
      completion.features,
      breakdown,
    );
  }

  private complete({
    outcome,
    clients = [],
    features,
    logins = [],
    failed = [],
  }: Completion): void {
    this.store.setMcpComplete(outcome, clients, features, logins, failed);
  }

  private setRow(name: string, row: RowState): void {
    this.set({ rows: { ...this.state.rows, [name]: row } });
  }

  private set(patch: Partial<McpFlowState>): void {
    this.$state.set({ ...this.state, ...patch });
  }
}
