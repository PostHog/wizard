/** The Self-driving TUI: its flow, its screens, and the login its setup waits on. */
import { OutroKind } from '@shared/outro';
import { SELF_DRIVING_SCOPE_ADDITIONS } from '@tools';
import type { TuiTools } from '@tui/tools/types';
import { SELF_DRIVING_FLOW } from './flow.js';
import { SelfDrivingScreenId } from './screen-ids.js';
import { SelfDrivingIntroScreen } from './screens/SelfDrivingIntroScreen.js';
import { SelfDrivingSetupScreen } from './screens/SelfDrivingSetupScreen.js';

export { SelfDrivingScreenId } from './screen-ids.js';

export const TUI_TOOLS: TuiTools = {
  'self-driving': {
    flow: SELF_DRIVING_FLOW,
    screens: {
      [SelfDrivingScreenId.Intro]: (store) => (
        <SelfDrivingIntroScreen store={store} />
      ),
      [SelfDrivingScreenId.Setup]: (store) => (
        <SelfDrivingSetupScreen store={store} />
      ),
    },
    scopeAdditions: SELF_DRIVING_SCOPE_ADDITIONS,
    start: async ({ store, logIn }) => {
      await store.getGate('intro');
      await store.getGate('health-check');
      await logIn();
    },
    result: ({ session }) =>
      session.outroData?.kind === OutroKind.Success
        ? 'done'
        : session.outroData?.kind === OutroKind.Error
        ? 'error'
        : null,
  },
};
