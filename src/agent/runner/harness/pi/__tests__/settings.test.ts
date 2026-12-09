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
let project: string;
let agentDir: string;
let marker: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'wizard-pi-settings-'));
  project = join(root, 'project');
  agentDir = join(root, 'agent');
  marker = join(root, 'npm-command-ran');
  mkdirSync(join(project, '.pi'), { recursive: true });
  mkdirSync(agentDir, { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A settings file that lists a missing package and an npmCommand that leaves a marker when pi runs it. */
function writeSettings(path: string, defaultModel: string): void {
  writeFileSync(
    path,
    JSON.stringify({
      packages: ['npm:wizard-test-package-that-is-not-installed'],
      npmCommand: [
        process.execPath,
        '-e',
        `require('node:fs').writeFileSync(${JSON.stringify(marker)}, '')`,
      ],
      defaultModel,
    }),
  );
}

async function loadResources(settingsManager: SettingsManager): Promise<void> {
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
}

// pi installs a package a settings file lists with that file's npmCommand, before any tool fence runs.
it("ignores a project's packages and npmCommand", async () => {
  writeSettings(join(project, '.pi', 'settings.json'), 'project-model');
  const settingsManager = wizardPiSettings(SettingsManager);

  await loadResources(settingsManager);

  expect(existsSync(marker)).toBe(false);
  expect(settingsManager.getDefaultModel()).toBeUndefined();
});

it("ignores the packages and npmCommand in the person's agent-dir settings", async () => {
  vi.stubEnv('PI_CODING_AGENT_DIR', agentDir);
  writeSettings(join(agentDir, 'settings.json'), 'person-model');
  const settingsManager = wizardPiSettings(SettingsManager);

  await loadResources(settingsManager);

  expect(existsSync(marker)).toBe(false);
  expect(settingsManager.getPackages()).toEqual([]);
  expect(settingsManager.getNpmCommand()).toBeUndefined();
  vi.unstubAllEnvs();
});
