/**
 * @module config/policy-resolver
 * @description Runtime and hydrate-time policy resolution authority.
 */

import { isActorAssurance, type ActorAssurance } from '../shared/actor-assurance.js';
import type { IdpConfig, IdentityProviderMode } from '../shared/policy-idp-config.js';
import { getAdapterLogger } from '../logging/adapter-logger.js';
import type {
  EffectiveGateBehavior,
  CentralPolicyEvidence,
  DiscoveryHealthPolicy,
  FlowGuardPolicy,
  HydratePolicyResolution,
  PolicyDegradedReason,
  PolicyMode,
  PolicySource,
  ReviewBudget,
  ValidationEvidencePolicy,
} from './policy-types.js';
import { PolicyConfigurationError } from './policy-errors.js';
import { detectCiContext } from './policy-ci.js';
import {
  centralMinimumViolations,
  classifyPolicyProtectionChange,
  loadCentralPolicyEvidence,
} from './policy-central.js';
import { getPolicyPreset, TEAM_POLICY } from './policy-presets.js';
import { normalizePolicyMode } from './policy-presets.js';
import type { FlowGuardConfig } from './flowguard-config.js';

/** Detailed policy resolution result (requested vs effective). */
export interface PolicyResolution {
  readonly requestedMode: PolicyMode;
  readonly effectiveMode: PolicyMode;
  readonly effectiveGateBehavior: EffectiveGateBehavior;
  readonly degradedReason?: PolicyDegradedReason;
  readonly policy: FlowGuardPolicy;
}

export interface HydratePolicyOptions {
  explicitMode?: PolicyMode;
  repoMode?: PolicyMode;
  defaultMode: PolicyMode;
  ciContext: boolean;
  centralPolicyPath?: string;
  digestFn: (text: string) => string;
  readFileFn?: (path: string) => Promise<string>;
  configReviewBudget?: Partial<ReviewBudget>;
  configMaxIncoherentReviewerCaptureRetries?: number;
  configMaxReviewerOutputRepairAttempts?: number;
  configMinimumActorAssuranceForApproval?: ActorAssurance;
  configIdentityProvider?: IdpConfig;
  configIdentityProviderMode?: IdentityProviderMode;
  configEnforceRiskClassification?: boolean;
  configRiskTriggerPaths?: FlowGuardPolicy['riskTriggerPaths'];
  configAllowRiskDowngradeOverride?: boolean;
  configAllowReducedCeremony?: boolean;
  configDiscoveryHealth?: Partial<DiscoveryHealthPolicy>;
  configValidationEvidence?: Partial<ValidationEvidencePolicy>;
}

interface RequestedPolicyContext {
  readonly requestedMode: PolicyMode;
  readonly requestedSource: Exclude<PolicySource, 'central'>;
  readonly requestedResolution: PolicyResolution;
  readonly policyWithOverrides: FlowGuardPolicy;
}

function resolveMinAssurance(base: FlowGuardPolicy, configMin?: string): ActorAssurance {
  return isActorAssurance(configMin) ? configMin : base.minimumActorAssuranceForApproval;
}

function resolveDiscoveryHealth(
  base: DiscoveryHealthPolicy,
  override?: Partial<DiscoveryHealthPolicy>,
): DiscoveryHealthPolicy {
  return {
    enforcement: override?.enforcement ?? base.enforcement,
    onDegraded: override?.onDegraded ?? base.onDegraded,
    onDrift: override?.onDrift ?? base.onDrift,
  };
}

function resolveValidationEvidence(
  base: ValidationEvidencePolicy,
  override?: Partial<ValidationEvidencePolicy>,
): ValidationEvidencePolicy {
  return {
    enforcement: override?.enforcement ?? base.enforcement,
    allowNoCommands: override?.allowNoCommands ?? base.allowNoCommands,
  };
}

function resolveReviewBudget(base: ReviewBudget, override?: Partial<ReviewBudget>): ReviewBudget {
  return {
    plan: override?.plan ?? base.plan,
    architecture: override?.architecture ?? base.architecture,
    implementation: override?.implementation ?? base.implementation,
  };
}

/** Apply user-level config overrides (iteration limits, assurance, IdP) to a base policy. */
function applyConfigOverrides(
  basePolicy: FlowGuardPolicy,
  opts: {
    configReviewBudget?: Partial<ReviewBudget>;
    configMaxIncoherentReviewerCaptureRetries?: number;
    configMaxReviewerOutputRepairAttempts?: number;
    configMinimumActorAssuranceForApproval?: ActorAssurance;
    configIdentityProvider?: IdpConfig;
    configIdentityProviderMode?: IdentityProviderMode;
    configEnforceRiskClassification?: boolean;
    configRiskTriggerPaths?: FlowGuardPolicy['riskTriggerPaths'];
    configAllowRiskDowngradeOverride?: boolean;
    configAllowReducedCeremony?: boolean;
    configDiscoveryHealth?: Partial<DiscoveryHealthPolicy>;
    configValidationEvidence?: Partial<ValidationEvidencePolicy>;
  },
): FlowGuardPolicy {
  return {
    ...basePolicy,
    reviewBudget: resolveReviewBudget(basePolicy.reviewBudget, opts.configReviewBudget),
    maxIncoherentReviewerCaptureRetries:
      opts.configMaxIncoherentReviewerCaptureRetries ??
      basePolicy.maxIncoherentReviewerCaptureRetries,
    maxReviewerAttempts:
      opts.configMaxReviewerOutputRepairAttempts ?? basePolicy.maxReviewerAttempts,
    minimumActorAssuranceForApproval: resolveMinAssurance(
      basePolicy,
      opts.configMinimumActorAssuranceForApproval,
    ),
    ...(opts.configIdentityProvider !== undefined
      ? { identityProvider: opts.configIdentityProvider }
      : {}),
    identityProviderMode: opts.configIdentityProviderMode ?? basePolicy.identityProviderMode,
    enforceRiskClassification:
      opts.configEnforceRiskClassification ?? basePolicy.enforceRiskClassification,
    allowReducedCeremony: opts.configAllowReducedCeremony ?? basePolicy.allowReducedCeremony,
    riskTriggerPaths: opts.configRiskTriggerPaths ?? basePolicy.riskTriggerPaths,
    discoveryHealth: resolveDiscoveryHealth(basePolicy.discoveryHealth, opts.configDiscoveryHealth),
    validationEvidence: resolveValidationEvidence(
      basePolicy.validationEvidence,
      opts.configValidationEvidence,
    ),
  };
}

function resolveRequestedPolicy(opts: HydratePolicyOptions): RequestedPolicyContext {
  const requestedSource: Exclude<PolicySource, 'central'> = opts.explicitMode
    ? 'explicit'
    : opts.repoMode
      ? 'repo'
      : 'default';
  const requestedMode = opts.explicitMode ?? opts.repoMode ?? opts.defaultMode;
  const requestedResolution = resolvePolicyWithContext(requestedMode, opts.ciContext);
  const policyWithOverrides = applyConfigOverrides(requestedResolution.policy, opts);

  return { requestedMode, requestedSource, requestedResolution, policyWithOverrides };
}

function hydrateFromRequested(ctx: RequestedPolicyContext): HydratePolicyResolution {
  return {
    requestedMode: ctx.requestedMode,
    requestedSource: ctx.requestedSource,
    effectiveMode: ctx.requestedResolution.effectiveMode,
    effectiveSource: ctx.requestedSource,
    effectiveGateBehavior: ctx.requestedResolution.effectiveGateBehavior,
    ...(ctx.requestedResolution.degradedReason !== undefined
      ? { degradedReason: ctx.requestedResolution.degradedReason }
      : {}),
    policy: ctx.policyWithOverrides,
  };
}

function assertMeetsCentralMinimum(
  policy: FlowGuardPolicy,
  minimumMode: CentralPolicyEvidence['minimumMode'],
  code: 'EXPLICIT_WEAKER_THAN_CENTRAL' | 'POLICY_BELOW_CENTRAL_MINIMUM',
  label: string,
): void {
  const violations = centralMinimumViolations(policy, minimumMode);
  if (violations.length === 0) return;
  throw new PolicyConfigurationError(
    code,
    `${label} '${policy.mode}' is weaker than central minimum '${minimumMode}' (${violations.join(', ')})`,
  );
}

async function resolveCentralPolicyForHydrate(
  opts: HydratePolicyOptions & { centralPolicyPath: string },
  ctx: RequestedPolicyContext,
): Promise<HydratePolicyResolution> {
  const centralEvidence = await loadCentralPolicyEvidence(
    opts.centralPolicyPath,
    opts.digestFn,
    opts.readFileFn,
  );
  const minimumMode = centralEvidence.minimumMode;

  if (ctx.requestedSource === 'explicit') {
    assertMeetsCentralMinimum(
      ctx.policyWithOverrides,
      minimumMode,
      'EXPLICIT_WEAKER_THAN_CENTRAL',
      'Explicit policy mode',
    );
    const stronger =
      classifyPolicyProtectionChange(getPolicyPreset(minimumMode), ctx.policyWithOverrides) ===
      'stronger';
    return {
      ...hydrateFromRequested(ctx),
      ...(stronger ? { resolutionReason: 'explicit_stronger_than_central' as const } : {}),
      centralEvidence,
    };
  }

  if (ctx.requestedSource === 'repo') {
    // A persisted local policy selection is not an implicit default: it must
    // itself satisfy every central protection requirement after overrides.
    assertMeetsCentralMinimum(
      ctx.policyWithOverrides,
      minimumMode,
      'POLICY_BELOW_CENTRAL_MINIMUM',
      'Configured policy mode',
    );
    return { ...hydrateFromRequested(ctx), centralEvidence };
  }

  if (centralMinimumViolations(ctx.policyWithOverrides, minimumMode).length === 0) {
    return { ...hydrateFromRequested(ctx), centralEvidence };
  }

  return resolveCentralUplift(opts, ctx, centralEvidence);
}

function resolveCentralUplift(
  opts: HydratePolicyOptions,
  ctx: RequestedPolicyContext,
  centralEvidence: CentralPolicyEvidence,
): HydratePolicyResolution {
  const centralResolution = resolvePolicyWithContext(centralEvidence.minimumMode, opts.ciContext);
  const centralPolicyWithOverrides = applyConfigOverrides(centralResolution.policy, opts);
  getAdapterLogger().warn('policy', 'Policy uplifted to central minimum', {
    requestedMode: ctx.requestedMode,
    requestedSource: ctx.requestedSource,
    centralMinimum: centralEvidence.minimumMode,
    resolutionReason: 'default_weaker_than_central',
  });
  assertMeetsCentralMinimum(
    centralPolicyWithOverrides,
    centralEvidence.minimumMode,
    'POLICY_BELOW_CENTRAL_MINIMUM',
    'Central uplift with configured overrides',
  );
  return {
    requestedMode: ctx.requestedMode,
    requestedSource: ctx.requestedSource,
    effectiveMode: centralResolution.effectiveMode,
    effectiveSource: 'central',
    effectiveGateBehavior: centralResolution.effectiveGateBehavior,
    ...(centralResolution.degradedReason !== undefined
      ? { degradedReason: centralResolution.degradedReason }
      : {}),
    policy: centralPolicyWithOverrides,
    resolutionReason: 'default_weaker_than_central',
    centralEvidence,
  };
}

function compactReviewBudgetConfig(
  budget: NonNullable<FlowGuardConfig['policy']['reviewBudget']>,
): Partial<ReviewBudget> {
  return {
    ...(budget.plan !== undefined ? { plan: budget.plan } : {}),
    ...(budget.architecture !== undefined ? { architecture: budget.architecture } : {}),
    ...(budget.implementation !== undefined ? { implementation: budget.implementation } : {}),
  };
}

function compactDiscoveryHealthConfig(
  health: NonNullable<FlowGuardConfig['policy']['discoveryHealth']>,
): Partial<DiscoveryHealthPolicy> {
  return {
    ...(health.enforcement !== undefined ? { enforcement: health.enforcement } : {}),
    ...(health.onDegraded !== undefined ? { onDegraded: health.onDegraded } : {}),
    ...(health.onDrift !== undefined ? { onDrift: health.onDrift } : {}),
  };
}

function compactValidationEvidenceConfig(
  policy: NonNullable<FlowGuardConfig['policy']['validationEvidence']>,
): Partial<ValidationEvidencePolicy> {
  return {
    ...(policy.enforcement !== undefined ? { enforcement: policy.enforcement } : {}),
    ...(policy.allowNoCommands !== undefined ? { allowNoCommands: policy.allowNoCommands } : {}),
  };
}

/**
 * Build canonical hydrate-policy options from a validated FlowGuard config.
 * Shared by hydrate tooling and read-only doctor policy projection.
 */
function configLimitsOptions(config: FlowGuardConfig): Partial<HydratePolicyOptions> {
  return {
    ...(config.policy.reviewBudget !== undefined
      ? { configReviewBudget: compactReviewBudgetConfig(config.policy.reviewBudget) }
      : {}),
    ...(config.policy.maxIncoherentReviewerCaptureRetries !== undefined
      ? {
          configMaxIncoherentReviewerCaptureRetries:
            config.policy.maxIncoherentReviewerCaptureRetries,
        }
      : {}),
    ...(config.policy.maxReviewerAttempts !== undefined
      ? { configMaxReviewerOutputRepairAttempts: config.policy.maxReviewerAttempts }
      : {}),
  };
}

function configGovernanceOptions(config: FlowGuardConfig): Partial<HydratePolicyOptions> {
  return {
    ...(config.policy.riskTriggerPaths !== undefined
      ? { configRiskTriggerPaths: config.policy.riskTriggerPaths }
      : {}),
    ...(config.policy.minimumActorAssuranceForApproval !== undefined
      ? {
          configMinimumActorAssuranceForApproval: config.policy.minimumActorAssuranceForApproval,
        }
      : {}),
    ...(config.policy.identityProvider !== undefined
      ? { configIdentityProvider: config.policy.identityProvider }
      : {}),
    ...(config.policy.identityProviderMode !== undefined
      ? { configIdentityProviderMode: config.policy.identityProviderMode }
      : {}),
    ...(config.policy.enforceRiskClassification !== undefined
      ? { configEnforceRiskClassification: config.policy.enforceRiskClassification }
      : {}),
    ...(config.policy.allowReducedCeremony !== undefined
      ? { configAllowReducedCeremony: config.policy.allowReducedCeremony }
      : {}),
    ...(config.policy.discoveryHealth !== undefined
      ? { configDiscoveryHealth: compactDiscoveryHealthConfig(config.policy.discoveryHealth) }
      : {}),
    ...(config.policy.validationEvidence !== undefined
      ? {
          configValidationEvidence: compactValidationEvidenceConfig(
            config.policy.validationEvidence,
          ),
        }
      : {}),
  };
}

/**
 * Build canonical hydrate-policy options from a validated FlowGuard config.
 * Shared by hydrate tooling and read-only doctor policy projection.
 */
export function buildHydratePolicyOptionsFromConfig(
  config: FlowGuardConfig,
  options: {
    readonly defaultMode: PolicyMode;
    readonly repoMode?: PolicyMode;
    readonly explicitMode?: PolicyMode;
    readonly ciContext: boolean;
    readonly centralPolicyPath?: string;
    readonly digestFn: (text: string) => string;
  },
): HydratePolicyOptions {
  return {
    ...(options.explicitMode !== undefined ? { explicitMode: options.explicitMode } : {}),
    ...(options.repoMode !== undefined ? { repoMode: options.repoMode } : {}),
    defaultMode: options.defaultMode,
    ciContext: options.ciContext,
    ...(options.centralPolicyPath !== undefined
      ? { centralPolicyPath: options.centralPolicyPath }
      : {}),
    digestFn: options.digestFn,
    ...configLimitsOptions(config),
    ...configGovernanceOptions(config),
  };
}

export async function resolvePolicyForHydrate(
  opts: HydratePolicyOptions,
): Promise<HydratePolicyResolution> {
  const ctx = resolveRequestedPolicy(opts);
  if (opts.centralPolicyPath === undefined) return hydrateFromRequested(ctx);
  return resolveCentralPolicyForHydrate(
    { ...opts, centralPolicyPath: opts.centralPolicyPath },
    ctx,
  );
}

/**
 * Resolve policy with runtime context awareness.
 *
 * THIS IS THE RUNTIME AUTHORITY. Use this for session creation and any
 * user-facing resolution where the effective mode matters.
 */
export function resolvePolicyWithContext(
  mode: string,
  ciContext = detectCiContext(),
): PolicyResolution {
  const requestedMode = normalizePolicyMode(mode);
  if (requestedMode === 'team-ci' && !ciContext) {
    getAdapterLogger().warn('policy', 'team-ci mode degraded to team — no CI context detected');
    return {
      requestedMode,
      effectiveMode: 'team',
      effectiveGateBehavior: 'human_gated',
      degradedReason: 'ci_context_missing',
      policy: TEAM_POLICY,
    };
  }

  const policy = getPolicyPreset(requestedMode);
  return {
    requestedMode,
    effectiveMode: policy.mode,
    effectiveGateBehavior: policy.requireHumanGates ? 'human_gated' : 'auto_approve',
    policy,
  };
}

/**
 * P32: Resolve Runtime Policy Mode -- unified fallback for runtime surfaces.
 *
 * Priority: state snapshot > config > team (fail-closed default).
 *
 * The default is `team` (meaningful review gates) rather than `solo`
 * (weakest enforcement) to satisfy fail-closed principles.
 */
export function resolveRuntimePolicyMode(opts: {
  state?: { policySnapshot?: { mode?: PolicyMode } };
  configDefaultMode?: PolicyMode;
}): PolicyMode {
  if (opts.state?.policySnapshot?.mode) {
    return opts.state.policySnapshot.mode;
  }
  return opts.configDefaultMode ?? 'team';
}
