/**
 * @module config/policy
 * @description Canonical public aggregation facade for policy contracts.
 *
 * Implementation lives in focused policy-* modules. Keep this file as the
 * public entry point for `config/policy.js` imports.
 */

export type {
  AuditPolicy,
  TimestampAssurancePolicy,
  FlowGuardPolicy,
  PolicyMode,
  EffectiveGateBehavior,
  PolicyDegradedReason,
  PolicySource,
  CentralMinimumMode,
  CentralPolicyBundle,
  CentralPolicyEvidence,
  HydratePolicyResolution,
  PolicyResolutionReason,
  DiscoveryHealthPolicy,
  DiscoveryHealthEnforcement,
  DiscoveryHealthDegradedAction,
  DiscoveryHealthDriftAction,
  ValidationEvidencePolicy,
  ValidationEvidenceEnforcement,
  ChallengePolicy,
  ChallengeKind,
} from './policy-types.js';
export {
  CHALLENGE_POLICY_V1,
  CHALLENGE_POLICY_VERSION,
  challengeKindForObligation,
  defaultDiscoveryHealthForMode,
  defaultValidationEvidenceForMode,
} from './policy-types.js';

export { PolicyConfigurationError } from './policy-errors.js';
export type { PolicyConfigurationErrorCode } from './policy-errors.js';

export {
  SOLO_POLICY,
  TEAM_POLICY,
  TEAM_CI_POLICY,
  REGULATED_POLICY,
  getPolicyPreset,
  policyModes,
} from './policy-presets.js';

export { detectCiContext } from './policy-ci.js';

export {
  loadCentralPolicyEvidence,
  validateExistingPolicyAgainstCentral,
  centralMinimumViolations,
  classifyPolicyProtectionChange,
} from './policy-central.js';
export type {
  PolicyProtectionClassification,
  PolicyProtectionDimension,
} from './policy-central.js';

export {
  resolvePolicyForHydrate,
  resolvePolicyWithContext,
  resolveRuntimePolicyMode,
  buildHydratePolicyOptionsFromConfig,
} from './policy-resolver.js';
export type { HydratePolicyOptions, PolicyResolution } from './policy-resolver.js';

export {
  createPolicySnapshot,
  freezePolicySnapshot,
  resolvePolicyFromSnapshot,
} from './policy-snapshot.js';
