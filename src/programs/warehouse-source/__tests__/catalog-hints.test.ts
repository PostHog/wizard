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
import {
  CATALOG_HINTS_KEY,
  findCatalogSignals,
  type CatalogHints,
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
    expect(findCatalogSignals({ files, manifests })).toEqual(expected);
  });
});

describe('catalog hints prompt section', () => {
  const postgres = {
    kind: 'Postgres',
    label: 'Postgres',
    mode: 'in-cli',
    matchedSignal: 'pg in package.json',
  };

  it.each<[string, CatalogHints, string]>([
    [
      'lists each ORM once, without its files',
      {
        signals: [
          ...signals('Django', 'app/models.py', 'shop/models.py'),
          ...signals('Prisma', 'prisma/schema.prisma'),
        ],
      },
      ['## Catalog hints', 'ORM and SQL signals:', '- Django', '- Prisma'].join(
        '\n',
      ),
    ],
    [
      'keeps the path of a SQL file',
      { signals: signals('SQL', 'db/views.sql') },
      ['## Catalog hints', 'ORM and SQL signals:', '- SQL: db/views.sql'].join(
        '\n',
      ),
    ],
    [
      'tells the skill to skip the step when there is no signal',
      { signals: [] },
      [
        '## Catalog hints',
        'No ORM models or SQL files found. Skip the catalog hints step.',
      ].join('\n'),
    ],
  ])('%s', async (_name, hints, section) => {
    const frameworkContext: Record<string, unknown> = {
      [DETECTED_WAREHOUSE_SOURCES_KEY]: [postgres],
      [CATALOG_HINTS_KEY]: hints,
    };
    const prompt = await promptFor({
      installDir: '/tmp/app',
      frameworkContext,
    } as WizardSession);

    expect(prompt.endsWith(`\n\n${section}`)).toBe(true);
  });

  it('carries what detection found in the project', async () => {
    const dir = tempDir();
    try {
      fs.writeFileSync(
        path.join(dir, 'package.json'),
        JSON.stringify({ dependencies: { pg: '^8.0.0' } }),
      );
      fs.mkdirSync(path.join(dir, 'prisma'));
      fs.writeFileSync(path.join(dir, 'prisma', 'schema.prisma'), '');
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

      expect(await promptFor(session)).toMatch(
        /\n\n## Catalog hints\nORM and SQL signals:\n- Prisma$/,
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
