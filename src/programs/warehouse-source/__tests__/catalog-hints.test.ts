/** The ORM files that `wizard warehouse` gives the skill, so the agent can describe the imported tables. */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock(import('@utils/analytics'), () => ({
  analytics: {
    wizardCapture: vi.fn(),
    setTag: vi.fn(),
    capture: vi.fn(),
    captureException: vi.fn(),
    getAllFlagsForWizard: vi.fn(),
  } as never,
}));

vi.mock(
  import('@services/warehouse-sources/registry'),
  async (importOriginal) =>
    (
      await import(
        '@services/warehouse-sources/__tests__/helpers/tool-catalog.no-jest'
      )
    ).withFixtureCatalog(await importOriginal()),
);

import { testRunnerContext } from '@programs/shared/__tests__/runner-context.no-jest';
import { runDiscovery } from '@services/project-discovery';
import { buildSession, type WizardSession } from '@services/session';
import { DETECTED_WAREHOUSE_SOURCES_KEY } from '@services/warehouse-sources';
import { WIZARD_WAREHOUSE_CATALOG_HINTS_FLAG_KEY } from '@shared/constants';
import { analytics } from '@utils/analytics';
import {
  CATALOG_HINTS_CHOICE_KEY,
  CATALOG_HINTS_KEY,
  CATALOG_HINTS_POSTHOG_TOOLS,
  CATALOG_HINTS_TOOL,
  JOIN_CANDIDATES_TOOL,
  definesTablesOnly,
  findCatalogSignals,
  getCatalogHints,
  type CatalogSignal,
} from '../catalog-hints';
import { detectWarehousePrerequisites } from '../detect';
import { config as warehouse } from '../index';

const manifest = (ecosystem: string, ...packages: string[]) => ({
  path: 'manifest',
  dir: '.',
  ecosystem,
  packages,
  versions: {},
});

const signals = (orm: string, ...paths: string[]): CatalogSignal[] =>
  paths.map((file) => ({ orm, path: file }));

async function promptFor(session: WizardSession): Promise<string> {
  const { run } = warehouse;
  if (typeof run !== 'function') throw new Error('expected a run function');
  const resolved = await run(session, testRunnerContext());
  return resolved.customPrompt?.({} as never) ?? '';
}

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'warehouse-catalog-'));
}

describe('findCatalogSignals', () => {
  it.each([
    [
      'Django models, from the package',
      ['shop/models.py', 'shop/views.py', 'shop/migrations/0001_initial.py'],
      [manifest('pypi', 'django')],
      signals('Django', 'shop/models.py'),
    ],
    [
      'Django models, from manage.py',
      [
        'manage.py',
        'billing/models/invoice.py',
        'billing/migrations/0001_initial.py',
      ],
      [],
      signals('Django', 'billing/models/invoice.py'),
    ],
    [
      'the Rails schema first, and structure.sql once',
      ['app/models/order.rb', 'db/structure.sql', 'db/schema.rb'],
      [],
      signals(
        'Rails',
        'db/schema.rb',
        'db/structure.sql',
        'app/models/order.rb',
      ),
    ],
    [
      'a Prisma schema',
      ['prisma/schema.prisma'],
      [],
      signals('Prisma', 'prisma/schema.prisma'),
    ],
    [
      'SQLAlchemy models',
      ['app/models.py'],
      [manifest('pypi', 'flask-sqlalchemy')],
      signals('SQLAlchemy', 'app/models.py'),
    ],
    [
      'TypeORM entities',
      ['src/users/user.entity.ts', 'src/entities/order.ts', 'src/app.ts'],
      [manifest('npm', 'typeorm')],
      signals('TypeORM', 'src/users/user.entity.ts', 'src/entities/order.ts'),
    ],
    [
      'the Drizzle schema before its config',
      ['drizzle.config.ts', 'src/db/schema.ts'],
      [manifest('npm', 'drizzle-orm')],
      signals('Drizzle', 'src/db/schema.ts', 'drizzle.config.ts'),
    ],
    [
      'Sequelize models',
      ['models/user.js', '.sequelizerc'],
      [manifest('npm', 'sequelize')],
      signals('Sequelize', 'models/user.js', '.sequelizerc'),
    ],
    [
      'only the Django models files of an app with migrations',
      [
        'manage.py',
        'app/hogql/models.py',
        'app/analysis/models.py',
        'app/models/user.py',
        'app/migrations/0001_initial.py',
      ],
      [],
      signals('Django', 'app/models/user.py'),
    ],
    [
      'plain SQL files',
      ['db/views.sql', 'README.md'],
      [],
      signals('SQL', 'db/views.sql'),
    ],
    [
      'no migration SQL',
      [
        'db/migrations/0002_add_orders.sql',
        'management/sql/0050_event_partitions.sql',
        'db/views.sql',
      ],
      [],
      signals('SQL', 'db/views.sql'),
    ],
    [
      'no models.py without a Python ORM',
      ['app/models.py'],
      [manifest('pypi', 'flask')],
      [],
    ],
    [
      'nothing in test or fixture folders',
      [
        'test/dummy/app/models/user.rb',
        'tests/fixtures/seed.sql',
        'e2e/prisma/schema.prisma',
        'src/user.entity.spec.ts',
      ],
      [manifest('npm', 'typeorm')],
      [],
    ],
    [
      'at most three files per ORM',
      ['a.sql', 'b.sql', 'c.sql', 'd.sql'],
      [],
      signals('SQL', 'a.sql', 'b.sql', 'c.sql'),
    ],
  ])('finds %s', (_name, files, manifests, expected) => {
    expect(findCatalogSignals({ files, manifests }, () => true)).toEqual(
      expected,
    );
  });

  it.each([
    [
      'a schema with a function that inserts rows',
      'CREATE TABLE a (id int);\nCREATE FUNCTION f() AS $$\nBEGIN\n  INSERT INTO log VALUES (1);\nEND $$;',
      true,
    ],
    [
      'a Rails structure.sql with its migration versions',
      'CREATE TABLE public.a (id int);\nINSERT INTO "schema_migrations" (version) VALUES\n(\'1\');',
      true,
    ],
    [
      'a pg_dump with rows',
      'CREATE TABLE public.a (id int);\nCOPY public.a (id) FROM stdin;\n1\n\\.',
      false,
    ],
    [
      'a mysqldump with rows',
      'CREATE TABLE `a` (`id` int);\nINSERT INTO `a` VALUES (1);',
      false,
    ],
    ['a query', 'SELECT * FROM a;', false],
    ['a file too large to read', null, false],
  ])('reads %s', (_name, sql, expected) => {
    expect(definesTablesOnly(sql)).toBe(expected);
  });
});

describe('catalog hints prompt section', () => {
  const postgres = {
    kind: 'Postgres',
    label: 'Postgres',
    mode: 'in-cli',
    matchedSignal: 'pg in package.json',
  };

  it.each<[string, string | undefined, CatalogSignal[], string]>([
    [
      'lists each ORM once, without its files',
      'describe',
      [
        ...signals('Django', 'app/models.py', 'shop/models.py'),
        ...signals('Prisma', 'prisma/schema.prisma'),
      ],
      ['## Catalog hints', 'ORM and SQL signals:', '- Django', '- Prisma'].join(
        '\n',
      ),
    ],
    [
      'keeps the path of a SQL file',
      'describe',
      signals('SQL', 'db/views.sql'),
      ['## Catalog hints', 'ORM and SQL signals:', '- SQL: db/views.sql'].join(
        '\n',
      ),
    ],
    [
      'tells the skill to skip the step when there is no signal',
      'describe',
      [],
      [
        '## Catalog hints',
        'No ORM models or SQL files found. Skip the catalog hints step.',
      ].join('\n'),
    ],
    ...['skip', undefined].map(
      (choice): [string, string | undefined, CatalogSignal[], string] => [
        `tells the skill to skip the step when the choice is ${String(choice)}`,
        choice,
        signals('Prisma', 'prisma/schema.prisma'),
        [
          '## Catalog hints',
          'The user did not choose this step. Skip the catalog hints step.',
        ].join('\n'),
      ],
    ),
  ])('%s', async (_name, choice, found, section) => {
    const session = {
      installDir: '/tmp/app',
      frameworkContext: {
        [DETECTED_WAREHOUSE_SOURCES_KEY]: [postgres],
        [CATALOG_HINTS_KEY]: { signals: found, offered: true },
        [CATALOG_HINTS_CHOICE_KEY]: choice,
      },
    } as unknown as WizardSession;

    expect((await promptFor(session)).endsWith(`\n\n${section}`)).toBe(true);
    // Neither the agent nor a subagent may reach the step's tools when the user did not choose the step.
    expect(warehouse.subagentPosthogTools?.(session)).toEqual(
      choice === 'describe' ? [CATALOG_HINTS_TOOL, JOIN_CANDIDATES_TOOL] : [],
    );
    expect(warehouse.optionalPosthogTools?.(session)).toEqual(
      choice === 'describe' ? CATALOG_HINTS_POSTHOG_TOOLS : [],
    );
  });

  it.each<[string, string | undefined, string, boolean]>([
    ['offers the step for a Postgres app with the flag on', 'true', 'pg', true],
    ['offers nothing with the flag off', 'false', 'pg', false],
    ['offers nothing when the flag cannot be read', undefined, 'pg', false],
    ['offers nothing without an app database', 'true', 'stripe', false],
  ])('%s', async (_name, flag, dependency, offered) => {
    vi.mocked(analytics.getAllFlagsForWizard).mockResolvedValue(
      flag ? { [WIZARD_WAREHOUSE_CATALOG_HINTS_FLAG_KEY]: flag } : {},
    );
    const dir = tempDir();
    try {
      fs.writeFileSync(
        path.join(dir, 'package.json'),
        JSON.stringify({ dependencies: { [dependency]: '^8.0.0' } }),
      );
      fs.mkdirSync(path.join(dir, 'prisma'));
      fs.writeFileSync(path.join(dir, 'prisma', 'schema.prisma'), '');
      const table = 'CREATE TABLE a (id int);\n';
      fs.writeFileSync(path.join(dir, 'schema.sql'), table);
      fs.writeFileSync(
        path.join(dir, 'production-dump.sql'),
        `${table}INSERT INTO a VALUES (1);`,
      );
      const session = buildSession({ installDir: dir, ci: true });
      const setFrameworkContext = (key: string, value: unknown) => {
        session.frameworkContext[key] = value;
      };
      await runDiscovery(warehouse, {
        session,
        setFrameworkContext,
        setProjects: vi.fn(),
      });
      await detectWarehousePrerequisites(session, setFrameworkContext);

      expect(getCatalogHints(session)).toEqual({
        signals: [
          ...signals('Prisma', 'prisma/schema.prisma'),
          ...signals('SQL', 'schema.sql'),
        ],
        offered,
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
