import { WIZARD_TOOL_NAMES } from '@agent';
import { config } from '@programs/error-tracking-upload-source-maps';
import { buildSourceMapsUploadPrompt } from '@programs/error-tracking-upload-source-maps/prompt';
import type { ProgramSession, RunnerContext } from '@programs/program-contract';
import { SOURCE_MAPS_CONTEXT_KEYS } from '@programs/error-tracking-upload-source-maps';
import { hogMachine } from '@shared/hog-install';
import { HostResolution } from '@shared/host-resolution';

const baseParams = {
  displayName: 'Node.js',
  variant: 'node' as const,
  skillId: 'error-tracking-upload-source-maps-node',
  projectId: 123,
  host: 'https://us.i.posthog.com',
  apiKeyUrl: 'https://us.posthog.com/source-maps-key',
  uiHost: 'https://us.posthog.com',
  reportFile: 'posthog-source-maps-report.md',
};

describe('buildSourceMapsUploadPrompt hand-off report', () => {
  it('instructs the agent to write the report file the outro points at', () => {
    const prompt = buildSourceMapsUploadPrompt(baseParams);

    expect(prompt).toContain('Write the hand-off to');
    expect(prompt).toContain('`posthog-source-maps-report.md`');
  });

  it('pins the report to the wizard working directory for monorepo projects', () => {
    // The outro resolves reportFile against installDir, so a `backend/`
    // scoped run must still write the report at the working directory.
    const prompt = buildSourceMapsUploadPrompt({
      ...baseParams,
      projectPath: 'backend',
    });

    expect(prompt).toContain("WIZARD'S WORKING DIRECTORY");
    expect(prompt).toContain('never prefixed with the selected');
  });
});

describe('buildSourceMapsUploadPrompt env tool contract', () => {
  it('describes the answer check_env_keys actually returns', () => {
    // The prompt used to promise "present/absent", a shape the tool never
    // returned after it started answering { status, foundIn }. A prompt that
    // misdescribes its own tool teaches the agent to misread the result.
    const prompt = buildSourceMapsUploadPrompt(baseParams);

    expect(prompt).toContain('status');
    expect(prompt).toContain('foundIn');
    expect(prompt).not.toContain('present/absent');
  });

  it('warns that a template declaration is not a set credential', () => {
    // This program writes credentials. If it reads a key declared in
    // .env.example as already set, it skips writing the real one.
    const prompt = buildSourceMapsUploadPrompt(baseParams);

    expect(prompt).toMatch(/\.env\.example/);
    expect(prompt).toMatch(/documents a key rather than setting it/);
  });

  it('keeps the never-read-values rule', () => {
    expect(buildSourceMapsUploadPrompt(baseParams)).toMatch(
      /never values|don't read the file directly/,
    );
  });
});

describe('buildSourceMapsUploadPrompt env file paths', () => {
  it('scopes env tools to the selected monorepo project', () => {
    const prompt = buildSourceMapsUploadPrompt({
      ...baseParams,
      projectPath: 'backend',
    });

    expect(prompt).toContain(
      "Project directory (relative to the wizard's working directory): backend",
    );
    expect(prompt).toContain('pass `backend/.env`, not `.env`');
  });

  it.each([undefined, '.'])(
    'keeps root-project env files at the wizard working directory (%s)',
    (projectPath) => {
      const prompt = buildSourceMapsUploadPrompt({
        ...baseParams,
        projectPath,
      });

      expect(prompt).toContain('pass `.env`');
      expect(prompt).not.toContain('pass `./.env`');
    },
  );
});

describe('buildSourceMapsUploadPrompt rust workspace scope', () => {
  const rustParams = {
    ...baseParams,
    displayName: 'Rust',
    variant: 'rust' as const,
    skillId: 'error-tracking-upload-source-maps-rust',
  };

  it('exempts the Cargo workspace root when a member project is selected', () => {
    const prompt = buildSourceMapsUploadPrompt({
      ...rustParams,
      projectPath: 'rust/cymbal',
    });

    expect(prompt).toContain('Cargo workspace exception');
    expect(prompt).toContain('cargo locate-project --workspace');
  });

  it('omits the workspace exception for root-scoped rust projects', () => {
    const prompt = buildSourceMapsUploadPrompt({
      ...rustParams,
      projectPath: '.',
    });

    expect(prompt).not.toContain('Cargo workspace exception');
  });

  it('omits the workspace exception for non-rust monorepo projects', () => {
    const prompt = buildSourceMapsUploadPrompt({
      ...baseParams,
      projectPath: 'backend',
    });

    expect(prompt).not.toContain('Cargo workspace exception');
  });
});

describe('buildSourceMapsUploadPrompt native uploads', () => {
  it('asks a native variant for no API key and writes no env file, while a web variant still asks', () => {
    const native = buildSourceMapsUploadPrompt({
      ...baseParams,
      displayName: 'iOS',
      variant: 'ios',
      skillId: 'error-tracking-upload-source-maps-ios',
    });
    const web = buildSourceMapsUploadPrompt(baseParams);

    expect(native).not.toContain('id: "api-key"');
    expect(native).not.toContain('set_env_values');
    expect(native).not.toContain('Write keys to .env');
    expect(native).toContain('hog ci setup');
    expect(native).toContain("posthog-ios's `upload-symbols.sh` from 4.2.4");
    expect(native).toMatch(
      /Before any build\s+that uploads, follow hog_setup_reference's posthog.json steps: write the\s+file with this run's host and project ID when none exists/,
    );
    expect(web).toContain('id: "api-key"');
    expect(web).toContain('set_env_values');
  });

  it("has a native variant ask PostHog to trust its CI with the run's hog and login command, and a web variant not", () => {
    const hogCi = {
      hog: "hog, the PostHog command line, isn't installed.",
      loginCommand: 'hog auth login --region eu -o json',
    };
    const native = (ci: typeof hogCi | null) =>
      buildSourceMapsUploadPrompt({
        ...baseParams,
        displayName: 'iOS',
        variant: 'ios',
        skillId: 'error-tracking-upload-source-maps-ios',
        hogCi: ci,
      });

    const offered = native(hogCi);
    const refused = native(null);
    const web = buildSourceMapsUploadPrompt({ ...baseParams, hogCi });

    expect(offered).toContain(`hog: ${hogCi.hog}`);
    expect(offered).toContain(
      'loginCommand: `hog auth login --region eu -o json`',
    );
    expect(offered).toContain(
      '`hog ci setup -o json --scope error_tracking:write`',
    );
    expect(offered).toContain('call `install_hog`');
    expect(offered).toContain("so don't ask first");
    expect(offered).not.toContain('| sh');
    expect(offered).toMatch(
      /to the one job that runs the hog upload, never to the\s+whole workflow/,
    );
    expect(refused).not.toContain('install_hog');
    expect(refused).toMatch(
      /"Set up PostHog with\s+https:\/\/posthog\.com\/install\.sh", then `hog ci setup --scope\s+error_tracking:write`/,
    );
    expect(config.allowedTools).toContain(WIZARD_TOOL_NAMES.installHog);
    expect(web).not.toContain('hog auth login');
  });
});

describe('the source maps run', () => {
  it("hands a native variant's prompt the run's hog login command", async () => {
    vi.spyOn(hogMachine, 'check').mockReturnValue({
      hog: {
        path: '/usr/local/bin/hog',
        binFolder: null,
        command: { executable: '/usr/local/bin/hog', prefixArgs: [], env: {} },
      },
      plan: null,
    });
    const session = {
      installDir: '/app',
      frameworkContext: {
        [SOURCE_MAPS_CONTEXT_KEYS.selectedVariant]: 'ios',
      },
    } as unknown as ProgramSession;
    const runner = {
      log: { info: vi.fn(), warn: vi.fn() },
      setFrameworkContext: vi.fn(),
    } as unknown as RunnerContext;

    if (typeof config.run !== 'function') throw new Error('expected a run');

    const run = await config.run(session, runner);
    const prompt = run.customPrompt?.({
      projectId: 123,
      projectApiKey: 'phc_example',
      host: HostResolution.fromApiHost('https://eu.posthog.com'),
    });

    expect(prompt).toContain(
      'loginCommand: `hog auth login --region eu -o json`',
    );
  });
});
