/** Shows a store's screens in the Go TUI: sends a frame when what is on screen changes, and applies what the user does there. */

import { flowOwner } from '@tui/flow-owner';
import { createServices } from '@tui/screen-registry';
import { programSequence, ScreenId } from '@tui/screen-sequences';
import type { ScreenSource } from '@tui/screen-view';
import type { ProgramId, WizardStore } from '@tui/store';
import { statusTerminal, type StatusTerminal } from '@utils/terminal-status';
import { buildGoTui } from './binary.js';
import { launchGoTui } from './child.js';
import { frameOf } from './frame.js';
import type { FromGo } from './protocol.js';

/** Whether every screen of the flow has a view for Go to draw. */
export function drawsInGo(program: ProgramId): boolean {
  const views = flowOwner(program).views ?? {};
  return programSequence(program).every(
    ({ id }) => id === ScreenId.Exit || id in views,
  );
}

export function startGoScreens(
  store: WizardStore,
  program: ProgramId,
  handlers: { onInterrupt: () => void; onCrash: (error: Error) => void },
): { status: StatusTerminal; stop: () => Promise<void>; kill: () => void } {
  const services = createServices(store);
  const views = flowOwner(program).views ?? {};
  let shown: { screen: string; source: ScreenSource; stop: () => void } | null =
    null;
  let viewId = '';
  let sent = '';
  let stopped = false;

  const onMessage = (message: FromGo): void => {
    if (stopped) return;
    switch (message.type) {
      case 'act':
        // A key pressed before the last frame arrived was meant for another view.
        if (message.view === viewId)
          shown?.source.act(message.action, message.values ?? []);
        return;
      case 'toggle-hud':
        return store.toggleTokenHud();
      case 'interrupt':
        return handlers.onInterrupt();
    }
  };
  const ui = launchGoTui(buildGoTui(), {
    onMessage,
    onCrash: handlers.onCrash,
  });

  const open = (screen: string) => {
    const source = views[screen](store, services);
    return { screen, source, stop: source.subscribe(sync) };
  };

  function sync(): void {
    if (stopped) return;
    const screen = store.currentScreen;
    if (screen !== shown?.screen) {
      shown?.stop();
      shown = null;
      viewId = '';
      if (screen === ScreenId.Exit) {
        // After a mint failure the host owns the end.
        if (!store.mintHandoff) store.requestExit(0);
        return;
      }
      shown = open(screen);
      shown.source.start();
    }
    if (!shown) return;
    const view = shown.source.view();
    viewId = `${screen}/${view.id}`;
    const frame = frameOf(store, { ...view, id: viewId });
    const text = JSON.stringify(frame);
    if (text !== sent) {
      sent = text;
      ui.show(frame);
    }
    const picker = view.blocks.find((block) => block.type === 'picker');
    store.setAwaitingAnswer(
      picker ? { kind: 'question', msg: picker.message } : null,
    );
  }

  // The host gives the store its session right after this returns.
  const begun = setImmediate(() => {
    unsubscribe = store.subscribe(sync);
    sync();
  });
  let unsubscribe = (): void => undefined;
  const end = (): void => {
    stopped = true;
    clearImmediate(begun);
    unsubscribe();
    shown?.stop();
  };

  return {
    status: statusTerminal(ui.write),
    stop: () => {
      end();
      return ui.close();
    },
    kill: () => {
      end();
      ui.kill();
    },
  };
}
