/** Atomic writes that a link planted in the user's project can't redirect. */
import { randomBytes } from 'node:crypto';
import {
  closeSync,
  constants as fsConstants,
  fchmodSync,
  lstatSync,
  openSync,
  renameSync,
  unlinkSync,
  writeSync,
  type Stats,
} from 'node:fs';

/** The destination exists and is a link, directory, FIFO or device. */
export class NotRegularFileError extends Error {
  constructor(readonly targetPath: string) {
    super(`destination is not a regular file: ${targetPath}`);
    this.name = 'NotRegularFileError';
  }
}

export interface AtomicWriteOptions {
  /** Final permission bits. Omitted, a replaced file keeps its mode and a new one gets 0o666 less the umask. */
  mode?: number;
}

/** Replace `targetPath` with `text` in one rename. Throws `NotRegularFileError` for a link or other non-regular destination. */
export function writeFileAtomic(
  targetPath: string,
  text: string,
  options: AtomicWriteOptions = {},
): void {
  const existing = lstatOrUndefined(targetPath);
  if (existing && !existing.isFile()) {
    throw new NotRegularFileError(targetPath);
  }
  const mode = options.mode ?? (existing ? existing.mode & 0o777 : undefined);

  const tmpPath = `${targetPath}.tmp-${process.pid}-${randomBytes(6).toString(
    'hex',
  )}`;
  let fd: number | undefined;
  try {
    fd = openSync(
      tmpPath,
      fsConstants.O_WRONLY |
        fsConstants.O_CREAT |
        fsConstants.O_NOFOLLOW |
        fsConstants.O_EXCL,
      mode ?? 0o666,
    );
    writeSync(fd, text, null, 'utf8');
    // The umask narrows the open() mode, so set an explicit or kept mode outright.
    if (mode !== undefined) fchmodSync(fd, mode);
    closeSync(fd);
    fd = undefined;
    renameSync(tmpPath, targetPath);
  } catch (error) {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // The write already failed, so a close error on top is noise.
      }
    }
    try {
      unlinkSync(tmpPath);
    } catch {
      // Nothing was created at tmpPath, or the rename already consumed it.
    }
    throw error;
  }
}

function lstatOrUndefined(filePath: string): Stats | undefined {
  try {
    return lstatSync(filePath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}
