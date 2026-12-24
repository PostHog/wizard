import fg from 'fast-glob';
import { scanReferenceText } from '@agent';
import { fetchWithRetry } from '@shared/fetch-retry';
import { logToFile } from '@utils/debug';
import { tryGetPackageJson } from '@utils/setup-utils';

/** The packages of a project that deploys to Cloudflare Workers: the runtime's tooling and the framework adapters. */
export const CLOUDFLARE_PACKAGES = [
  '@react-router/cloudflare',
  '@astrojs/cloudflare',
  '@sveltejs/adapter-cloudflare',
  '@sveltejs/adapter-cloudflare-workers',
  '@cloudflare/workers-types',
  'wrangler',
];

/** Wrangler's config file names, read from the project root. */
export const WRANGLER_CONFIG_FILES = [
  'wrangler.toml',
  'wrangler.jsonc',
  'wrangler.json',
] as const;

/**
 * Detect whether the project targets Cloudflare Workers.
 *
 * Checks for:
 * 1. wrangler.toml / wrangler.jsonc / wrangler.json in project root
 * 2. Cloudflare adapter packages in dependencies (@react-router/cloudflare,
 *    @astrojs/cloudflare, @sveltejs/adapter-cloudflare, etc.)
 */
export async function detectCloudflareTarget(
  installDir: string,
): Promise<boolean> {
  // Check for wrangler config files
  const wranglerFiles = await fg('wrangler.@(toml|jsonc|json)', {
    cwd: installDir,
    dot: true,
  });
  if (wranglerFiles.length > 0) {
    logToFile(
      `[cloudflare-detection] detected via wrangler config: ${wranglerFiles[0]}`,
    );
    return true;
  }

  // Check for Cloudflare adapter/platform packages in deps
  const packageJson = await tryGetPackageJson({ installDir });
  if (!packageJson) return false;

  const allDeps = {
    ...packageJson.dependencies,
    ...packageJson.devDependencies,
  };

  const cloudflarePackages = Object.keys(allDeps).filter((dep) =>
    CLOUDFLARE_PACKAGES.includes(dep),
  );

  if (cloudflarePackages.length > 0) {
    logToFile(
      `[cloudflare-detection] detected via packages: ${cloudflarePackages.join(
        ', ',
      )}`,
    );
    return true;
  }

  return false;
}

/** One 10s try per origin: the guide is optional, and it loads before the readiness check. */
const GUIDE_FETCH_BUDGET = { timeoutMs: 10_000, maxAttempts: 1 };

/**
 * Fetch the Cloudflare Workers reference from the skills server.
 * Returns the markdown content, or null when it is empty or its download or security scan fails.
 */
export async function fetchCloudflareReference(
  skillsBaseUrl: string,
  mayReport: boolean,
): Promise<string | null> {
  try {
    const url = `${skillsBaseUrl}/cloudflare-workers.md`;
    logToFile(`[cloudflare-detection] fetching reference from ${url}`);
    const response = await fetchWithRetry(url, {
      ...GUIDE_FETCH_BUDGET,
      // The retry events name this URL, which gives away a Workers project.
      ...(!mayReport && { onEvent: () => undefined }),
    });
    const text = await response.text();
    if (!text.trim()) {
      logToFile('[cloudflare-detection] reference was empty');
      return null;
    }
    const poisoned = await scanReferenceText(text, url, mayReport);
    if (poisoned) {
      logToFile(`[cloudflare-detection] reference dropped: ${poisoned}`);
      return null;
    }
    logToFile(`[cloudflare-detection] loaded reference (${text.length} chars)`);
    return text;
  } catch (err: any) {
    logToFile(`[cloudflare-detection] reference fetch error: ${err.message}`);
    return null;
  }
}
