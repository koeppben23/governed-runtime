/**
 * @module cli/install-policy
 * @description Policy-mode preservation, central-minimum enforcement, and
 * downgrade authorization planning for the installer.
 *
 * Uses the canonical policy presets and protection comparator from
 * `config/policy.js`; this module introduces no policy semantics of its own.
 *
 * @version v1
 */

import {
  classifyPolicyProtectionChange,
  getPolicyPreset,
  loadCentralPolicyEvidence,
  modeStrength,
} from '../config/policy.js';
import type { PolicyProtectionClassification } from '../config/policy.js';
import type { FlowGuardConfig } from '../config/flowguard-config.js';
import { hashText } from '../shared/hashing.js';
import type { CliArgs, PolicyMode } from './install-types.js';
import { InstallError } from './install-helpers.js';

export interface PolicyModeUpdatePlan {
  readonly changed: boolean;
  readonly previousMode: PolicyMode;
  readonly nextMode: PolicyMode;
  readonly classification?: PolicyProtectionClassification;
  readonly potentialDowngrade: boolean;
  readonly downgradeAuthorized: boolean;
  readonly preserveExisting: boolean;
}

async function assertCentralMinimum(nextMode: PolicyMode): Promise<void> {
  const centralPolicyPath = process.env['FLOWGUARD_POLICY_PATH'];
  if (centralPolicyPath === undefined) return;
  try {
    const centralEvidence = await loadCentralPolicyEvidence(centralPolicyPath, hashText);
    if (modeStrength(nextMode) < modeStrength(centralEvidence.minimumMode)) {
      throw new InstallError(
        'POLICY_BELOW_CENTRAL_MINIMUM',
        `Policy mode '${nextMode}' is weaker than the central minimum '${centralEvidence.minimumMode}'. ` +
          'The installer will not lower the policy below the centrally enforced minimum.',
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

function unchangedPlan(previousMode: PolicyMode): PolicyModeUpdatePlan {
  return {
    changed: false,
    previousMode,
    nextMode: previousMode,
    potentialDowngrade: false,
    downgradeAuthorized: false,
    preserveExisting: true,
  };
}

function authorizePolicyChange(
  args: CliArgs,
  previousMode: PolicyMode,
  nextMode: PolicyMode,
  classification: PolicyProtectionClassification,
): PolicyModeUpdatePlan {
  const potentialDowngrade = classification === 'weaker' || classification === 'incomparable';
  if (potentialDowngrade && args.allowPolicyDowngrade !== true) {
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
  return {
    changed: true,
    previousMode,
    nextMode,
    classification,
    potentialDowngrade,
    downgradeAuthorized: potentialDowngrade && args.allowPolicyDowngrade === true,
    preserveExisting: false,
  };
}

/**
 * Plan a policy-mode change against an already validated existing config.
 *
 * Reinstall without an explicit `--policy-mode` preserves the existing mode.
 * Explicit changes are checked against the central minimum first, then
 * classified by effective protection (not mode name). Weak or incomparable
 * changes require both `--policy-mode` and `--allow-policy-downgrade`.
 */
export async function planPolicyModeUpdate(
  args: CliArgs,
  existing: FlowGuardConfig,
): Promise<PolicyModeUpdatePlan> {
  const previousMode: PolicyMode = existing.policy.defaultMode ?? 'team';
  if (args.policyModeExplicit !== true) return unchangedPlan(previousMode);
  const nextMode = args.policyMode;
  await assertCentralMinimum(nextMode);
  if (nextMode === previousMode) return unchangedPlan(previousMode);
  const classification = classifyPolicyProtectionChange(
    getPolicyPreset(previousMode),
    getPolicyPreset(nextMode),
  );
  return authorizePolicyChange(args, previousMode, nextMode, classification);
}
