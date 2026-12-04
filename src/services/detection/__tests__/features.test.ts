import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { discoverFeatures } from '@services/detection/features';
import { DiscoveredFeature } from '@shared/discovered-feature';

function makeTmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'features-detect-'));
}

function cleanup(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true });
}

function writePackageJson(
  dir: string,
  deps: Record<string, string> = {},
): void {
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    JSON.stringify({ dependencies: deps }),
  );
}

function writeFile(dir: string, name: string, content: string): void {
  fs.writeFileSync(path.join(dir, name), content);
}

describe('discoverFeatures', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = makeTmpDir();
  });
  afterEach(() => cleanup(tmpDir));

  it('returns empty when no manifest exists', () => {
    expect(discoverFeatures(tmpDir)).toEqual([]);
  });

  it('detects Stripe and LLM features from known packages', () => {
    writePackageJson(tmpDir, { stripe: '13.0.0', openai: '4.0.0' });
    const features = discoverFeatures(tmpDir);

    expect(features).toContain(DiscoveredFeature.Stripe);
    expect(features).toContain(DiscoveredFeature.LLM);
    expect(features).toHaveLength(2);
  });

  it.each(['wrangler', '@astrojs/cloudflare'])(
    'detects a server hook from the Cloudflare package %s',
    (dep) => {
      writePackageJson(tmpDir, { [dep]: '1.0.0' });
      expect(discoverFeatures(tmpDir)).toEqual([DiscoveredFeature.HttpLog]);
    },
  );

  it.each([
    'wrangler.toml',
    'wrangler.jsonc',
    'wrangler.json',
    'middleware.ts',
    'src/middleware.js',
  ])('detects a server hook from %s with no package.json', (file) => {
    fs.mkdirSync(path.dirname(path.join(tmpDir, file)), { recursive: true });
    writeFile(tmpDir, file, 'export {}');
    expect(discoverFeatures(tmpDir)).toEqual([DiscoveredFeature.HttpLog]);
  });

  it('reports the server hook once when a package and a marker file both show it', () => {
    writePackageJson(tmpDir, { wrangler: '3.0.0' });
    writeFile(tmpDir, 'wrangler.toml', 'name = "app"');
    expect(discoverFeatures(tmpDir)).toEqual([DiscoveredFeature.HttpLog]);
  });

  it('returns empty for unrelated dependencies', () => {
    writePackageJson(tmpDir, { react: '18.0.0', express: '4.0.0' });
    expect(discoverFeatures(tmpDir)).toEqual([]);
  });

  it('reads a package.json that starts with a byte order mark', () => {
    fs.writeFileSync(
      path.join(tmpDir, 'package.json'),
      '\uFEFF' + JSON.stringify({ dependencies: { stripe: '13.0.0' } }),
    );
    expect(discoverFeatures(tmpDir)).toEqual([DiscoveredFeature.Stripe]);
  });

  it('handles malformed package.json gracefully', () => {
    fs.writeFileSync(path.join(tmpDir, 'package.json'), 'not valid json');
    expect(discoverFeatures(tmpDir)).toEqual([]);
  });

  describe('Python dependency manifests', () => {
    it('detects LLM from requirements.txt', () => {
      writeFile(
        tmpDir,
        'requirements.txt',
        ['# top comment', '-r other.txt', 'openai==1.50.0', 'flask>=3.0'].join(
          '\n',
        ),
      );
      expect(discoverFeatures(tmpDir)).toEqual([DiscoveredFeature.LLM]);
    });

    it('handles requirements.txt extras and version operators', () => {
      writeFile(
        tmpDir,
        'requirements.txt',
        'anthropic[bedrock] >= 0.30.0; python_version >= "3.10"',
      );
      expect(discoverFeatures(tmpDir)).toEqual([DiscoveredFeature.LLM]);
    });

    it('detects LLM from PEP 621 pyproject.toml dependencies', () => {
      writeFile(
        tmpDir,
        'pyproject.toml',
        [
          '[project]',
          'name = "demo"',
          'dependencies = [',
          '  "fastapi>=0.110",',
          '  "anthropic>=0.30",',
          ']',
        ].join('\n'),
      );
      expect(discoverFeatures(tmpDir)).toEqual([DiscoveredFeature.LLM]);
    });

    it('detects LLM from Poetry pyproject.toml dependencies and ignores python pin', () => {
      writeFile(
        tmpDir,
        'pyproject.toml',
        [
          '[tool.poetry.dependencies]',
          'python = "^3.11"',
          'langchain = "^0.1.0"',
          '',
          '[tool.poetry.group.dev.dependencies]',
          'pytest = "*"',
        ].join('\n'),
      );
      expect(discoverFeatures(tmpDir)).toEqual([DiscoveredFeature.LLM]);
    });

    it('detects LLM from legacy Poetry dev-dependencies section', () => {
      writeFile(
        tmpDir,
        'pyproject.toml',
        [
          '[tool.poetry.dev-dependencies]',
          'litellm = "^1.0"',
          'pytest = "*"',
        ].join('\n'),
      );
      expect(discoverFeatures(tmpDir)).toEqual([DiscoveredFeature.LLM]);
    });

    it('detects LLM from Pipfile [packages] and normalizes underscores', () => {
      writeFile(
        tmpDir,
        'Pipfile',
        [
          '[packages]',
          'flask = "*"',
          'llama_index = "*"',
          '',
          '[dev-packages]',
          'pytest = "*"',
        ].join('\n'),
      );
      expect(discoverFeatures(tmpDir)).toEqual([DiscoveredFeature.LLM]);
    });

    it('returns empty for Python projects with no LLM deps', () => {
      writeFile(
        tmpDir,
        'requirements.txt',
        ['flask==3.0', 'sqlalchemy==2.0'].join('\n'),
      );
      writeFile(
        tmpDir,
        'pyproject.toml',
        ['[project]', 'dependencies = ["fastapi"]'].join('\n'),
      );
      expect(discoverFeatures(tmpDir)).toEqual([]);
    });

    it('does not double-emit LLM when both Node and Python manifests have LLM deps', () => {
      writePackageJson(tmpDir, { openai: '4.0.0' });
      writeFile(tmpDir, 'requirements.txt', 'anthropic==0.30.0');
      expect(discoverFeatures(tmpDir)).toEqual([DiscoveredFeature.LLM]);
    });
  });
});
