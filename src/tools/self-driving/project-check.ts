import fs from 'fs';
import path from 'path';
import { DUMMY_PROJECT_API_KEY } from '@shared/constants';
import { boundedGlob, safeReadFile } from '@utils/bounded-fs';
import { sanitizeReportedPath } from '@utils/env-scan';

// A project token is public: it ships in client bundles. Personal keys (`phx_`) never match.
const PROJECT_TOKEN = /\bphc_[A-Za-z0-9]{32,}\b/g;
const SOURCE_FILES =
  '**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts,vue,svelte,astro,html,py,rb,php,go,rs,java,kt,swift,dart,ex,exs,cs,json,yml,yaml,toml,xml,plist,erb}';
const MAX_SOURCE_FILES = 5_000;
const FILES_PER_TURN = 50;

/** Why the picked project may be wrong. A mismatch's `file` is safe to print, not to open. */
export type ProjectDoubt =
  | { kind: 'mismatch'; file: string }
  | { kind: 'incomplete' };

/**
 * The first file with another project's token, or `incomplete` when part of the
 * repo went unread. Null when the repo has no token or also has this project's:
 * a monorepo can send to several projects.
 */
export async function findProjectDoubt(
  installDir: string,
  projectApiKey: string,
): Promise<ProjectDoubt | null> {
  if (projectApiKey === DUMMY_PROJECT_API_KEY) return null;
  // A glob reports an unreadable root as an empty one.
  let complete = await fs.promises.access(installDir, fs.constants.R_OK).then(
    () => true,
    () => false,
  );
  const onTruncated = (): void => {
    complete = false;
  };
  const [envFiles, sourceFiles] = await Promise.all([
    boundedGlob('**/.env*', {
      cwd: installDir,
      dot: true,
      deep: 4,
      onTruncated,
    }),
    boundedGlob(SOURCE_FILES, {
      cwd: installDir,
      limit: MAX_SOURCE_FILES,
      onTruncated,
    }),
  ]);
  let mismatch: ProjectDoubt | null = null;
  let read = 0;
  for (const file of new Set([...envFiles, ...sourceFiles])) {
    const tokens: string[] =
      safeReadFile(path.join(installDir, file))?.match(PROJECT_TOKEN) ?? [];
    if (tokens.includes(projectApiKey)) return null;
    if (tokens.length > 0) {
      mismatch ??= { kind: 'mismatch', file: sanitizeReportedPath(file) };
    }
    // Reads are synchronous, so let the screen redraw between batches.
    if (++read % FILES_PER_TURN === 0) {
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
  return mismatch ?? (complete ? null : { kind: 'incomplete' });
}
