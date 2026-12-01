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
  run_project: '.',
  repo_type: 'monorepo',
  workspace_tool: 'pnpm',
  complete: true,
  project_count: 2,
  ranked_by: 'decisions',
  selection: {
    projects: [
      {
        path: 'apps/web',
        framework: 'nextjs',
        framework_name: 'Next.js',
        eligible: true,
        exclusion_reason: null,
        exclusion_label: null,
        pickable: false,
        is_main_app: true,
        is_run_project: false,
      },
    ],
    default_project: 'apps/web',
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
  writeDiscoveryResult(RESULT, {}, dir);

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
  writeDiscoveryResult(RESULT, { discoveryOut: file }, dir);
  expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(RESULT);
  expect(written.join('')).not.toContain(DISCOVERY_LINE_PREFIX);

  const target = path.join(dir, 'elsewhere.json');
  fs.writeFileSync(target, 'keep');
  const link = path.join(dir, 'discovery-link.json');
  fs.symlinkSync(target, link);
  expect(() =>
    writeDiscoveryResult(RESULT, { discoveryOut: link }, dir),
  ).toThrow('--discovery-out');
  expect(fs.readFileSync(target, 'utf8')).toBe('keep');
});
