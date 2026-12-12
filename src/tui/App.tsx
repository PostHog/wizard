import { useCallback, useMemo } from 'react';
import { ScreenContainer } from './primitives/index.js';
import type { WizardStore } from './store.js';
import type { AnswerWait } from './tui-state.js';
import { AnswerWaitProvider } from './hooks/useAwaitsAnswer.js';
import { createScreens, createServices } from './screen-registry.js';

interface AppProps {
  store: WizardStore;
}

export const App = ({ store }: AppProps) => {
  const services = useMemo(() => createServices(store), [store]);
  const screens = useMemo(
    () => createScreens(store, services),
    [store, services],
  );

  const onAnswerWait = useCallback(
    (wait: AnswerWait | null) => store.setAwaitingAnswer(wait),
    [store],
  );

  return (
    <AnswerWaitProvider onChange={onAnswerWait}>
      <ScreenContainer store={store} screens={screens} />
    </AnswerWaitProvider>
  );
};
