// Catalog hints: the ORM and SQL files and the git commit that the agent cites when it describes the imported tables.

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProgramSession } from '@programs/program-contract';
import { getRepoFiles, type RepoFiles } from '@services/project-discovery';
import { findTrustedBinary, trustedCommandEnv } from '@shared/trusted-command';

/** One file that defines tables, with the ORM that reads it (`SQL` for a plain SQL file). */
export type CatalogSignal = { orm: string; path: string };

export type CatalogHints = {
  /** The full HEAD SHA of the git repository that holds the project, or null outside one. */
  commit: string | null;
  /** The project's folder inside the repository, such as `apps/api/`, or empty at the root or outside a repository. */
  pathPrefix: string;
  signals: CatalogSignal[];
};

/** frameworkContext key holding the catalog hints. */
export const CATALOG_HINTS_KEY = 'warehouseCatalogHints';

/** The prompt lists at most this many files per ORM; the agent finds the rest. */
export const MAX_PATHS_PER_ORM = 3;

/** The PostHog MCP tool that stores catalog hints. */
export const CATALOG_HINTS_TOOL = 'external-data-sources-catalog-hints-create';

type OrmRule = {
  orm: string;
  /** The rule applies only when a manifest lists one of these packages, or the walk holds the marker file. */
  gate?: { ecosystem: string; packages: readonly string[]; marker?: string };
  /** Path patterns, the most useful file first. */
  patterns: readonly RegExp[];
  /** Keeps only the matched files that this check accepts. */
  accept?: (file: string, repo: WalkFacts) => boolean;
};

/** Facts about the whole walk that a rule's check reads. */
type WalkFacts = {
  /** The folders that hold a `migrations/` folder, with '' for the root. */
  migrationParents: ReadonlySet<string>;
};

const JS_FILE = String.raw`[cm]?[jt]s`;

/** The app folder of a Django models file: `shop` for `shop/models.py` and for `shop/models/order.py`. */
function djangoAppFolder(file: string): string {
  const parent = path.posix.dirname(file);
  const modelsFile = path.posix.basename(parent) === 'models' ? parent : file;
  const folder = path.posix.dirname(modelsFile);
  return folder === '.' ? '' : folder;
}

/** A numbered file, such as `0050_event_partitions.sql`, is one step of a migration history. */
const MIGRATION_FILE = /^\d+_/;
const PYTHON_MODELS = [/(^|\/)models\.py$/, /(^|\/)models\/[^/]+\.py$/];

/** A file goes to the first rule that matches it, so Django takes `models.py` before SQLAlchemy. */
const ORM_RULES: readonly OrmRule[] = [
  {
    orm: 'Prisma',
    patterns: [/(^|\/)schema\.prisma$/, /(^|\/)prisma\/.+\.prisma$/],
  },
  {
    orm: 'Django',
    gate: { ecosystem: 'pypi', packages: ['django'], marker: 'manage.py' },
    patterns: PYTHON_MODELS,
    // Many repos have `models.py` files that hold no ORM models. A Django app keeps its migrations
    // next to its models, so the `migrations/` folder tells a Django models file from the others.
    accept: (file, repo) => repo.migrationParents.has(djangoAppFolder(file)),
  },
  {
    orm: 'Rails',
    patterns: [
      /(^|\/)db\/schema\.rb$/,
      /(^|\/)db\/structure\.sql$/,
      /(^|\/)app\/models\/.+\.rb$/,
    ],
  },
  {
    orm: 'SQLAlchemy',
    gate: {
      ecosystem: 'pypi',
      packages: ['sqlalchemy', 'flask-sqlalchemy', 'sqlmodel'],
    },
    patterns: PYTHON_MODELS,
  },
  {
    orm: 'TypeORM',
    gate: { ecosystem: 'npm', packages: ['typeorm'] },
    patterns: [
      new RegExp(String.raw`\.entity\.${JS_FILE}$`),
      new RegExp(String.raw`(^|/)entit(y|ies)/[^/]+\.${JS_FILE}$`),
    ],
  },
  {
    orm: 'Drizzle',
    gate: { ecosystem: 'npm', packages: ['drizzle-orm'] },
    patterns: [
      new RegExp(String.raw`(^|/)schema\.${JS_FILE}$`),
      new RegExp(String.raw`(^|/)schema/[^/]+\.${JS_FILE}$`),
      new RegExp(String.raw`(^|/)drizzle\.config\.${JS_FILE}$`),
    ],
  },
  {
    orm: 'Sequelize',
    gate: {
      ecosystem: 'npm',
      packages: ['sequelize', 'sequelize-typescript'],
    },
    patterns: [
      new RegExp(String.raw`(^|/)models/[^/]+\.${JS_FILE}$`),
      /(^|\/)\.sequelizerc$/,
    ],
  },
  {
    orm: 'SQL',
    patterns: [/\.sql$/i],
    // The skill describes the current schema only, and a migration file is history.
    accept: (file) =>
      !/(^|\/)migrations\//.test(file) &&
      !MIGRATION_FILE.test(path.posix.basename(file)),
  },
];

// Test data and copied code describe no table that the app owns.
const SKIPPED_DIR =
  /(^|\/)(tests?|__tests__|specs?|e2e|fixtures|__fixtures__|__mocks__|testdata|third_party)\//;
const SKIPPED_FILE =
  /(^|\/)(test_[^/]*|[^/]*_test\.py|[^/]*_spec\.rb|conftest\.py)$|\.(test|spec)\.[cm]?[jt]sx?$|\.d\.[cm]?ts$/;

function gateOpen(
  rule: OrmRule,
  repo: Pick<RepoFiles, 'files' | 'manifests'>,
): boolean {
  const { gate } = rule;
  if (!gate) return true;
  const listed = repo.manifests.some(
    (manifest) =>
      manifest.ecosystem === gate.ecosystem &&
      manifest.packages.some((name) => gate.packages.includes(name)),
  );
  return (
    listed ||
    (gate.marker !== undefined &&
      repo.files.some((file) => path.posix.basename(file) === gate.marker))
  );
}

/** The ORM and SQL files in the walk, at most {@link MAX_PATHS_PER_ORM} per ORM, in rule order. */
export function findCatalogSignals(
  repo: Pick<RepoFiles, 'files' | 'manifests'>,
): CatalogSignal[] {
  const candidates = repo.files.filter(
    (file) => !SKIPPED_DIR.test(file) && !SKIPPED_FILE.test(file),
  );
  const facts: WalkFacts = { migrationParents: migrationParents(repo.files) };
  const claimed = new Set<string>();
  const signals: CatalogSignal[] = [];
  for (const rule of ORM_RULES) {
    if (!gateOpen(rule, repo)) continue;
    const matched = rule.patterns.flatMap((pattern) =>
      candidates.filter(
        (file) =>
          !claimed.has(file) &&
          pattern.test(file) &&
          (rule.accept?.(file, facts) ?? true),
      ),
    );
    for (const file of [...new Set(matched)].slice(0, MAX_PATHS_PER_ORM)) {
      claimed.add(file);
      signals.push({ orm: rule.orm, path: file });
    }
  }
  return signals;
}

function migrationParents(files: readonly string[]): Set<string> {
  const parents = new Set<string>();
  for (const file of files) {
    const match = /^(?:(.*)\/)?migrations\//.exec(file);
    if (match) parents.add(match[1] ?? '');
  }
  return parents;
}

const GIT_TIMEOUT_MS = 3_000;
const FULL_SHA = /^[0-9a-f]{40}$/;

/** Stops below the home directory, because a `.git` there tracks dotfiles and not the project. */
function findGitRoot(dir: string): string | null {
  const home = path.resolve(os.homedir());
  for (let current = path.resolve(dir); current !== home; ) {
    if (fs.existsSync(path.join(current, '.git'))) return current;
    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
  return null;
}

/**
 * The project's folder inside its repository, with a trailing slash. Detection lists paths from the
 * project's folder, and PostHog cites paths from the repository root, so the skill adds this prefix.
 */
export function repoPathPrefix(dir: string): string {
  const root = findGitRoot(dir);
  if (!root) return '';
  const relative = path.relative(root, path.resolve(dir));
  return relative ? `${relative.split(path.sep).join('/')}/` : '';
}

/** HEAD's full SHA, or null when there is no repository, commit or git; git runs only in a repository, so it never prompts an install. */
export function readHeadCommit(dir: string): Promise<string | null> {
  if (!findGitRoot(dir)) return Promise.resolve(null);
  const git = findTrustedBinary('git', dir);
  if (!git) return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      execFile(
        git,
        ['rev-parse', '--verify', '--quiet', 'HEAD'],
        {
          cwd: dir,
          env: trustedCommandEnv(dir),
          timeout: GIT_TIMEOUT_MS,
          windowsHide: true,
        },
        (error, stdout) => {
          const sha = error ? '' : String(stdout).trim();
          // PostHog stores at most 40 characters, so a SHA-256 repository sends no commit.
          resolve(FULL_SHA.test(sha) ? sha : null);
        },
      );
    } catch {
      resolve(null);
    }
  });
}

/** Detect the catalog hints in the run's project and keep them for the prompt. */
export async function detectCatalogHints(
  session: ProgramSession,
  setFrameworkContext: (key: string, value: unknown) => void,
): Promise<CatalogHints> {
  const hints: CatalogHints = {
    commit: await readHeadCommit(session.installDir),
    pathPrefix: repoPathPrefix(session.installDir),
    signals: findCatalogSignals(getRepoFiles(session, setFrameworkContext)),
  };
  setFrameworkContext(CATALOG_HINTS_KEY, hints);
  return hints;
}

export function getCatalogHints(
  session: Pick<ProgramSession, 'frameworkContext'>,
): CatalogHints | undefined {
  return session.frameworkContext[CATALOG_HINTS_KEY] as
    | CatalogHints
    | undefined;
}

/** The `## Catalog hints` prompt section. The data-warehouse-source-setup skill reads this exact shape. */
export function catalogHintsSection(hints: CatalogHints | undefined): string {
  if (!hints || hints.signals.length === 0) {
    return [
      '## Catalog hints',
      'No ORM models or SQL files found. Skip the catalog hints step.',
    ].join('\n');
  }
  return [
    '## Catalog hints',
    ...(hints.commit ? [`Commit: ${hints.commit}`] : []),
    ...(hints.pathPrefix ? [`Path prefix: ${hints.pathPrefix}`] : []),
    'ORM and SQL signals:',
    ...signalLines(hints.signals),
  ].join('\n');
}

// An ORM line has no paths: agents that saw the few detected model files read only those.
// A SQL schema file holds the whole schema, so its line keeps the path.
function signalLines(signals: readonly CatalogSignal[]): string[] {
  const lines = signals.map((signal) =>
    signal.orm === 'SQL' ? `- SQL: ${signal.path}` : `- ${signal.orm}`,
  );
  return [...new Set(lines)];
}
