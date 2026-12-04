/**
 * Dependency parsers for the manifests of every ecosystem the wizard installs
 * into, one ecosystem per file. Each returns the version text the manifest
 * declares per package, empty when it names none, by package names in the form
 * the PostHog tool catalog lists them for that ecosystem. Regex-based on
 * purpose: a manifest is read for names and versions only, so a full parser
 * per language buys nothing, and a malformed file yields fewer names instead
 * of an error.
 */

import { parseCargoToml } from './cargo';
import { parsePodfile } from './cocoapods';
import { parseComposerJson } from './composer';
import { parseGoMod } from './go';
import { parseMixExs } from './hex';
import {
  parseGradleBuild,
  parseGradleVersionCatalog,
  parsePomXml,
} from './maven';
import { parsePackageJson } from './npm';
import { parsePubspecYaml } from './pub';
import { parsePipfile, parsePyprojectToml, parseRequirementsTxt } from './pypi';
import { parseGemfile } from './rubygems';
import { parsePackageSwift } from './swiftpm';

/** `parse` returns null for a file it can't read as that manifest. */
export type ManifestParser = {
  /** Package ecosystem: `npm`, `pypi`, `rubygems`, `cargo`, ... */
  ecosystem: string;
  parse: (content: string) => Record<string, string> | null;
  /** The file's presence marks a project, so the walk never reads it. */
  presenceOnly?: true;
};

/** An Nx project file: it marks an app whose dependencies sit in the workspace root's manifest. */
function parseNxProject(content: string): Record<string, string> | null {
  try {
    const project: unknown = JSON.parse(content);
    const isNx =
      typeof project === 'object' &&
      project !== null &&
      ['targets', 'projectType', 'sourceRoot'].some((key) => key in project);
    return isNx ? {} : null;
  } catch {
    return null;
  }
}

/** A Deno config: the `npm:` packages its import map names. A config with comments still marks the project. */
function parseDenoJson(content: string): Record<string, string> {
  const packages: Record<string, string> = {};
  for (const [, name, version] of content.matchAll(
    /"npm:((?:@[^/"@]+\/)?[^/"@]+)(?:@([^/"]+))?/g,
  )) {
    packages[name] = version ?? '';
  }
  return packages;
}

/** A .NET project file: the NuGet packages it references. */
function parseCsproj(content: string): Record<string, string> {
  const packages: Record<string, string> = {};
  for (const [, name, version] of content.matchAll(
    /<PackageReference\s+Include="([^"]+)"(?:\s+Version="([^"]+)")?/g,
  )) {
    packages[name] = version ?? '';
  }
  return packages;
}

const CSPROJ: ManifestParser = { ecosystem: 'nuget', parse: parseCsproj };

/** The ecosystems whose files mark a project and list no dependency, so nothing is known of its framework or SDKs. */
export const MARKER_ECOSYSTEMS: ReadonlySet<string> = new Set(['nx', 'xcode']);

/** Every manifest the wizard reads, by file name. A map, so a file named `constructor` finds no parser. */
export const MANIFEST_PARSERS: ReadonlyMap<string, ManifestParser> = new Map<
  string,
  ManifestParser
>([
  ['package.json', { ecosystem: 'npm', parse: parsePackageJson }],
  ['requirements.txt', { ecosystem: 'pypi', parse: parseRequirementsTxt }],
  ['pyproject.toml', { ecosystem: 'pypi', parse: parsePyprojectToml }],
  ['Pipfile', { ecosystem: 'pypi', parse: parsePipfile }],
  ['Gemfile', { ecosystem: 'rubygems', parse: parseGemfile }],
  ['Cargo.toml', { ecosystem: 'cargo', parse: parseCargoToml }],
  ['Podfile', { ecosystem: 'cocoapods', parse: parsePodfile }],
  ['composer.json', { ecosystem: 'composer', parse: parseComposerJson }],
  ['go.mod', { ecosystem: 'go', parse: parseGoMod }],
  ['mix.exs', { ecosystem: 'hex', parse: parseMixExs }],
  ['build.gradle', { ecosystem: 'maven', parse: parseGradleBuild }],
  ['build.gradle.kts', { ecosystem: 'maven', parse: parseGradleBuild }],
  [
    'libs.versions.toml',
    { ecosystem: 'maven', parse: parseGradleVersionCatalog },
  ],
  ['pom.xml', { ecosystem: 'maven', parse: parsePomXml }],
  ['pubspec.yaml', { ecosystem: 'pub', parse: parsePubspecYaml }],
  ['Package.swift', { ecosystem: 'swiftpm', parse: parsePackageSwift }],
  ['project.json', { ecosystem: 'nx', parse: parseNxProject }],
  ['deno.json', { ecosystem: 'deno', parse: parseDenoJson }],
  ['deno.jsonc', { ecosystem: 'deno', parse: parseDenoJson }],
  // An Xcode project is a folder; this file sits in every one.
  [
    'project.pbxproj',
    { ecosystem: 'xcode', parse: () => ({}), presenceOnly: true },
  ],
]);

/** The parser for a file name: a manifest the wizard reads by name, or a `.csproj` under any name. */
export function manifestParserFor(
  fileName: string,
): ManifestParser | undefined {
  return (
    MANIFEST_PARSERS.get(fileName) ??
    (fileName.endsWith('.csproj') ? CSPROJ : undefined)
  );
}

export {
  parseCargoToml,
  parseComposerJson,
  parseGemfile,
  parseGoMod,
  parseGradleBuild,
  parseGradleVersionCatalog,
  parseMixExs,
  parsePackageJson,
  parsePackageSwift,
  parsePipfile,
  parsePodfile,
  parsePomXml,
  parsePubspecYaml,
  parsePyprojectToml,
  parseRequirementsTxt,
};
