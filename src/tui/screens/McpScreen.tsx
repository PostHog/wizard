/** McpScreen — the MCP server install/remove step, drawn with Ink. Its work is in `McpFlow` and what it says in `mcp-view`. */

import { useState } from 'react';
import type { WizardStore } from '@tui/store';
import type { McpInstaller } from '@tui/services/mcp-installer';
import { SourceScreen } from '@tui/components/SourceScreen';
import { createMcpSource, type McpScreenOptions } from './mcp-view.js';

interface McpScreenProps extends McpScreenOptions {
  store: WizardStore;
  installer: McpInstaller;
}

export const McpScreen = ({ store, installer, ...options }: McpScreenProps) => {
  const [source] = useState(() => createMcpSource(store, installer, options));
  return <SourceScreen source={source} />;
};
