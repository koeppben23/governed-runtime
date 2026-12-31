/**
 * @module cli/doctor-policy
 * @description Read-only policy resolution projection for `flowguard doctor`.
 *
 * Distinguishes configured policy, resolved effective policy, and the policy
 * frozen into the last bound session without mutating any authority.
 *
 * @version v1
 */

import { join, resolve } from 'node:path';
import { configRoot, readSessionPointer, readWorkspaceInfo } from '../adapters/workspace/init.js';
import { POINTER_FILE } from '../adapters/workspace/types.js';
import {
  buildHydratePolicyOptionsFromConfig,
  detectCiContext,
  resolvePolicyForHydrate,
} from '../config/policy.js';
import type { FlowGuardConfig } from '../config/flowguard-config.js';
import { hashText } from '../shared/hashing.js';
import type { DoctorCheck, InstallScope } from './install-types.js';

function notVerified(detail: string): DoctorCheck {
  return {
    file: 'policy.session',
    status: 'info',
    check: 'policy-session',
    detail,
    category: 'operational',
    readiness: 'operational',
  };
}

async function resolveSessionRoot(
  scope: InstallScope,
  pointer: { readonly activeRepoFingerprint: string; readonly activeSessionId: string },
): Promise<{ readonly root: string } | { readonly detail: string }> {
  if (scope === 'repo') {
    const { computeFingerprint } = await import('../adapters/workspace/fingerprint.js');
    const current = await computeFingerprint(resolve('.'));
    if (current.fingerprint !== pointer.activeRepoFingerprint) {
      return {
        detail: `NOT_VERIFIED: last pointer belongs to another workspace (${pointer.activeRepoFingerprint}); no repo-bound session inspected`,
      };
    }
    return { root: resolve('.') };
  }
  const workspace = await readWorkspaceInfo(pointer.activeRepoFingerprint);
  if (workspace === null) {
    return {
      detail: `NOT_VERIFIED: workspace metadata missing for pointer fingerprint ${pointer.activeRepoFingerprint}`,
    };
  }
  return { root: workspace.worktreePath };
}

interface SnapshotProjection {
  readonly mode?: string | undefined;
  readonly requestedMode?: string | undefined;
  readonly source?: string | undefined;
  readonly effectiveGateBehavior?: string | undefined;
  readonly degradedReason?: string | undefined;
  readonly hash?: string | undefined;
}

function formatSnapshotDetail(statePath: string, snapshot: SnapshotProjection | undefined): string {
  if (!snapshot?.mode) {
    return `NOT_VERIFIED: bound session state has no policySnapshot (${statePath})`;
  }
  const parts = [
    `session-effective mode=${snapshot.mode}`,
    `requested=${snapshot.requestedMode ?? 'unknown'}`,
    `source=${snapshot.source ?? 'unknown'}`,
    `gate=${snapshot.effectiveGateBehavior ?? 'unknown'}`,
  ];
  if (snapshot.degradedReason) parts.push(`degradedReason=${snapshot.degradedReason}`);
  if (snapshot.hash) parts.push(`snapshot=${snapshot.hash}`);
  return parts.join(' ');
}

async function resolveSessionPolicyCheck(scope: InstallScope): Promise<DoctorCheck> {
  const pointer = await readSessionPointer();
  if (pointer === null) {
    return notVerified(
      `NOT_VERIFIED: no valid bound session pointer at ${join(configRoot(), POINTER_FILE)}`,
    );
  }
  try {
    const rootResult = await resolveSessionRoot(scope, pointer);
    if ('detail' in rootResult) return notVerified(rootResult.detail);
    const { resolveSessionAuthority } = await import('../adapters/session-authority.js');
    const resolution = await resolveSessionAuthority({
      root: rootResult.root,
      sessionId: pointer.activeSessionId,
    });
    if (resolution.status === 'unavailable') {
      return notVerified(
        `NOT_VERIFIED: cannot resolve bound session policy [${resolution.code}]: ${resolution.reason}`,
      );
    }
    if (resolution.status === 'absent') {
      return notVerified(
        `NOT_VERIFIED: bound session state not found at ${join(resolution.sessDir, 'session-state.json')}`,
      );
    }
    return notVerified(
      formatSnapshotDetail(
        join(resolution.sessDir, 'session-state.json'),
        resolution.state.policySnapshot,
      ),
    );
  } catch (error) {
    return notVerified(
      `NOT_VERIFIED: cannot resolve bound session policy: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function configuredPolicyCheck(
  config: FlowGuardConfig,
  cfgPath: string,
  scope: InstallScope,
): DoctorCheck {
  return {
    file: 'policy.configured',
    status: 'info',
    check: 'policy-configured',
    readiness: 'configured',
    detail:
      `defaultMode=${config.policy.defaultMode ?? 'unset (implicit runtime default: team)'}` +
      ` configScope=${scope} file=${cfgPath}` +
      (config.policy.defaultMode === undefined
        ? ' explanation="no explicit defaultMode configured; the runtime default is resolved below"'
        : ''),
  };
}

function policyResolutionExplanation(reason: string | undefined): string {
  if (reason === 'default_weaker_than_central') {
    return 'configured default was below the central minimum, so the central minimum is effective';
  }
  if (reason === 'explicit_stronger_than_central') {
    return 'configured policy is stronger than the central minimum';
  }
  return '';
}

function resolutionDetail(base: string, suffix: string, reason: string | undefined): string {
  const explanation = policyResolutionExplanation(reason);
  return (
    base +
    (suffix ? ` ${suffix}` : '') +
    (explanation ? ` explanation=${JSON.stringify(explanation)}` : '')
  );
}

function policyErrorCodeSuffix(error: unknown): string {
  return error instanceof Error && 'code' in error && typeof error.code === 'string'
    ? ` [${error.code}]`
    : '';
}

async function resolvedPolicyCheck(
  config: FlowGuardConfig,
  cfgPath: string,
  scope: InstallScope,
): Promise<DoctorCheck> {
  try {
    const centralPolicyPath = process.env['FLOWGUARD_POLICY_PATH'];
    const resolved = await resolvePolicyForHydrate(
      buildHydratePolicyOptionsFromConfig(config, {
        defaultMode: 'team',
        ...(config.policy.defaultMode !== undefined ? { repoMode: config.policy.defaultMode } : {}),
        ciContext: detectCiContext(),
        ...(centralPolicyPath !== undefined ? { centralPolicyPath } : {}),
        digestFn: hashText,
      }),
    );
    const suffix = [
      resolved.degradedReason ? `degradedReason=${resolved.degradedReason}` : '',
      resolved.resolutionReason ? `resolutionReason=${resolved.resolutionReason}` : '',
      resolved.centralEvidence ? `centralMinimum=${resolved.centralEvidence.minimumMode}` : '',
    ]
      .filter(Boolean)
      .join(' ');
    return {
      file: 'policy.resolved',
      status: 'info',
      check: 'policy-resolved',
      readiness: 'configured',
      detail: resolutionDetail(
        `requested=${resolved.requestedMode} effective=${resolved.effectiveMode} ` +
          `resolutionSource=${resolved.effectiveSource} gate=${resolved.effectiveGateBehavior} ` +
          `configScope=${scope} file=${cfgPath}`,
        suffix,
        resolved.resolutionReason,
      ),
    };
  } catch (error) {
    const code = policyErrorCodeSuffix(error);
    return {
      file: 'policy.resolved',
      status: 'error',
      check: 'policy-resolved',
      readiness: 'configured',
      detail: `cannot resolve effective policy${code}: ${error instanceof Error ? error.message : String(error)}. Next: correct the configuration or central policy authority and rerun doctor.`,
    };
  }
}

export async function buildDoctorPolicyResolutionChecks(
  config: FlowGuardConfig,
  cfgPath: string,
  scope: InstallScope,
): Promise<DoctorCheck[]> {
  return [
    configuredPolicyCheck(config, cfgPath, scope),
    await resolvedPolicyCheck(config, cfgPath, scope),
    await resolveSessionPolicyCheck(scope),
  ];
}
