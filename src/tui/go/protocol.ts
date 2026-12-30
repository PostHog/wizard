/**
 * What the Wizard and the Go TUI say to each other, one JSON object a line.
 * `tui-go/wire.go` holds the same shapes.
 */

import type { ScreenView } from '@tui/screen-view';

/** The version of these messages. Change it, and `protocol` in `tui-go/wire.go`, whenever either side stops understanding the other. */
export const PROTOCOL = 1;

/** Everything on screen. */
export type Frame = {
  type: 'frame';
  version: string;
  /** The token cost line, or null while it is hidden. */
  hud: { cost: string; breakdown: string } | null;
  view: ScreenView;
};

export type ToGo =
  | Frame
  /** An escape sequence for the terminal, such as the window title. */
  | { type: 'raw'; data: string }
  | { type: 'close' };

export type FromGo =
  /** The first message, once it listens. */
  | { type: 'ready'; protocol: number }
  /** A choice or a key, made on the view with this id. */
  | { type: 'act'; view: string; action: string; values?: string[] }
  | { type: 'toggle-hud' }
  | { type: 'interrupt' };
