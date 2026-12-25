/**
 * The source maps upload skill variants, their names, and the stops the skill
 * can emit. The run's prep classifies the picked project into one of the
 * context-mill `error-tracking-upload-source-maps-*` variants; see
 * `detect-agentic.ts`.
 */

import type { AbortCase } from '@agent/types';
import { ErrorCodes } from '@shared/errors';
import { wizardCommand } from '@shared/launcher';

/**
 * Skill variants published under the `error-tracking-upload-source-maps`
 * category in context-mill. The agent loads
 * `error-tracking-upload-source-maps-<variant>`.
 */
export type SkillVariant =
  | 'web'
  | 'nextjs'
  | 'node'
  | 'bun'
  | 'react'
  | 'angular'
  | 'nuxt'
  | 'react-native'
  | 'android'
  | 'flutter'
  | 'ios'
  | 'vite'
  | 'webpack'
  | 'rollup'
  | 'go'
  | 'rust'
  | 'java';

const DISPLAY_NAME: Record<SkillVariant, string> = {
  web: 'Web (JavaScript)',
  nextjs: 'Next.js',
  node: 'Node.js',
  bun: 'Bun',
  react: 'React',
  angular: 'Angular',
  nuxt: 'Nuxt',
  'react-native': 'React Native',
  android: 'Android',
  flutter: 'Flutter',
  ios: 'iOS',
  vite: 'Vite',
  webpack: 'Webpack',
  rollup: 'Rollup',
  go: 'Go',
  rust: 'Rust',
  java: 'Java',
};

/**
 * Variants the wizard can wire up source-map upload for automatically. Go and
 * Rust upload native debug symbols (`hog error-tracking upload`) instead
 * of source maps, and Java uploads its sources through the PostHog Gradle or
 * Maven plugin, but the wiring is the same shape.
 *
 * Invariant: every variant listed here must have a published
 * `error-tracking-upload-source-maps-<variant>` skill in context-mill —
 * STEP 2 of the run installs that exact id, so an entry without a shipped
 * skill fails every run for that stack.
 */
export const AUTOMATABLE_VARIANTS: readonly SkillVariant[] = [
  'android',
  'ios',
  'react-native',
  'flutter',
  'go',
  'rust',
  'java',
  'web',
  'nextjs',
  'node',
  'bun',
  'react',
  'angular',
  'nuxt',
  'vite',
  'webpack',
  'rollup',
];

/**
 * Variants whose build runs hog, the PostHog command line, from the machine,
 * with no npx / local-dep fallback. Web JS variants stay out. React Native
 * counts as native here: its Xcode build phases and Gradle tasks run the
 * machine's hog. Flutter counts too despite emitting plain `.js.map` files: a
 * Flutter project has no `package.json`, so there is no npx or local
 * dependency to fall back to when the post-build step runs hog.
 */
export const VARIANTS_REQUIRING_HOG: ReadonlySet<SkillVariant> = new Set([
  'ios',
  'android',
  'react-native',
  'flutter',
  'go',
  'rust',
  'java',
]);

/**
 * Automatable variants whose SDK the wizard's default flow cannot install —
 * remediation for a missing SDK is a manual install (posthog-go /
 * posthog), not `npx @posthog/wizard`. Drives the missing-SDK copy in the
 * picker and the classifier.
 */
export const MANUAL_SDK_INSTALL: Partial<Record<SkillVariant, string>> = {
  go: 'add the posthog-go module first',
  rust: 'add the posthog (or posthog-rs) crate first',
};

export const MANUAL_SDK_VARIANTS: readonly SkillVariant[] = Object.keys(
  MANUAL_SDK_INSTALL,
) as SkillVariant[];

/** Dependency string that identifies the Rust SDK in Cargo.toml. */
export const RUST_SDK_CRATE = 'posthog-rs';

/** Module path that identifies the Go SDK in go.mod. */
export const GO_SDK_MODULE = 'github.com/posthog/posthog-go';

/**
 * Structured detection errors. The screen renders each kind into JSX
 * with proper formatting — keeps error data separate from presentation.
 */
export type SourceMapsDetectError =
  | {
      kind: 'bad-directory';
      path: string;
      reason: 'missing' | 'not-dir' | 'unreadable';
    }
  | { kind: 'no-project-files' }
  | { kind: 'unsupported-platform'; detected: string }
  | { kind: 'no-posthog-sdk'; platform: SkillVariant };

/** `[ABORT] <reason>` cases the source maps skill can emit. */
export const SOURCE_MAPS_ABORT_CASES: AbortCase[] = [
  {
    match: /^no posthog sdk detected$/i,
    errorCode: ErrorCodes.DetectNoPosthogSdk,
    message: 'No PostHog SDK detected',
    body:
      'The agent could not find a PostHog SDK in your project. ' +
      'Source map upload requires the SDK to already be installed so it can ' +
      `report errors. Run \`${wizardCommand()}\` first to install the SDK ` +
      '(for Go and Rust, add posthog-go / posthog by hand first — the ' +
      'wizard cannot install the SDK for those stacks yet).',
    docsUrl: 'https://posthog.com/docs/error-tracking',
  },
  {
    match: /^build command not found$/i,
    message: 'Build command not found',
    body:
      'The agent could not identify how to build your project. Source map ' +
      'upload runs as part of the production build. Add a build script to ' +
      'your project and run this wizard again.',
    docsUrl: 'https://posthog.com/docs/error-tracking/upload-source-maps',
  },
  {
    match: /^bare react native not supported$/i,
    errorCode: ErrorCodes.DetectUnsupportedPlatform,
    message: 'Bare React Native is not supported',
    body:
      'Source-map upload for React Native requires Expo, and this project ' +
      'has no `expo` package. Bare React Native builds cannot inject the ' +
      'chunk IDs PostHog needs to resolve stack traces.',
    docsUrl:
      'https://posthog.com/docs/error-tracking/upload-source-maps/react-native',
  },
];

/** FrameworkContext keys the run's prep writes once it has classified the picked project. */
export const SOURCE_MAPS_CONTEXT_KEYS = {
  selectedVariant: 'sourceMapsSelectedVariant',
  selectedDisplayName: 'sourceMapsSelectedDisplayName',
  selectedPath: 'sourceMapsSelectedPath',
} as const;

export { DISPLAY_NAME as VARIANT_DISPLAY_NAME };
