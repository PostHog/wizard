/** The pickers, the flag and the run step option the shared project picker replaced have no caller left, in code or in docs. */
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';

const REPO = path.resolve(__dirname, '../../..');
const ROOTS = ['src', 'e2e-harness', 'scripts', 'docs', '.claude/skills'];
const TEXT = /\.(ts|tsx|md|json|snap|mjs)$/;

/** Split so this file does not hold the names it looks for. */
const REMOVED = [
  ['scopeInstallDir', 'ToProject'],
  ['wizard-project', '-discovery'],
  ['WIZARD_PROJECT_DISCOVERY', '_FLAG_KEY'],
  ['basic-integration-agentic', '-detection'],
  ['discovery', 'Mode'],
  ['rediscover', 'AfterLogin'],
  ['resolve', 'ProjectDir'],
  ['ErrorTracking', 'DetectScreen'],
  ['SelfDrivingIntegration', 'DetectScreen'],
  ['SourceMaps', 'DetectScreen'],
  ['pick_source_maps', '_project'],
  ['SELF_DRIVING_INTEGRATE', '_PATH_KEY'],
].map((parts) => parts.join(''));

function files(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' ? [] : files(full);
    }
    return TEXT.test(entry.name) ? [full] : [];
  });
}

describe('code the shared project picker replaced', () => {
  const sources = ROOTS.flatMap((root) => files(path.join(REPO, root))).map(
    (file) => ({ file, text: fs.readFileSync(file, 'utf8') }),
  );

  it.each(REMOVED)('has no caller of %s left', (name) => {
    const callers = sources
      .filter(({ text }) => text.includes(name))
      .map(({ file }) => path.relative(REPO, file));
    expect(callers).toEqual([]);
  });

  it('gives no run step a directory of its own', () => {
    // Every run works in the project the picker settles.
    const withTarget = sources
      .filter(({ file }) => file.includes(`${path.sep}src${path.sep}programs`))
      .filter(({ text }) => /\btargetDir\s*[:(]/.test(text))
      .map(({ file }) => path.relative(REPO, file));
    expect(withTarget).toEqual([]);
  });
});
