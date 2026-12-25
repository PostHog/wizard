/**
 * Switchboard flags. `model-overrides.ts` owns `wizard-model-overrides`, the
 * one flag that sets models and efforts, checked against
 * `wizard-gateway-allowlist`. No flag routes a program's harness or sequence;
 * a program's binding does.
 */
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
