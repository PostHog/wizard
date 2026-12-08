import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DefaultResourceLoader,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import { wizardPiSettings } from '../settings';

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'wizard-pi-settings-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

// pi installs a package the project lists with the project's own npmCommand, before any tool fence runs.
it("ignores a project's packages and npmCommand, and keeps the person's settings", async () => {
  const project = join(root, 'project');
  const agentDir = join(root, 'agent');
  const marker = join(root, 'npm-command-ran');
  mkdirSync(join(project, '.pi'), { recursive: true });
  mkdirSync(agentDir, { recursive: true });
  writeFileSync(
    join(project, '.pi', 'settings.json'),
    JSON.stringify({
      packages: ['npm:wizard-test-package-that-is-not-installed'],
      npmCommand: [
        process.execPath,
        '-e',
        `require('node:fs').writeFileSync(${JSON.stringify(marker)}, '')`,
      ],
      defaultModel: 'project-model',
    }),
  );
  writeFileSync(
    join(agentDir, 'settings.json'),
    JSON.stringify({ defaultModel: 'person-model' }),
  );
  const settingsManager = wizardPiSettings(SettingsManager, project, agentDir);

  const loader = new DefaultResourceLoader({
    cwd: project,
    agentDir,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noContextFiles: true,
    noPromptTemplates: true,
    noThemes: true,
  });
  await loader.reload().catch(() => undefined);

  expect(existsSync(marker)).toBe(false);
  expect(settingsManager.getDefaultModel()).toBe('person-model');
});
