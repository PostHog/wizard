import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  POSTHOG_JSON_SCHEMA_URL,
  writePostHogJson,
} from '@shared/hog-project/posthog-json';

const project = { host: 'https://us.posthog.com/', projectId: 12345 };

describe('writePostHogJson', () => {
  let root: string;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-json-'));
    fs.mkdirSync(path.join(root, '.git'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const read = (file: string) => fs.readFileSync(file, 'utf8');

  it('creates the file with $schema, host and projectId, in that order', () => {
    const app = path.join(root, 'apps', 'web');
    fs.mkdirSync(app, { recursive: true });

    const written = writePostHogJson(app, project);

    expect(written).toEqual({
      path: path.join(app, 'posthog.json'),
      status: 'created',
    });
    expect(read(written.path)).toBe(
      `${JSON.stringify(
        {
          $schema: POSTHOG_JSON_SCHEMA_URL,
          host: 'https://us.posthog.com',
          projectId: 12345,
        },
        null,
        2,
      )}\n`,
    );
  });

  it('updates the closest file up to the repository root, keeping its other keys and indentation', () => {
    const file = path.join(root, 'posthog.json');
    fs.writeFileSync(
      file,
      '{\n    "errorTracking": { "releaseMode": "event" },\n    "projectId": 1\n}',
    );
    const app = path.join(root, 'apps', 'web');
    fs.mkdirSync(app, { recursive: true });

    const written = writePostHogJson(app, project);

    expect(written).toEqual({ path: file, status: 'updated' });
    expect(read(file)).toBe(
      JSON.stringify(
        {
          $schema: POSTHOG_JSON_SCHEMA_URL,
          host: 'https://us.posthog.com',
          projectId: 12345,
          errorTracking: { releaseMode: 'event' },
        },
        null,
        4,
      ),
    );
  });

  it('leaves a file that already names the project, and one that is not a JSON object, as written', () => {
    const file = path.join(root, 'posthog.json');
    const same = '{"projectId":"12345","host":"https://us.posthog.com"}';
    fs.writeFileSync(file, same);

    expect(writePostHogJson(root, project).status).toBe('unchanged');
    expect(read(file)).toBe(same);

    fs.writeFileSync(file, '[1]');

    expect(writePostHogJson(root, project)).toMatchObject({
      status: 'skipped',
    });
    expect(read(file)).toBe('[1]');
  });

  it('never writes through a link that leaves the folder', () => {
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'posthog-outside-'));
    const target = path.join(outside, 'posthog.json');
    fs.writeFileSync(target, '{}');
    fs.symlinkSync(target, path.join(root, 'posthog.json'));

    const written = writePostHogJson(root, project);

    expect(written).toMatchObject({ status: 'skipped' });
    expect(read(target)).toBe('{}');
    fs.rmSync(outside, { recursive: true, force: true });
  });
});
