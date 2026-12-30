/**
 * A screen as data: what it says and which keys it takes, with no layout engine
 * or framework behind it. Ink draws it through `SourceScreen` and the Go TUI
 * draws the same value, sent to it as JSON.
 */

/** A named colour; each renderer maps it to its own. */
export type Tone = 'accent' | 'primary' | 'success' | 'error' | 'muted';

export type TextSpan = {
  text: string;
  tone?: Tone;
  bold?: boolean;
  dim?: boolean;
};

/** A run of text in one style, or an animated spinner one cell wide. */
export type Span = TextSpan | { spinner: true };

export type ViewOption = {
  label: string;
  value: string;
  hint?: string;
  /** Single-select only: full brightness when unfocused; its hint stays dim. */
  prominent?: boolean;
  /** Single-select only: a blank row above. */
  spaced?: boolean;
};

export type PickerBlock = {
  type: 'picker';
  mode: 'single' | 'multi';
  message?: string;
  options: ViewOption[];
  /** The action a choice sends, with the chosen values. */
  action: string;
};

export type Block =
  | { type: 'text'; spans: Span[] }
  | { type: 'gap' }
  | PickerBlock;

export type ViewKey = {
  key: 'enter' | 'escape';
  action: string;
  /** What the hints bar says the key does. Unset: the bar leaves it out. */
  hint?: string;
};

export type ScreenView = {
  /** Changes when the choices on screen do: a renderer then starts its picker afresh, and a key sent for an older id is dropped. */
  id: string;
  blocks: Block[];
  keys: ViewKey[];
};

/** What a screen shows and does, whichever renderer draws it. */
export type ScreenSource = {
  /** Begin the screen's work. Called once, when the screen first shows. */
  start: () => void;
  view: () => ScreenView;
  /** A value that changes whenever `view()` would. */
  snapshot: () => unknown;
  subscribe: (onChange: () => void) => () => void;
  act: (action: string, values: string[]) => void;
};

/** One line of text; a plain string is a span with no style. */
export const text = (...spans: (string | Span)[]): Block => ({
  type: 'text',
  spans: spans.map((span) =>
    typeof span === 'string' ? { text: span } : span,
  ),
});

export const gap: Block = { type: 'gap' };
