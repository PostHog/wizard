/**
 * Feature discovery — scan project dependencies for known SDK patterns
 * that indicate additional PostHog programs are relevant.
 *
 * Pure function: takes an install dir, returns a set of discovered features.
 * No store mutations, no UI calls.
 */

import { join } from 'path';
import { readProjectFile } from '@utils/bounded-fs';
import { DiscoveredFeature } from '@shared/discovered-feature';
import { parsePackageJson } from '@utils/package-json';
import {
  CLOUDFLARE_PACKAGES,
  WRANGLER_CONFIG_FILES,
} from './cloudflare-detection';
import {
  parsePipfile,
  parsePyprojectToml,
  parseRequirementsTxt,
} from '../project-discovery/manifests/pypi';

const STRIPE_PACKAGES = new Set(['stripe', '@stripe/stripe-js']);

/** Root middleware, by the Next.js convention: the one file whose code sees every request. */
const MIDDLEWARE_FILES = [
  'middleware.ts',
  'middleware.js',
  'src/middleware.ts',
  'src/middleware.js',
];

/** Whether a manifest's package names deploy the project to Cloudflare Workers. */
export function usesCloudflareWorkers(packages: readonly string[]): boolean {
  return packages.some((name) => CLOUDFLARE_PACKAGES.includes(name));
}

const LLM_PACKAGES = new Set([
  'openai',
  '@anthropic-ai/sdk',
  'ai',
  '@ai-sdk/openai',
  'langchain',
  '@langchain/openai',
  '@langchain/langgraph',
  '@google/generative-ai',
  '@google/genai',
  '@instructor-ai/instructor',
  '@mastra/core',
  'portkey-ai',
]);

// PyPI normalizes `_` to `-` and is case-insensitive; compare via normalizePyName.
const PYTHON_LLM_PACKAGES = new Set([
  'openai',
  'anthropic',
  'langchain',
  'langchain-openai',
  'langchain-anthropic',
  'langchain-google-genai',
  'langgraph',
  'litellm',
  'llama-index',
  'pydantic-ai',
  'crewai',
  'instructor',
  'dspy-ai',
  'mistralai',
  'cohere',
  'google-generativeai',
  'google-genai',
  'portkey-ai',
]);

/** Whether a manifest's package names include an LLM SDK. */
export function usesLlmSdk(
  ecosystem: string,
  packages: readonly string[],
): boolean {
  const known =
    ecosystem === 'npm'
      ? LLM_PACKAGES
      : ecosystem === 'pypi'
      ? PYTHON_LLM_PACKAGES
      : undefined;
  return known !== undefined && packages.some((name) => known.has(name));
}

export function discoverFeatures(installDir: string): DiscoveredFeature[] {
  const features: DiscoveredFeature[] = [];
  discoverNodeFeatures(installDir, features);
  discoverPythonFeatures(installDir, features);
  discoverHttpLogHook(installDir, features);
  return features;
}

function discoverNodeFeatures(
  installDir: string,
  features: DiscoveredFeature[],
): void {
  const packageJsonText = safeRead(installDir, 'package.json');
  if (!packageJsonText) return;

  const packageJson = parsePackageJson(packageJsonText);
  if (!packageJson) return;

  const depNames = Object.keys({
    ...packageJson.dependencies,
    ...packageJson.devDependencies,
  });

  if (depNames.some((depName) => STRIPE_PACKAGES.has(depName))) {
    features.push(DiscoveredFeature.Stripe);
  }
  if (depNames.some((depName) => LLM_PACKAGES.has(depName))) {
    features.push(DiscoveredFeature.LLM);
  }
  if (usesCloudflareWorkers(depNames)) {
    features.push(DiscoveredFeature.HttpLog);
  }
}

/** A Worker or middleware file alone marks the hook: a Workers project can deploy with no package.json. */
function discoverHttpLogHook(
  installDir: string,
  features: DiscoveredFeature[],
): void {
  if (features.includes(DiscoveredFeature.HttpLog)) return;
  const markers = [...WRANGLER_CONFIG_FILES, ...MIDDLEWARE_FILES];
  if (markers.some((file) => safeRead(installDir, file) !== null)) {
    features.push(DiscoveredFeature.HttpLog);
  }
}

function discoverPythonFeatures(
  installDir: string,
  features: DiscoveredFeature[],
): void {
  if (features.includes(DiscoveredFeature.LLM)) return;

  const depNames: string[] = [];

  const requirementsTxt = safeRead(installDir, 'requirements.txt');
  if (requirementsTxt)
    depNames.push(...Object.keys(parseRequirementsTxt(requirementsTxt)));

  const pyprojectToml = safeRead(installDir, 'pyproject.toml');
  if (pyprojectToml)
    depNames.push(...Object.keys(parsePyprojectToml(pyprojectToml)));

  const pipfile = safeRead(installDir, 'Pipfile');
  if (pipfile) depNames.push(...Object.keys(parsePipfile(pipfile)));

  if (depNames.some((depName) => PYTHON_LLM_PACKAGES.has(depName))) {
    features.push(DiscoveredFeature.LLM);
  }
}

// Manifests over MAX_PROJECT_FILE_BYTES are skipped, not parsed.
function safeRead(installDir: string, file: string): string | null {
  return readProjectFile(join(installDir, file));
}
