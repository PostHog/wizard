/**
 * A `write` mock that reports completion, as a drained stream does: a run waits
 * for stdout and stderr to flush before it ends. `sink` collects what was written.
 */
export function drainedWrite(sink?: string[]): typeof process.stdout.write {
  return ((chunk: unknown, ...rest: unknown[]) => {
    sink?.push(String(chunk));
    const done = rest.find((arg) => typeof arg === 'function') as
      | (() => void)
      | undefined;
    done?.();
    return true;
  }) as typeof process.stdout.write;
}
