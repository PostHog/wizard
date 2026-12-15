import {
  parseCargoToml,
  parsePodfile,
  parseComposerJson,
  parseGoMod,
  parseMixExs,
  parseGradleBuild,
  parseGradleVersionCatalog,
  parsePomXml,
  parsePubspecYaml,
  parsePackageSwift,
  parsePyprojectToml,
  parseRequirementsTxt,
} from '@services/project-discovery/manifests';

describe('manifest parsers', () => {
  it('pyproject.toml: PEP 621 dependencies keep packages after bracketed extras', () => {
    const content = `[project]
dependencies = [
  "fastapi[standard]>=0.115",
  # "retired[extra]" is a comment, not a dependency
  'posthog>=3.0',
  "openai>=1.0",
]

[tool.other]
unrelated = ["not-a-dependency"]`;
    expect(Object.keys(parsePyprojectToml(content))).toEqual([
      'fastapi',
      'posthog',
      'openai',
    ]);
  });

  it('requirements.txt: a URL, path or archive file is no package, and a direct reference keeps its name and its file version', () => {
    const content = [
      'posthog>=7.40',
      'git+https://user:secret@git.example.com/org/private.git',
      'https://user:secret@pkgs.example.com/private-1.0-py3-none-any.whl',
      './vendor/local-package',
      'internal_tools-1.2.3-py3-none-any.whl',
      'internal @ git+https://user:secret@git.example.com/org/internal.git',
      'tools@https://user:secret@pkgs.example.com/tools-2.0.tar.gz',
      'openai @ https://user:secret@pkgs.example.com/openai-0.28.1-py3-none-any.whl?token=secret',
      'nightly @ https://pkgs.example.com/nightly-latest.tar.gz',
    ].join('\n');
    expect(parseRequirementsTxt(content)).toEqual({
      posthog: '>=7.40',
      internal: '',
      tools: '==2.0',
      openai: '==0.28.1',
      nightly: '',
    });
  });

  it('requirements.txt: a continued line is read whole, as pip reads it, without its options', () => {
    const content = [
      'https://user:\\',
      'ghp_TOKEN123@pkgs.example.com/private-1.0-py3-none-any.whl',
      'posthog==7.40.0 \\',
      '    --hash=sha256:0123abcd',
      '# a comment \\',
      'openai>=1.0',
    ].join('\n');
    expect(parseRequirementsTxt(content)).toEqual({
      posthog: '==7.40.0',
      openai: '>=1.0',
    });
  });

  it('requirements.txt: CRLF lines join, and a backslash on the last line keeps it', () => {
    const content = [
      'https://user:\\',
      'ghp_TOKEN123@pkgs.example.com/private-1.0-py3-none-any.whl',
      'posthog==7.40.0 \\',
    ].join('\r\n');
    expect(parseRequirementsTxt(content)).toEqual({ posthog: '==7.40.0' });
  });

  it('requirements.txt: a pin padded with spaces reads in linear time', () => {
    const padded = `posthog${' '.repeat(200_000)}==1.0`;
    expect(parseRequirementsTxt(padded)).toEqual({ posthog: '==1.0' });
  });

  it('pyproject.toml: a dependencies array that never closes is not read', () => {
    expect(
      Object.keys(
        parsePyprojectToml('[project]\ndependencies = ["posthog", "openai"'),
      ),
    ).toEqual([]);
  });

  it('Cargo.toml: every dependency table, renames, and not array tables', () => {
    const content = `[package]
name = "app"

[dependencies]
sentry = "0.32"
tokio = { version = "1", features = ["full"] }
stripe = { package = "async-stripe", version = "0.34" }

[target.'cfg(unix)'.dev-dependencies]
openssl = "0.10"

[dependencies.reqwest]
version = "0.12"

[[bin]]
name = "not-a-dependency"

[workspace.dependencies]
serde = "1"
`;
    expect(Object.keys(parseCargoToml(content))).toEqual([
      'sentry',
      'tokio',
      'async-stripe',
      'openssl',
      'reqwest',
      'serde',
    ]);
  });

  it('Cargo.toml: dotted keys, commented headers, and renamed dependency tables', () => {
    const content = `[dependencies] # runtime
sentry.workspace = true
tokio.version = "1"
tokio.features = ["full"]
stripe.package = "async-stripe"
stripe.version = "0.34"

[dependencies.http] # renamed
package = "reqwest"
version = "0.12"
`;
    expect(Object.keys(parseCargoToml(content))).toEqual([
      'sentry',
      'tokio',
      'async-stripe',
      'reqwest',
    ]);
  });

  it('Podfile: pod names, subspecs reported as their pod', () => {
    const content = `target 'App' do
  pod 'Sentry', '~> 8.0'
  pod "Firebase/Analytics"
end`;
    expect(Object.keys(parsePodfile(content))).toEqual(['Sentry', 'Firebase']);
  });

  it('composer.json: require and require-dev, without php or extensions', () => {
    const content = JSON.stringify({
      require: { php: '^8.2', 'ext-json': '*', 'Sentry/Sentry-Laravel': '^4' },
      'require-dev': { 'mixpanel/mixpanel-php': '^2' },
    });
    expect(Object.keys(parseComposerJson(content))).toEqual([
      'sentry/sentry-laravel',
      'mixpanel/mixpanel-php',
    ]);
  });

  it('go.mod: direct requirements, a final major version dropped, case kept', () => {
    const content = `module example.com/app

go 1.22

require github.com/getsentry/sentry-go v0.27.0

require ( // direct
\tgithub.com/stripe/stripe-go/v82 v82.0.0
\tgopkg.in/DataDog/dd-trace-go.v1 v1.60.0
\tgithub.com/Masterminds/semver/v3 v3.2.1 // indirect
)
`;
    expect(Object.keys(parseGoMod(content))).toEqual([
      'github.com/getsentry/sentry-go',
      'github.com/stripe/stripe-go',
      'gopkg.in/DataDog/dd-trace-go.v1',
    ]);
  });

  it('mix.exs: dependency tuples', () => {
    const content = `defp deps do
  [
    {:phoenix, "~> 1.7"},
    {:sentry, "~> 10.0"},
    { :hackney, "~> 1.8", only: :prod }
  ]
end`;
    expect(Object.keys(parseMixExs(content))).toEqual([
      'phoenix',
      'sentry',
      'hackney',
    ]);
  });

  it('build.gradle(.kts): string coordinates and map notation', () => {
    const content = `dependencies {
    implementation("io.sentry:sentry-android:7.14.0")
    implementation 'com.mixpanel.android:mixpanel-android:7.+'
    implementation group: 'com.amplitude', name: 'analytics-android', version: '1.16.0'
    implementation(libs.posthog)
}
repositories { maven { url "https://jitpack.io" } }`;
    expect(parseGradleBuild(content)).toEqual({
      'io.sentry:sentry-android': '7.14.0',
      'com.mixpanel.android:mixpanel-android': '7.+',
      'com.amplitude:analytics-android': '1.16.0',
    });
  });

  it('libs.versions.toml: module, group and name, and plain coordinates with versions', () => {
    const content = `[versions]
sentry = "7.14.0"
posthog = "3.55.2"

[libraries]
sentry = { module = "io.sentry:sentry-android", version.ref = "sentry" }
posthog = { group = "com.posthog", name = "posthog-android", version.ref = "posthog" }
amplitude = { group = "com.amplitude", name = "analytics-android", version = "1.16.0" }
mixpanel = "com.mixpanel.android:mixpanel-android:7.5.2"
`;
    expect(parseGradleVersionCatalog(content)).toEqual({
      'io.sentry:sentry-android': '7.14.0',
      'com.posthog:posthog-android': '3.55.2',
      'com.amplitude:analytics-android': '1.16.0',
      'com.mixpanel.android:mixpanel-android': '7.5.2',
    });
  });

  it('libs.versions.toml: parses adversarial U+2028 inline-table lines in linear time', () => {
    const line = `posthog = {${'}#'.repeat(32_000)}\u2028`;
    const started = Date.now();
    expect(parseGradleVersionCatalog(line)).toEqual({});
    expect(Date.now() - started).toBeLessThan(500);
  });

  it('pom.xml: groupId and artifactId per dependency', () => {
    const content = `<project><dependencies>
  <dependency>
    <groupId>io.sentry</groupId>
    <artifactId>sentry-spring-boot-starter</artifactId>
    <version>7.14.0</version>
  </dependency>
</dependencies></project>`;
    expect(Object.keys(parsePomXml(content))).toEqual([
      'io.sentry:sentry-spring-boot-starter',
    ]);
  });

  it('pom.xml: an unclosed dependency does not swallow the next one', () => {
    const content = `<dependencies>
  <dependency><groupId>org.broken</groupId>
  <dependency>
    <groupId>io.sentry</groupId>
    <artifactId>sentry</artifactId>
  </dependency>
</dependencies>`;
    expect(Object.keys(parsePomXml(content))).toEqual(['io.sentry:sentry']);
  });

  it('pubspec.yaml: top-level dependencies and dev_dependencies only', () => {
    const content = `name: app
dependencies: # runtime
  flutter:
    sdk: flutter
  sentry_flutter: ^8.0.0
dev_dependencies:
  mixpanel_flutter: ^2.0.0
flutter:
  uses-material-design: true
`;
    expect(Object.keys(parsePubspecYaml(content))).toEqual([
      'flutter',
      'sentry_flutter',
      'mixpanel_flutter',
    ]);
  });

  it('Package.swift: package URLs without scheme or .git, lowercased', () => {
    const content = `dependencies: [
    .package(url: "https://github.com/getsentry/sentry-cocoa.git", from: "8.0.0"),
    .package(url: "git@github.com:Amplitude/Amplitude-Swift.git", from: "1.0.0"),
]`;
    expect(Object.keys(parsePackageSwift(content))).toEqual([
      'github.com/getsentry/sentry-cocoa',
      'github.com/amplitude/amplitude-swift',
    ]);
  });
});
