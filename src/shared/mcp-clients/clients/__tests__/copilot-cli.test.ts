import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CopilotCLIMCPClient } from '@shared/mcp-clients/clients/copilot-cli';
import { findTrustedCommand } from '@shared/trusted-command';

vi.mock('os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('os')>()),
  homedir: vi.fn(),
}));
vi.mock('@shared/trusted-command', () => ({ findTrustedCommand: vi.fn() }));

describe('CopilotCLIMCPClient', () => {
  let home: string;
  const configPath = () => path.join(home, '.copilot', 'mcp-config.json');
  const readConfig = () => JSON.parse(fs.readFileSync(configPath(), 'utf8'));

  beforeEach(() => {
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'copilot-')));
    vi.mocked(os.homedir).mockReturnValue(home);
    vi.mocked(findTrustedCommand).mockReset();
    vi.stubEnv('COPILOT_HOME', '');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(home, { recursive: true, force: true });
  });

  describe('isClientSupported', () => {
    it('is supported when a trusted copilot command is found', async () => {
      vi.mocked(findTrustedCommand).mockReturnValue({
        executable: '/usr/local/bin/copilot',
        prefixArgs: [],
        env: {},
      });
      await expect(new CopilotCLIMCPClient().isClientSupported()).resolves.toBe(
        true,
      );
      expect(findTrustedCommand).toHaveBeenCalledWith('copilot');
    });

    it('is not supported without the command, even if ~/.copilot exists', async () => {
      vi.mocked(findTrustedCommand).mockReturnValue(null);
      fs.mkdirSync(path.join(home, '.copilot'));
      await expect(new CopilotCLIMCPClient().isClientSupported()).resolves.toBe(
        false,
      );
    });
  });

  describe('getConfigPath', () => {
    it('defaults to ~/.copilot/mcp-config.json', async () => {
      await expect(new CopilotCLIMCPClient().getConfigPath()).resolves.toBe(
        configPath(),
      );
    });

    it('follows COPILOT_HOME', async () => {
      vi.stubEnv('COPILOT_HOME', path.join(home, 'custom'));
      await expect(new CopilotCLIMCPClient().getConfigPath()).resolves.toBe(
        path.join(home, 'custom', 'mcp-config.json'),
      );
    });
  });

  describe('addServer', () => {
    it('writes an http entry with the bearer header in API key mode', async () => {
      await expect(
        new CopilotCLIMCPClient().addServer('phx_test'),
      ).resolves.toEqual({ success: true });
      const entry = readConfig().mcpServers.posthog;
      expect(entry).toMatchObject({
        type: 'http',
        headers: { Authorization: 'Bearer phx_test' },
        tools: ['*'],
      });
      expect(entry.url).toMatch(/^https:\/\/.+\/mcp/);
    });

    it('writes no Authorization header in OAuth mode', async () => {
      await new CopilotCLIMCPClient().addServer();
      expect(readConfig().mcpServers.posthog).not.toHaveProperty('headers');
    });

    it('keeps other servers and reports a repeat add as already installed', async () => {
      fs.mkdirSync(path.dirname(configPath()));
      fs.writeFileSync(
        configPath(),
        JSON.stringify({
          mcpServers: { other: { type: 'http', url: 'https://x' } },
        }),
      );
      const client = new CopilotCLIMCPClient();
      await client.addServer('phx_test');
      await expect(client.addServer('phx_test')).resolves.toEqual({
        success: true,
        alreadyInstalled: true,
      });
      expect(Object.keys(readConfig().mcpServers)).toEqual([
        'other',
        'posthog',
      ]);
      await expect(client.isServerInstalled()).resolves.toBe(true);
    });
  });

  describe('removeServer', () => {
    it('removes only the posthog entry', async () => {
      fs.mkdirSync(path.dirname(configPath()));
      fs.writeFileSync(
        configPath(),
        JSON.stringify({
          mcpServers: { other: { type: 'http', url: 'https://x' } },
        }),
      );
      const client = new CopilotCLIMCPClient();
      await client.addServer('phx_test');
      await expect(client.removeServer()).resolves.toMatchObject({
        success: true,
      });
      expect(Object.keys(readConfig().mcpServers)).toEqual(['other']);
      await expect(client.isServerInstalled()).resolves.toBe(false);
    });
  });
});
