/** A discovery result reaches its caller on one `phw-discovery:` line, or as a JSON file under `--discovery-out`. */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DiscoveryResult } from '@programs/types';
import {
  DISCOVERY_LINE_PREFIX,
  wantsDiscoveryOnly,
  writeDiscoveryResult,
} from '../run-non-interactive';

const RESULT: DiscoveryResult = {
  program_id: 'posthog-integration',
  wizard_version: '0.0.0-test',
  run_app: '.',
  repo_type: 'monorepo',
  workspace_tool: 'pnpm',
  complete: true,
  app_count: 2,
  ranked_by: 'decisions',
  selection: {
    apps: [
      {
        path: 'apps/web',
        framework: 'nextjs',
        framework_name: 'Next.js',
        eligible: true,
        exclusion_reason: null,
        exclusion_label: null,
        pickable: false,
        is_main_app: true,
        is_run_app: false,
      },
    ],
    default_app: 'apps/web',
    has_choice: false,
  },
  nothing_to_set_up: null,
};

let dir: string;
let written: string[];
beforeEach(() => {
  dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'discovery-out-')),
  );
  written = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    written.push(String(chunk));
    return true;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

it('stops at discovery only with --discovery-only', () => {
  expect(wantsDiscoveryOnly({ discoveryOnly: true })).toBe(true);
  expect(wantsDiscoveryOnly({})).toBe(false);
});

it('prints the result on one line a caller can find among the log lines', () => {
  writeDiscoveryResult(RESULT, {}, dir, dir);

  expect(written).toHaveLength(1);
  expect(written[0].startsWith(DISCOVERY_LINE_PREFIX)).toBe(true);
  expect(written[0].endsWith('\n')).toBe(true);
  expect(written[0].trimEnd().split('\n')).toHaveLength(1);
  expect(JSON.parse(written[0].slice(DISCOVERY_LINE_PREFIX.length))).toEqual(
    RESULT,
  );
});

it('saves the result to --discovery-out instead, and refuses a link in the repo', () => {
  const file = path.join(dir, 'out', 'discovery.json');
  writeDiscoveryResult(RESULT, { discoveryOut: file }, dir, dir);
  expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(RESULT);
  expect(written.join('')).not.toContain(DISCOVERY_LINE_PREFIX);

  const target = path.join(dir, 'elsewhere.json');
  fs.writeFileSync(target, 'keep');
  const link = path.join(dir, 'discovery-link.json');
  fs.symlinkSync(target, link);
  expect(() =>
    writeDiscoveryResult(RESULT, { discoveryOut: link }, dir, dir),
  ).toThrow('--discovery-out');
  expect(fs.readFileSync(target, 'utf8')).toBe('keep');
});

it('refuses a link under the repo root when the file is outside the install dir and the working directory', () => {
  const root = path.join(dir, 'checkout');
  const installDir = path.join(root, 'apps', 'web');
  fs.mkdirSync(installDir, { recursive: true });
  const outside = path.join(dir, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'result.json'), 'keep');
  fs.symlinkSync(outside, path.join(root, 'reports'));

  expect(() =>
    writeDiscoveryResult(
      RESULT,
      { discoveryOut: path.join(root, 'reports', 'result.json') },
      installDir,
      root,
    ),
  ).toThrow('--discovery-out');
  expect(fs.readFileSync(path.join(outside, 'result.json'), 'utf8')).toBe(
    'keep',
  );
});
