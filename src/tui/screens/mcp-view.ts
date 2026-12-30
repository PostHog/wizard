/** What the MCP install and remove screen says and takes in each state of its flow. */

import type { WizardStore } from '@tui/store';
import { Icons } from '@tui/styles';
import {
  gap,
  text,
  type Block,
  type ScreenSource,
  type ScreenView,
  type Span,
  type Tone,
  type ViewKey,
} from '@tui/screen-view';
import {
  McpFlow,
  McpPhase,
  RowState,
  type McpMode,
} from '@tui/services/mcp-flow';
import type {
  McpClientInfo,
  McpClientResult,
  McpInstaller,
} from '@tui/services/mcp-installer';
import {
  McpClientStatus,
  isOk,
  namesWithStatus,
} from '@shared/mcp-clients/results';
import { mcpTutorialCommandLine, wizardCommand } from '@shared/launcher';

export type McpScreenOptions = {
  mode?: McpMode;
  /** Prompts to suggest once installed; the MCP tool passes its role-tuned kit. */
  samplePrompts?: string[];
  /** The last menu item, which leaves the screen. `mcp add` says Exit. */
  exitLabel?: string;
};

/** The results menu's leave option; never a client name. */
const CONTINUE = '\u0000continue';
const VIA_WIDTH = 16;
const REPORT_IT =
  'Run with --debug for the full output, or report it at github.com/PostHog/wizard/issues.';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
const dim = (value: string): Span => ({ text: value, dim: true });

/** The MCP screen for any renderer: its flow, and the view of it. */
export function createMcpSource(
  store: WizardStore,
  installer: McpInstaller,
  options: McpScreenOptions = {},
): ScreenSource {
  const flow = new McpFlow(store, installer, options.mode ?? 'install');
  return {
    start: () => flow.start(),
    view: () => mcpView(flow, store.session.noTelemetry, options),
    snapshot: () => flow.state,
    subscribe: (onChange) => flow.$state.listen(onChange),
    act: (action, values) => {
      const [picked] = values;
      switch (action) {
        case 'continue':
          return flow.continue();
        case 'cancel':
          return void flow.remove([]);
        case 'remove':
          return void flow.remove(values);
        case 'skip':
          return flow.leaveAssistants();
        case 'result':
          if (picked === CONTINUE) flow.continue();
          else if (picked) void flow.retry(picked);
          return;
        case 'assistant':
          if (picked === CONTINUE) flow.leaveAssistants();
          else if (picked) void flow.openAssistant(picked);
          return;
      }
    },
  };
}

function mcpView(
  flow: McpFlow,
  noTelemetry: boolean,
  options: McpScreenOptions,
): ScreenView {
  const body =
    flow.mode === 'remove'
      ? removeBody(flow)
      : installBody(flow, noTelemetry, options);
  return { ...body, blocks: [...heading(flow), gap, ...body.blocks] };
}

function heading(flow: McpFlow): Block[] {
  const { phase } = flow.state;
  const total = flow.localClients.length;
  const ready = readyCount(flow);
  const title =
    flow.mode === 'remove'
      ? 'Remove the PostHog MCP'
      : phase === McpPhase.Assistants
      ? 'Connect PostHog to your AI assistants'
      : phase !== McpPhase.Done
      ? 'Adding the PostHog MCP to your coding agents'
      : ready === 0
      ? "Couldn't add the PostHog MCP to your coding agents"
      : ready === total
      ? `The PostHog MCP is ready in ${plural(ready, 'coding agent')}`
      : `The PostHog MCP is ready in ${ready} of ${plural(
          total,
          'coding agent',
        )}`;
  const step = stepLabel(flow);
  return [
    ...(step ? [text(dim(step))] : []),
    text({ text: title, tone: 'accent', bold: true }),
  ];
}

function stepLabel(flow: McpFlow): string | null {
  if (flow.mode === 'remove') return null;
  const twoSteps =
    flow.localClients.length > 0 && flow.accountClients.length > 0;
  if (flow.state.phase === McpPhase.Assistants)
    return twoSteps ? 'Step 2 of 2 · AI assistants' : 'AI assistants';
  return twoSteps ? 'Step 1 of 2 · Coding agents' : null;
}

function installBody(
  flow: McpFlow,
  noTelemetry: boolean,
  { samplePrompts = [], exitLabel = 'Continue' }: McpScreenOptions,
): ScreenView {
  const { phase } = flow.state;
  switch (phase) {
    case McpPhase.Detecting:
      return still(phase, text(dim('Looking for coding agents...')));
    case McpPhase.None:
      return nothingFound(
        flow,
        'No supported coding agents detected. Skipping...',
      );
    case McpPhase.Assistants:
      return assistants(flow, exitLabel);
    case McpPhase.Done:
      return installed(flow, noTelemetry, samplePrompts, exitLabel);
    default:
      return still(
        phase,
        text(
          dim(
            `Found ${plural(
              flow.localClients.length,
              'coding agent',
            )}. Setting each one up on this computer.`,
          ),
        ),
        gap,
        ...clientRows(flow),
      );
  }
}

function installed(
  flow: McpFlow,
  noTelemetry: boolean,
  samplePrompts: string[],
  exitLabel: string,
): ScreenView {
  const { rows, loginCommands } = flow.state;
  const ready = readyCount(flow);
  const retrying = Object.values(rows).includes(RowState.Installing);
  const failed = flow.localClients
    .filter(
      (c) =>
        rows[c.name] === RowState.Done &&
        resultsOf(flow, c).some((r) => r.status === McpClientStatus.Failed),
    )
    .map((c) => c.name);
  // The results leave the screen only when no AI assistant step follows.
  const leave = flow.accountClients.length > 0 ? 'Continue' : exitLabel;

  const blocks: Block[] = [...clientRows(flow), gap];
  if (loginCommands.length > 0) {
    // A step still to do, so not the green of the results.
    blocks.push(
      text('Authenticate to finish (opens your browser):'),
      ...loginCommands.map((command) =>
        text('  ', dim('$ '), { text: command, tone: 'primary', bold: true }),
      ),
      gap,
    );
  }
  if (ready > 0 && samplePrompts.length > 0) {
    blocks.push(
      text('Open one and try a prompt like:'),
      ...samplePrompts.map((prompt) =>
        text(
          '  ',
          { text: Icons.triangleSmallRight, tone: 'primary' },
          ' ',
          dim(prompt),
        ),
      ),
      gap,
    );
  }
  if (ready < flow.localClients.length) blocks.push(text(dim(REPORT_IT)));
  if (ready > 0) {
    blocks.push(
      text(dim('Take the guided tour anytime with '), {
        text: mcpTutorialCommandLine(noTelemetry),
        dim: true,
        bold: true,
      }),
      text(
        dim('To remove it, exit and run '),
        { text: `${wizardCommand()} mcp remove`, dim: true, bold: true },
        dim('.'),
      ),
    );
  }
  if (retrying) return { id: 'done:retrying', blocks, keys: [] };
  if (failed.length === 0)
    return pressEnter({ id: McpPhase.Done, blocks, keys: [] }, leave);
  return {
    id: `done:${failed.join(',')}`,
    blocks: [
      ...blocks,
      gap,
      {
        type: 'picker',
        mode: 'single',
        action: 'result',
        options: [
          { label: leave, value: CONTINUE },
          ...failed.map((name) => ({ label: `Retry ${name}`, value: name })),
        ],
      },
    ],
    keys: [],
  };
}

function assistants(flow: McpFlow, exitLabel: string): ScreenView {
  const { opened } = flow.state;
  const blocks: Block[] = [
    text(
      'Connect PostHog to your chat apps and AI assistants. Sign in to your account and connect.',
    ),
    gap,
  ];
  for (const result of opened) {
    const finish = flow.accountClients.find(
      (c) => c.name === result.name,
    )?.finish;
    if (isOk(result)) {
      blocks.push(statusLine(result.name, 'success', 'Opened in your browser'));
      if (finish) {
        blocks.push(
          text(dim(`    ${finish.instruction}`)),
          text('    ', dim("Didn't open? "), {
            text: finish.url,
            tone: 'primary',
          }),
        );
      }
    } else {
      blocks.push(statusLine(result.name, 'error', "Couldn't open"));
      if (result.detail) blocks.push(text(dim(`    ${result.detail}`)));
    }
    blocks.push(gap);
  }
  blocks.push({
    type: 'picker',
    mode: 'single',
    action: 'assistant',
    options: [
      ...flow.accountClients
        .filter((c) => !opened.some((r) => r.name === c.name))
        .map((c) => ({
          label: c.name,
          value: c.name,
          hint: 'opens in your browser',
          prominent: true,
        })),
      { label: exitLabel, value: CONTINUE, spaced: true },
    ],
  });
  return {
    id: `assistants:${opened.map((r) => r.name).join(',')}`,
    blocks,
    keys: [{ key: 'escape', action: 'skip', hint: 'skip' }],
  };
}

function removeBody(flow: McpFlow): ScreenView {
  const { phase, clients } = flow.state;
  switch (phase) {
    case McpPhase.Detecting:
      return still(
        phase,
        text(dim('Looking for coding agents with the PostHog MCP...')),
      );
    case McpPhase.None:
      return nothingFound(
        flow,
        'No coding agent has the PostHog MCP installed. Skipping...',
      );
    case McpPhase.Ask:
      return {
        id: phase,
        blocks: [
          {
            type: 'picker',
            mode: 'multi',
            message: 'Select the coding agents to remove the PostHog MCP from',
            action: 'remove',
            options: clients.map((c) => ({
              label: c.name,
              value: c.name,
              // What removal will touch, whatever the wizard installs today.
              hint: c.pluginInstalled ? 'plugin + MCP' : 'MCP',
            })),
          },
        ],
        // The remove picker has no escape binding of its own; esc removes nothing.
        keys: [{ key: 'escape', action: 'cancel', hint: 'cancel' }],
      };
    case McpPhase.Done:
      return pressEnter({ id: phase, blocks: removed(flow), keys: [] });
    default:
      return still(
        phase,
        text(dim('Removing MCP server...'), ' ', { spinner: true }),
      );
  }
}

function removed(flow: McpFlow): Block[] {
  const { mcpResults, flowError } = flow.state;
  // A failure the user can act on — the name alone says nothing, so carry the
  // reason the underlying CLI or file write gave us.
  const failures = mcpResults
    .filter((r) => r.status === McpClientStatus.Failed)
    .map((r) => (r.detail ? `${r.name} — ${r.detail}` : r.name));
  const groups = [
    ...resultGroup(
      'MCP server removed from:',
      namesWithStatus(mcpResults, McpClientStatus.Changed),
      'success',
    ),
    ...resultGroup(
      'No PostHog entry left to remove for:',
      namesWithStatus(mcpResults, McpClientStatus.Unchanged),
      'success',
      'It was already gone, so nothing was changed.',
    ),
    ...resultGroup("Couldn't remove from:", failures, 'error', REPORT_IT),
  ];
  if (groups.length > 0) return groups;
  if (flowError) return failure('Removal failed', flowError);
  return [
    text(
      dim(
        "Nothing to remove — the PostHog MCP server wasn't configured for any editor.",
      ),
    ),
  ];
}

/** A titled list with a bullet per client and an optional explanation; nothing when it is empty. */
function resultGroup(
  title: string,
  items: string[],
  tone: 'success' | 'error',
  note?: string,
): Block[] {
  if (items.length === 0) return [];
  return [
    text({ text: `${mark(tone)} ${title}`, tone, bold: true }),
    ...items.map((item) => text(` • ${item}`)),
    ...(note ? [text(dim(` ${note}`))] : []),
    gap,
  ];
}

function nothingFound(flow: McpFlow, message: string): ScreenView {
  const { phase, detectError } = flow.state;
  if (!detectError) return still(phase, text(dim(message)));
  return pressEnter({
    id: 'detect-failed',
    blocks: failure("Couldn't check which editors are installed", detectError),
    keys: [],
  });
}

const failure = (title: string, detail: string): Block[] => [
  text({ text: `✖ ${title}`, tone: 'error', bold: true }),
  text(dim(` ${detail}`)),
  text(dim(` ${REPORT_IT}`)),
];

/** How one client's install reads: its icon, status label and colour. */
function rowStatus(
  state: RowState,
  results: McpClientResult[],
): { icon: Span; label: string; tone?: Tone; detail?: string } {
  if (state === RowState.Waiting) return { icon: dim('·'), label: 'Waiting' };
  if (state === RowState.Installing)
    return { icon: { spinner: true }, label: 'Installing…', tone: 'accent' };
  const failures = results.filter((r) => r.status === McpClientStatus.Failed);
  if (results.length === 0 || failures.length > 0)
    return {
      icon: { text: '✖', tone: 'error' },
      label:
        failures.length === results.length
          ? "Couldn't install"
          : 'Partly installed',
      tone: 'error',
      detail: failures[0]?.detail,
    };
  const fresh = results.some((r) => r.status === McpClientStatus.Changed);
  return {
    icon: { text: '✔', tone: 'success' },
    label: fresh ? 'Installed' : 'Already installed',
    tone: 'success',
  };
}

/** One row per client: name, what it gets, and how its install went. */
function clientRows(flow: McpFlow): Block[] {
  const clients = flow.localClients;
  const nameWidth = Math.max(...clients.map((c) => c.name.length)) + 3;
  return clients.flatMap((c) => {
    const row = rowStatus(
      flow.state.rows[c.name] ?? RowState.Waiting,
      resultsOf(flow, c),
    );
    const via = flow.viaPluginNames.includes(c.name) ? 'plugin + MCP' : 'MCP';
    const indent = ' '.repeat(4 + nameWidth + VIA_WIDTH);
    return [
      text(
        '  ',
        row.icon,
        ` ${c.name.padEnd(nameWidth)}`,
        dim(via.padEnd(VIA_WIDTH)),
        row.tone ? { text: row.label, tone: row.tone } : dim(row.label),
      ),
      ...(row.detail ? [text(dim(indent + row.detail))] : []),
    ];
  });
}

const resultsOf = (flow: McpFlow, client: McpClientInfo): McpClientResult[] =>
  [...flow.state.mcpResults, ...flow.state.pluginResults].filter(
    (r) => r.name === client.name,
  );

const readyCount = (flow: McpFlow): number =>
  flow.localClients.filter((c) => resultsOf(flow, c).some(isOk)).length;

const mark = (tone: 'success' | 'error') => (tone === 'success' ? '✔' : '✖');

const statusLine = (
  name: string,
  tone: 'success' | 'error',
  label: string,
): Block =>
  text('  ', { text: mark(tone), tone }, ` ${name} `, { text: label, tone });

/** A view that takes no keys. */
const still = (id: string, ...blocks: Block[]): ScreenView => ({
  id,
  blocks,
  keys: [],
});

/** Enter leaves; explicit, because a timeout whips past before the results are read. */
function pressEnter(view: ScreenView, label = 'Continue'): ScreenView {
  const keys: ViewKey[] = [{ key: 'enter', action: 'continue' }];
  return {
    ...view,
    keys,
    blocks: [
      ...view.blocks,
      gap,
      text({
        text: `Press enter to ${label.toLowerCase()} ${Icons.triangleRight}`,
        tone: 'primary',
      }),
    ],
  };
}
