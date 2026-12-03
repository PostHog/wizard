import * as path from 'path';
import * as os from 'os';
import { runtimeEnv } from '@env';
import {
  DefaultMCPClient,
  MCPServerConfig,
} from '@shared/mcp-clients/MCPClient';
import { getNativeHTTPServerConfig } from '@shared/mcp-clients/defaults';
import { findTrustedCommand } from '@shared/trusted-command';

export class CopilotCLIMCPClient extends DefaultMCPClient {
  name = 'Copilot CLI';
  private found: boolean | null = null;

  // Locates the CLI without running it; npm shims resolve on Windows too.
  isClientSupported(): Promise<boolean> {
    this.found ??= findTrustedCommand('copilot') !== null;
    return Promise.resolve(this.found);
  }

  getConfigPath(): Promise<string> {
    const home =
      runtimeEnv('COPILOT_HOME') || path.join(os.homedir(), '.copilot');
    return Promise.resolve(path.join(home, 'mcp-config.json'));
  }

  getServerConfig(
    apiKey: string | undefined,
    selectedFeatures?: string[],
    local?: boolean,
  ): MCPServerConfig {
    return {
      type: 'http',
      ...getNativeHTTPServerConfig(apiKey, selectedFeatures, local),
      tools: ['*'],
    };
  }
}
