import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Integration } from '@shared/constants';
import { DiscoveredFeature } from '@shared/discovered-feature';
import { buildSession } from '@services/session/wizard-session';
import { FRAMEWORK_REGISTRY } from '@services/frameworks/registry';
import { DETECTED_WAREHOUSE_SOURCES_KEY } from '@services/warehouse-sources/detect';
import {
  getProject,
  getTraits,
  joinProjectPath,
  toMatchKeys,
} from '@services/project-discovery';

const session = (overrides: Parameters<typeof buildSession>[0] = {}) =>
  buildSession({ installDir: '/repo', ...overrides });

describe('joinProjectPath', () => {
  it.each([
    ['.', 'apps/web', 'apps/web'],
    ['.', 'apps/web/', 'apps/web'],
    ['.', './', '.'],
    ['.', 'apps\\web', 'apps/web'],
    ['apps', 'web/', 'apps/web'],
    ['apps/web', '.', 'apps/web'],
  ])('joins %s and %s as %s', (base, projectPath, expected) => {
    expect(joinProjectPath(base, projectPath)).toBe(expected);
  });
});

describe('getTraits', () => {
  it('has no traits before detection settles anything', () => {
    expect(getTraits(session())).toEqual({});
  });

  it('reads the framework from the session', () => {
    const value = session();
    value.integration = Integration.django;
    expect(getTraits(value)).toEqual({
      framework: Integration.django,
      projectRole: 'app',
    });
  });

  it.each(Object.values(Integration))(
    'has no %s variant until the framework context is gathered',
    (framework) => {
      const value = session();
      value.integration = framework;
      expect(getTraits(value).frameworkVariant).toBeUndefined();
    },
  );

  it('says a project calls an LLM API only when an LLM SDK is a dependency', () => {
    const value = session();
    value.discoveredFeatures = [DiscoveredFeature.Stripe];
    expect(getTraits(value).callsLlmApi).toBeUndefined();
    value.discoveredFeatures = [DiscoveredFeature.LLM];
    expect(getTraits(value).callsLlmApi).toBe('yes');
  });

  it('says the run project has a server hook when its scan found one', () => {
    const value = session();
    value.discoveredFeatures = [DiscoveredFeature.LLM];
    expect(getTraits(value).serverHttpHook).toBeUndefined();
    value.discoveredFeatures = [DiscoveredFeature.HttpLog];
    expect(getTraits(value).serverHttpHook).toBe('yes');
  });

  it('reads the MCP server candidates and the warehouse sources', () => {
    const value = session();
    value.mcpServerCandidates = ['apps/mcp'];
    value.frameworkContext = {
      [DETECTED_WAREHOUSE_SOURCES_KEY]: [
        { kind: 'Stripe', label: 'Stripe', mode: 'guided', matchedSignal: 'x' },
        {
          kind: 'Postgres',
          label: 'Postgres',
          mode: 'guided',
          matchedSignal: 'y',
        },
      ],
    };
    const traits = getTraits(value);
    expect(traits.mcpServers).toEqual(['apps/mcp']);
    expect(traits.warehouseSources).toEqual(['Stripe', 'Postgres']);
  });

  it('knows only the run project', () => {
    const value = session();
    value.integration = Integration.django;
    expect(getTraits(value, 'apps/web')).toEqual({});
    expect(getProject(value)).toEqual({
      path: '.',
      traits: getTraits(value),
    });
  });

  it('reads the same traits wherever the workspace root puts the run project', () => {
    const atRoot = session();
    atRoot.integration = Integration.django;
    const inMember = session();
    inMember.integration = Integration.django;
    inMember.runProject = 'apps/web';
    expect(getTraits(inMember, inMember.runProject)).toEqual(
      getTraits(atRoot, '.'),
    );
    expect(getTraits(inMember, '.')).toEqual({});
    expect(getProject(inMember).path).toBe('apps/web');
  });
});

describe('the Nuxt variant', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuxt-variant-'));
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  /** The variant of a project whose package.json declares these dependencies. */
  const variantOf = async (dependencies: Record<string, string>) => {
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({ dependencies }),
    );
    const value = session({ installDir: dir });
    value.integration = Integration.nuxt;
    value.frameworkContext =
      (await FRAMEWORK_REGISTRY[Integration.nuxt].metadata.gatherContext?.({
        installDir: dir,
        debug: false,
        ci: false,
        benchmark: false,
        yaraReport: false,
      })) ?? {};
    return getTraits(value).frameworkVariant;
  };

  it.each([
    ['^3.12.0', '3.x'],
    ['4.1.2', '4.x'],
  ])('is the major version of nuxt %s', async (version, variant) => {
    expect(await variantOf({ nuxt: version })).toBe(variant);
  });

  it.each(['latest', 'workspace:*', 'github:nuxt/nuxt'])(
    'is absent when the version %s cannot be read',
    async (version) => {
      expect(await variantOf({ nuxt: version })).toBeUndefined();
    },
  );

  it('is absent when nuxt is not a dependency', async () => {
    expect(await variantOf({ vue: '^3.4.0' })).toBeUndefined();
  });
});

describe('toMatchKeys', () => {
  it('carries the framework and its variant, keyed as skills tag them', () => {
    const value = session();
    value.integration = Integration.nextjs;
    value.frameworkContext = { router: 'pages-router' };
    value.discoveredFeatures = [DiscoveredFeature.LLM];
    value.mcpServerCandidates = ['apps/mcp'];
    expect(toMatchKeys(getTraits(value))).toEqual({
      framework: [Integration.nextjs],
      frameworkVariant: ['pages-router'],
    });
  });

  it('is empty when no framework is detected', () => {
    expect(toMatchKeys(getTraits(session()))).toEqual({});
  });
});
