/** The MCP tools' TUI: add, remove and the tutorial. */
import { McpOutcome } from '@shared/run-state';
import type { TuiView } from '@tui/tui-state';
import { createMcpSource, type McpScreenOptions } from '@tui/screens/mcp-view';
import { McpScreen } from '@tui/screens/McpScreen';
import type { WizardStore } from '@tui/store';
import type { TuiTool, TuiTools } from '@tui/tools/types';
import { MCP_ADD_FLOW, MCP_REMOVE_FLOW, MCP_TUTORIAL_FLOW } from './flow.js';
import { McpScreenId } from './screen-ids.js';
import { McpSuggestedPromptsScreen } from './screens/McpSuggestedPromptsScreen.js';
import { createMcpSuggestedPromptsServices } from './services/suggested-prompts.js';
import { getRolePrompts } from './services/mcp-role-prompts.js';

export { McpScreenId } from './screen-ids.js';
export type { McpSuggestedPromptsServices } from './services/suggested-prompts.js';

const addOptions = (store: WizardStore): McpScreenOptions => ({
  samplePrompts: getRolePrompts(
    store.session.roleAtOrganization,
    store.session.integration,
  )
    .slice(0, 3)
    .map((p) => p.prompt),
  exitLabel: 'Exit',
});

const removeOptions: McpScreenOptions = { mode: 'remove' };

const views: TuiTool['views'] = {
  [McpScreenId.Add]: (store, services) =>
    createMcpSource(store, services.mcpInstaller, addOptions(store)),
  [McpScreenId.Remove]: (store, services) =>
    createMcpSource(store, services.mcpInstaller, removeOptions),
};

const screens: TuiTool['screens'] = {
  [McpScreenId.Add]: (store, services) => (
    <McpScreen
      store={store}
      installer={services.mcpInstaller}
      {...addOptions(store)}
    />
  ),
  [McpScreenId.Remove]: (store, services) => (
    <McpScreen
      store={store}
      installer={services.mcpInstaller}
      {...removeOptions}
    />
  ),
  [McpScreenId.SuggestedPrompts]: (store) => (
    <McpSuggestedPromptsScreen
      store={store}
      services={createMcpSuggestedPromptsServices(store)}
    />
  ),
};

const shared = { screens, views };

/** Done only when every selected editor changed or was already right. */
const mcpResult = ({
  mcpOutcome,
  mcpFailedClients,
}: TuiView): 'done' | 'error' | null =>
  mcpOutcome === McpOutcome.Failed || mcpFailedClients.length > 0
    ? 'error'
    : mcpOutcome === McpOutcome.Installed
    ? 'done'
    : null;

export const TUI_TOOLS: TuiTools = {
  'mcp-add': { flow: MCP_ADD_FLOW, ...shared, result: mcpResult },
  'mcp-remove': { flow: MCP_REMOVE_FLOW, ...shared, result: mcpResult },
  'mcp-tutorial': { flow: MCP_TUTORIAL_FLOW, ...shared },
};
