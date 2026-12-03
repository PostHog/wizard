/**
 * Self-driving pi experiment.
 *
 * Flag:   wizard-self-driving-use-pi-harness (bool; payload `{harness?,
 *         sequence?}`)
 * Routes: ONLY `self-driving` — the harness and sequence the payload pins.
 *         Models come from `wizard-model-overrides`; a legacy `model` or
 *         `effort` key is ignored. An invalid payload keeps the non-flagged
 *         binding default.
 */
import { WIZARD_SELF_DRIVING_USE_PI_HARNESS_FLAG_KEY } from '@shared/constants';
import type { HarnessExperiment } from './schemes';

export const SELF_DRIVING_EXPERIMENT: HarnessExperiment = {
  program: 'self-driving',
  flags: {
    useFlag: WIZARD_SELF_DRIVING_USE_PI_HARNESS_FLAG_KEY,
  },
};
