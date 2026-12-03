/**
 * Switchboard flags, one module per experiment. Every experiment declares its
 * own scope — which program(s) its flags route — so the flag→program mapping
 * is readable per file, never implied. `schemes.ts` owns the shared config
 * shapes and resolution; `model-overrides.ts` owns the one flag that sets
 * models and efforts.
 */
import { SELF_DRIVING_EXPERIMENT } from './self-driving';
import {
  routeFromConfigFlag,
  type FlagRoute,
  type HarnessExperiment,
} from './schemes';

/** Every routing experiment. An experiment routes ONLY by being listed here, and only for the program it declares. */
export const HARNESS_EXPERIMENTS: readonly HarnessExperiment[] = [
  SELF_DRIVING_EXPERIMENT,
];

/** The flag-driven route for a program, or undefined when no experiment covers it or its flags don't validly route. */
export function resolveFlagRoute(
  program: string,
  flags: Record<string, string>,
  flagPayloads?: Record<string, unknown>,
): FlagRoute | undefined {
  const experiment = HARNESS_EXPERIMENTS.find((e) => e.program === program);
  return (
    experiment && routeFromConfigFlag(experiment.flags, flags, flagPayloads)
  );
}

export {
  parseModelOverrides,
  readGatewayAllowlist,
  readModelOverrides,
  reportRejectedOverrides,
  unknownTaskOverrides,
  type GatewayAllowlist,
  type ModelOverrides,
  type OverrideEntry,
  type RejectedOverride,
} from './model-overrides';
export type { ConfigFlag, FlagRoute, HarnessExperiment } from './schemes';
