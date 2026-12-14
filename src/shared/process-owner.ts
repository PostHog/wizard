/**
 * Whether the Wizard owns its process. The `wizard` binary does. A program that
 * runs the Wizard through `run(args)`, such as hog, keeps its own process, so
 * the Wizard leaves process-wide hooks, such as exception capture, to it.
 */
let owned = false;

/** Called by the `wizard` binary before any module that installs a process-wide hook loads. */
export function claimProcess(): void {
  owned = true;
}

export function ownsProcess(): boolean {
  return owned;
}
