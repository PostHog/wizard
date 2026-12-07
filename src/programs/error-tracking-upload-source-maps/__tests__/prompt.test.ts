import { WIZARD_TOOL_NAMES } from '@agent';
import { config } from '@programs/error-tracking-upload-source-maps';
import { buildSourceMapsUploadPrompt } from '@programs/error-tracking-upload-source-maps/prompt';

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
    expect(native).toContain("posthog-ios's upload-symbols.sh from 4.2.4");
    expect(web).toContain('id: "api-key"');
    expect(web).toContain('set_env_values');
  });

  it("has a native variant ask PostHog to trust its CI, logging hog in to the run's region, and a web variant not", () => {
    const fact =
      "hog, the PostHog command line, isn't installed, and the person declined installing it before this run. Don't offer it again.";
    const native = (uiHost: string) =>
      buildSourceMapsUploadPrompt({
        ...baseParams,
        displayName: 'iOS',
        variant: 'ios',
        skillId: 'error-tracking-upload-source-maps-ios',
        uiHost,
        hogFact: fact,
      });

    expect(native('https://eu.posthog.com')).toContain(fact);
    expect(native('https://eu.posthog.com')).toContain(
      '`hog auth login --region eu -o json`',
    );
    expect(native('https://posthog.example.com')).toContain(
      '`hog auth login --host https://posthog.example.com -o json`',
    );
    expect(native('https://us.posthog.com')).toContain(
      '`hog ci setup -o json --scope error_tracking:write`',
    );
    expect(native('https://us.posthog.com')).toContain('call install_hog');
    expect(native('https://us.posthog.com')).not.toContain('install.sh');
    expect(config.allowedTools).toContain(WIZARD_TOOL_NAMES.installHog);
    expect(
      buildSourceMapsUploadPrompt({ ...baseParams, hogFact: fact }),
    ).not.toContain('hog auth login');
  });
});
