/**
 * Which TUI draws this run: Ink, or the Go one in `tui-go/`. Dev builds only;
 * see docs/local-dev.md#choosing-the-tui.
 */

export const TUI_RENDERERS = ['ink', 'go'] as const;
export type TuiRenderer = (typeof TUI_RENDERERS)[number];

let picked: TuiRenderer = 'ink';

/** Called once from the yargs middleware, which covers the flag and the env var. */
export function initTuiRenderer(raw: unknown): void {
  picked = TUI_RENDERERS.find((renderer) => renderer === raw) ?? 'ink';
}

/** The TUI this process was asked to use; Ink unless told otherwise. */
export function getTuiRenderer(): TuiRenderer {
  return picked;
}
