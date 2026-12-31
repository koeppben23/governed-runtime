/**
 * @module cli/install-policy
 * @description Policy-mode preservation, central-minimum enforcement, and
 * downgrade authorization planning for the installer.
 *
 * Uses the canonical policy resolution and protection comparator from
 * `config/policy.js`; this module introduces no policy semantics of its own.
 * Planning applies equally to fresh installs, reinstalls, and scope changes
 * and resolves configured overrides before comparing effective protection.
 *
 * @version v2
 */

import {
  buildHydratePolicyOptionsFromConfig,
  centralMinimumViolations,
  classifyPolicyProtectionChange,
  loadCentralPolicyEvidence,
  resolvePolicyForHydrate,
} from '../config/policy.js';
import type { FlowGuardPolicy, PolicyProtectionClassification } from '../config/policy.js';
import {
  DEFAULT_CONFIG,
  FlowGuardConfigSchema,
  type FlowGuardConfig,
} from '../config/flowguard-config.js';
import { hashText } from '../shared/hashing.js';
import type { CliArgs, PolicyMode } from './install-types.js';
import { InstallError } from './install-helpers.js';

export type InstallConfigAction = 'write' | 'merge' | 'preserve';

export interface InstallPolicyPlan {
  readonly configAction: InstallConfigAction;
  /** True when the target default mode changes from the previous effective mode. */
  readonly changed: boolean;
  readonly previousMode: PolicyMode;
  readonly nextMode: PolicyMode;
  readonly classification: PolicyProtectionClassification;
  readonly potentialDowngrade: boolean;
  readonly downgradeAuthorized: boolean;
  readonly nextConfig: FlowGuardConfig;
}

export interface PlanInstallPolicyInput {
  /** Config already present at the target config path; null for a fresh install. */
  readonly existingTargetConfig: FlowGuardConfig | null;
  /**
   * Config currently effective for the target scope (may be a global fallback).
   * Null when no persisted config exists anywhere for this scope.
   */
  readonly previousEffectiveConfig: FlowGuardConfig | null;
}

async function assertCentralMinimum(policy: FlowGuardPolicy): Promise<void> {
  const centralPolicyPath = process.env['FLOWGUARD_POLICY_PATH'];
  if (centralPolicyPath === undefined) return;
  try {
    const centralEvidence = await loadCentralPolicyEvidence(centralPolicyPath, hashText);
    const violations = centralMinimumViolations(policy, centralEvidence.minimumMode);
    if (violations.length > 0) {
      throw new InstallError(
        'POLICY_BELOW_CENTRAL_MINIMUM',
        `Configured policy mode '${policy.mode}' is weaker than the central minimum '${centralEvidence.minimumMode}' ` +
          `(${violations.join(', ')}). The installer will not lower effective protection below the centrally enforced minimum.`,
      );
    }
  } catch (error) {
    if (error instanceof InstallError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new InstallError(
      'POLICY_CONFIGURATION_INVALID',
      `Cannot verify the configured central policy minimum before changing the policy mode: ${message}`,
    );
  }
}

function configuredMode(config: FlowGuardConfig): PolicyMode {
  return config.policy.defaultMode ?? 'team';
}

async function resolveConfiguredPolicy(config: FlowGuardConfig): Promise<FlowGuardPolicy> {
  // Compare declared protection (including team-ci) rather than the current
  // process CI degradation; installing a mode must consider its strongest
  // configured contract, and team-ci/team differences remain incomparable.
  const resolved = await resolvePolicyForHydrate(
    buildHydratePolicyOptionsFromConfig(config, {
      defaultMode: 'team',
      ...(config.policy.defaultMode !== undefined ? { repoMode: config.policy.defaultMode } : {}),
      ciContext: true,
      digestFn: hashText,
    }),
  );
  return resolved.policy;
}

function buildFreshConfig(
  previousEffectiveConfig: FlowGuardConfig,
  nextMode: PolicyMode,
): FlowGuardConfig {
  // Preserve existing policy overrides when a repository install replaces a
  // global fallback, so creating the local config cannot silently weaken it.
  return FlowGuardConfigSchema.parse({
    ...DEFAULT_CONFIG,
    policy: { ...previousEffectiveConfig.policy, defaultMode: nextMode },
  });
}

function buildMergedConfig(existing: FlowGuardConfig, nextMode: PolicyMode): FlowGuardConfig {
  return FlowGuardConfigSchema.parse({
    ...existing,
    policy: { ...existing.policy, defaultMode: nextMode },
  });
}

function normalizedConfigForComparison(
  existingTargetConfig: FlowGuardConfig,
  nextConfig: FlowGuardConfig,
  configAction: InstallConfigAction,
): FlowGuardConfig {
  return configAction === 'preserve' ? existingTargetConfig : nextConfig;
}

/**
 * Plan the target policy for fresh installs, reinstalls, and scope changes.
 *
 * Without an explicit `--policy-mode`, the existing effective mode (including a
 * global fallback for repo scope) is preserved. Fresh installs writing a new
 * config and explicit mode selections are checked against the central minimum.
 * Protection changes are classified from canonical resolved policy objects,
 * including configured overrides; weaker or incomparable changes require both
 * `--policy-mode` and `--allow-policy-downgrade`.
 */
function desiredMode(
  args: CliArgs,
  existing: FlowGuardConfig | null,
  previousConfig: FlowGuardConfig | null,
): PolicyMode {
  if (args.policyModeExplicit === true) return args.policyMode;
  if (existing !== null) return configuredMode(existing);
  if (previousConfig !== null) return configuredMode(previousConfig);
  return 'team';
}

function buildConfigPlan(
  existing: FlowGuardConfig | null,
  previousConfig: FlowGuardConfig | null,
  nextMode: PolicyMode,
  modeChanged: boolean,
): { configAction: InstallConfigAction; nextConfig: FlowGuardConfig } {
  if (existing === null) {
    return {
      configAction: 'write',
      nextConfig: buildFreshConfig(previousConfig ?? DEFAULT_CONFIG, nextMode),
    };
  }
  if (!modeChanged) return { configAction: 'preserve', nextConfig: existing };
  return { configAction: 'merge', nextConfig: buildMergedConfig(existing, nextMode) };
}

function assertDowngradeAuthorized(
  args: CliArgs,
  previousMode: PolicyMode,
  nextMode: PolicyMode,
  classification: PolicyProtectionClassification,
): void {
  const potentialDowngrade = classification === 'weaker' || classification === 'incomparable';
  if (!potentialDowngrade || args.allowPolicyDowngrade === true) return;
  const detail =
    classification === 'incomparable'
      ? 'incomparable protection; treated conservatively as a potential downgrade'
      : 'weaker protection';
  throw new InstallError(
    'POLICY_DOWNGRADE_REQUIRES_AUTHORIZATION',
    `Refusing to change the FlowGuard policy mode from '${previousMode}' to '${nextMode}' (${detail}). ` +
      `Re-run with --policy-mode ${nextMode} --allow-policy-downgrade to authorize this change explicitly.`,
  );
}

export async function planInstallPolicy(
  args: CliArgs,
  input: PlanInstallPolicyInput,
): Promise<InstallPolicyPlan> {
  const existing = input.existingTargetConfig;
  const previousConfig = input.previousEffectiveConfig;
  const nextMode = desiredMode(args, existing, previousConfig);
  const previousMode = previousConfig !== null ? configuredMode(previousConfig) : nextMode;
  const modeChanged = previousMode !== nextMode;
  const { configAction, nextConfig } = buildConfigPlan(
    existing,
    previousConfig,
    nextMode,
    modeChanged,
  );
  const futureConfig = normalizedConfigForComparison(
    existing ?? nextConfig,
    nextConfig,
    configAction,
  );
  const nextPolicy = await resolveConfiguredPolicy(futureConfig);
  await assertCentralMinimum(nextPolicy);
  const previousPolicy =
    previousConfig !== null ? await resolveConfiguredPolicy(previousConfig) : nextPolicy;
  const classification = classifyPolicyProtectionChange(previousPolicy, nextPolicy);
  const potentialDowngrade = classification === 'weaker' || classification === 'incomparable';
  assertDowngradeAuthorized(args, previousMode, nextMode, classification);

  return {
    configAction,
    changed: modeChanged,
    previousMode,
    nextMode,
    classification,
    potentialDowngrade,
    downgradeAuthorized: potentialDowngrade && args.allowPolicyDowngrade === true,
    nextConfig,
  };
}
