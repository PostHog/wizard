// Catalog hints: the ORM and SQL files that the agent reads when it describes the imported tables.

import path from 'node:path';
import type { ProgramSession } from '@programs/program-contract';
import { getRepoFiles, type RepoFiles } from '@services/project-discovery';
import { readProjectFile } from '@utils/bounded-fs';
import { WIZARD_WAREHOUSE_CATALOG_HINTS_FLAG_KEY } from '@shared/constants';
import { analytics } from '@utils/analytics';

/** One file that defines tables, with the ORM that reads it (`SQL` for a plain SQL file). */
export type CatalogSignal = { orm: string; path: string };

export type CatalogHints = {
  signals: CatalogSignal[];
  /** The intro screen asks whether to run the step. False: the run goes on without it. */
  offered: boolean;
};

/** frameworkContext key holding the user's answer. No answer means no. */
export const CATALOG_HINTS_CHOICE_KEY = 'warehouseCatalogHintsChoice';

export type CatalogHintsChoice = 'describe' | 'skip';

/** The kinds that hold an app's own tables. The models of a project describe no other source. */
const APP_DATABASE_KINDS: ReadonlySet<string> = new Set([
  'Postgres',
  'Supabase',
  'MySQL',
  'MSSQL',
  'CockroachDB',
  'Oracle',
]);

/** frameworkContext key holding the catalog hints. */
export const CATALOG_HINTS_KEY = 'warehouseCatalogHints';

/** The prompt lists at most this many files per ORM; the agent finds the rest. */
export const MAX_PATHS_PER_ORM = 3;

/** The run reads at most this many SQL files to find the ones that define tables. */
const MAX_SQL_FILES_READ = 50;

/** The PostHog MCP tool that stores catalog hints. */
export const CATALOG_HINTS_TOOL = 'external-data-sources-catalog-hints-create';

/** The PostHog MCP tool that stores the joins an agent finds in the code. */
export const JOIN_CANDIDATES_TOOL = 'data-catalog-join-candidates-create';

/**
 * The PostHog tools of the step, added to the program's allowlist when the user chose it.
 * The first two read the tables and columns of a source that the user connected. The other two send what the
 * step found. A Claude subagent calls them through the parent's allowlist, and the parent sends what a subagent
 * returns without a tool.
 */
export const CATALOG_HINTS_POSTHOG_TOOLS = [
  'external-data-sources-retrieve',
  'external-data-schemas-retrieve',
  CATALOG_HINTS_TOOL,
  JOIN_CANDIDATES_TOOL,
] as const;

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

// A dump starts its data statements at the start of a line. A function body indents them.
const TABLE_DEFINITION = /^\s*create\s+(?:unlogged\s+)?table\b/im;
const DATA_STATEMENT =
  /^(?:insert|replace)\s+(?:ignore\s+)?into\s+(\S+)|^copy\s[^;]*\sfrom\s+stdin/gim;
/** `db/structure.sql` of Rails ends with the versions of its migrations. */
const MIGRATION_TABLE = /schema_migrations/i;

/** Whether a SQL file defines tables and holds no rows. A file too large to read counts as a dump. */
export function definesTablesOnly(sql: string | null): boolean {
  if (!sql || !TABLE_DEFINITION.test(sql)) return false;
  return [...sql.matchAll(DATA_STATEMENT)].every(([, table]) =>
    MIGRATION_TABLE.test(table ?? ''),
  );
}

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
  isSqlSchema: (file: string) => boolean,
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
    const files = [...new Set(matched)];
    const accepted =
      rule.orm === 'SQL'
        ? files.slice(0, MAX_SQL_FILES_READ).filter(isSqlSchema)
        : files;
    for (const file of accepted.slice(0, MAX_PATHS_PER_ORM)) {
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

/** Detect the catalog hints in the run's project and keep them for the intro screen and the prompt. */
export async function detectCatalogHints(
  session: ProgramSession,
  sourceKinds: readonly string[],
  setFrameworkContext: (key: string, value: unknown) => void,
): Promise<CatalogHints> {
  const repo = getRepoFiles(session, setFrameworkContext);
  const signals = findCatalogSignals(repo, (file) =>
    definesTablesOnly(readProjectFile(path.join(repo.dir, file))),
  );
  const applies =
    signals.length > 0 &&
    sourceKinds.some((kind) => APP_DATABASE_KINDS.has(kind));
  const hints: CatalogHints = {
    signals,
    offered: applies && (await catalogHintsFlagOn()),
  };
  setFrameworkContext(CATALOG_HINTS_KEY, hints);
  return hints;
}

async function catalogHintsFlagOn(): Promise<boolean> {
  const flags = await analytics.getAllFlagsForWizard();
  return flags[WIZARD_WAREHOUSE_CATALOG_HINTS_FLAG_KEY] === 'true';
}

export function getCatalogHints(
  session: Pick<ProgramSession, 'frameworkContext'>,
): CatalogHints | undefined {
  return session.frameworkContext[CATALOG_HINTS_KEY] as
    | CatalogHints
    | undefined;
}

/** Whether the user chose the step. A run that cannot ask, such as `--ci`, never has an answer. */
export function wantsCatalogHints(
  session: Pick<ProgramSession, 'frameworkContext'>,
): boolean {
  return session.frameworkContext[CATALOG_HINTS_CHOICE_KEY] === 'describe';
}

/** The `## Catalog hints` prompt section. The data-warehouse-source-setup skill reads this exact shape. */
export function catalogHintsSection(
  session: Pick<ProgramSession, 'frameworkContext'>,
): string {
  if (!wantsCatalogHints(session)) {
    return [
      '## Catalog hints',
      'The user did not choose this step. Skip the catalog hints step.',
    ].join('\n');
  }
  const hints = getCatalogHints(session);
  if (!hints || hints.signals.length === 0) {
    return [
      '## Catalog hints',
      'No ORM models or SQL files found. Skip the catalog hints step.',
    ].join('\n');
  }
  return [
    '## Catalog hints',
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
