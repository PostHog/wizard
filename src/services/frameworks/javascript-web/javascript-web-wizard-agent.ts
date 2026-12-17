/* Generic JavaScript Web (client-side) wizard using posthog-agent with PostHog MCP */
import type { WizardRunOptions } from '@utils/types';
import type { FrameworkConfig } from '@programs/program-contract';
import { Integration } from '@shared/constants';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { hasDeclaredDependency } from '@utils/package-json';
import { hasWorkspaceLockfile } from '@utils/package-manager';
import { tryGetPackageJson } from '@utils/setup-utils';
import {
  FRAMEWORK_PACKAGES,
  detectJsPackageManager,
  detectBundler,
  hasIndexHtml,
  type JavaScriptContext,
} from './utils';
import { detectNodePackageManagers } from '../../detection/package-manager';

export const JAVASCRIPT_WEB_AGENT_CONFIG: FrameworkConfig<JavaScriptContext> = {
  metadata: {
    name: 'JavaScript (Web)',
    integration: Integration.javascript_web,
    webFrontend: true,
    docsUrl: 'https://posthog.com/docs/libraries/js',
    gatherContext: (options: WizardRunOptions) => {
      const packageManagerName = detectJsPackageManager(options);
      const hasTypeScript = fs.existsSync(
        path.join(options.installDir, 'tsconfig.json'),
      );
      const hasBundler = detectBundler(options);
      return Promise.resolve({ packageManagerName, hasTypeScript, hasBundler });
    },
  },

  detection: {
    packageName: 'posthog-js',
    packageDisplayName: 'JavaScript (Web)',
    usesPackageJson: false,
    getVersion: () => undefined,
    detectPackageManager: detectNodePackageManagers,
    detect: async (options) => {
      const packageJson = await tryGetPackageJson(options);
      if (!packageJson) {
        return false;
      }

      // Exclude projects with known framework packages
      for (const frameworkPkg of FRAMEWORK_PACKAGES) {
        if (hasDeclaredDependency(frameworkPkg, packageJson)) {
          return false;
        }
      }

      const { installDir } = options;

      // Has (index.html OR has a bundler) AND is a JavaScript project
      const hasIndexHtmlFlag = await hasIndexHtml(options);

      const bundler = detectBundler(options);
      const hasBundler = !!bundler;

      const hasLockfile =
        [
          'package-lock.json',
          'yarn.lock',
          'pnpm-lock.yaml',
          'bun.lockb',
          'bun.lock',
          'deno.lock',
        ].some((lockfile) => fs.existsSync(path.join(installDir, lockfile))) ||
        hasWorkspaceLockfile(installDir);

      // We only treat this as JS Web if there's BOTH:
      // - a lockfile here or at the workspace root, and
      // - at least one frontend signal (index.html or bundler)
      if (hasLockfile && (hasIndexHtmlFlag || hasBundler)) {
        return true;
      }

      // Otherwise → Node/Backend (handled by javascriptNode fallback)
      return false;
    },
  },

  environment: {
    uploadToHosting: false,
    getEnvVars: (apiKey: string, host: string) => ({
      POSTHOG_PROJECT_TOKEN: apiKey,
      POSTHOG_HOST: host,
    }),
  },

  analytics: {
    getTags: (context) => {
      const tags: Record<string, string> = {
        packageManager: context.packageManagerName ?? 'unknown',
      };
      if (context.hasBundler) {
        tags.bundler = context.hasBundler;
      }
      return tags;
    },
  },

  prompts: {
    projectTypeDetection:
      'This is a JavaScript/TypeScript project. Look for package.json and lockfiles (package-lock.json, yarn.lock, pnpm-lock.yaml, bun.lockb) to confirm.',
    packageInstallation:
      'Look for lockfiles to determine the package manager (npm, yarn, pnpm, bun). Do not manually edit package.json.',
    getAdditionalContextLines: (context) => {
      const lines = [
        `Package manager: ${context.packageManagerName ?? 'unknown'}`,
        `Has TypeScript: ${context.hasTypeScript ? 'yes' : 'no'}`,
        `Framework docs ID: js (use posthog://docs/frameworks/js for documentation if available)`,
        `Project type: Generic JavaScript/TypeScript application (no specific framework detected)`,
      ];

      if (context.hasBundler) {
        lines.unshift(`Bundler: ${context.hasBundler}`);
      }

      return lines;
    },
  },

  ui: {
    successMessage: 'PostHog integration complete',
    estimatedDurationMinutes: 5,
    getOutroChanges: (context) => {
      const packageManagerName =
        context.packageManagerName ?? 'package manager';
      return [
        `Analyzed your JavaScript project structure`,
        `Installed the posthog-js package using ${packageManagerName}`,
        `Created PostHog initialization code`,
        `Configured autocapture, error tracking, and event capture`,
      ];
    },
    getOutroNextSteps: () => [
      'Ensure posthog.init() is called before any capture calls',
      'Autocapture tracks clicks, form submissions, and pageviews automatically',
      'Use posthog.capture() for custom events and posthog.identify() for users',
      'NEVER send PII in event properties (no emails, names, or user content)',
      'Visit your PostHog dashboard to see incoming events',
    ],
  },
};
