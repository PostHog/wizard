/** The frame the Go TUI draws for what the store and a screen's view hold now. */

import { tokenCostLineParts } from '@tui/components/TokenCostHud';
import type { ScreenView } from '@tui/screen-view';
import type { WizardStore } from '@tui/store';
import type { Frame } from './protocol.js';

export function frameOf(
  store: Pick<WizardStore, 'version' | 'tokenHudVisible' | 'tokenUsage'>,
  view: ScreenView,
): Frame {
  const { costPart: cost, breakdownPart: breakdown } = tokenCostLineParts(
    store.tokenUsage,
  );
  return {
    type: 'frame',
    version: store.version,
    hud: store.tokenHudVisible ? { cost, breakdown } : null,
    view,
  };
}
