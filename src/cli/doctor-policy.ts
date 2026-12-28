/**
 * @module cli/doctor-policy
 * @description Read-only policy resolution projection for `flowguard doctor`.
 *
 * Distinguishes configured policy, resolved effective policy, and the policy
 * frozen into the last bound session without mutating any authority.
 *
 * @version v1
 */

import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  buildHydratePolicyOptionsFromConfig,
  detectCiContext,
  resolvePolicyForHydrate,
} from '../config/policy.js';
import type { FlowGuardConfig } from '../config/flowguard-config.js';
import { hashText } from '../shared/hashing.js';
import type { DoctorCheck, InstallScope } from './install-types.js';

function sessionPointerPath(scope: InstallScope): string {
  return scope === 'global'
    ? join(
        process.env['OPENCODE_CONFIG_DIR'] || join(homedir(), '.config', 'opencode'),
        'SESSION_POINTER.json',
      )
    : join(resolve('.'), '.opencode', 'SESSION_POINTER.json');
}

function notVerified(detail: string): DoctorCheck {
  return { file: 'policy.session', status: 'info', check: 'policy-session', detail };
}

type SessionPointerResult =
  | { readonly ok: true; readonly sessionId: string; readonly worktree: string }
  | { readonly ok: false; readonly detail: string };

function readSessionPointer(scope: InstallScope): SessionPointerResult {
  const pointerPath = sessionPointerPath(scope);
  if (!existsSync(pointerPath)) {
    return { ok: false, detail: `NOT_VERIFIED: no bound session pointer at ${pointerPath}` };
  }
  try {
    const pointer = JSON.parse(readFileSync(pointerPath, 'utf-8')) as {
      sessionId?: unknown;
      worktree?: unknown;
    };
    if (typeof pointer.sessionId !== 'string' || typeof pointer.worktree !== 'string') {
      return { ok: false, detail: 'NOT_VERIFIED: session pointer is missing sessionId/worktree' };
    }
    if (scope === 'repo' && resolve(pointer.worktree) !== resolve('.')) {
      return {
        ok: false,
        detail: `NOT_VERIFIED: last pointer belongs to another worktree (${pointer.worktree}); no repo-bound session inspected`,
      };
    }
    return { ok: true, sessionId: pointer.sessionId, worktree: pointer.worktree };
  } catch (error) {
    return {
      ok: false,
      detail: `NOT_VERIFIED: cannot read session pointer: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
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
  const pointer = readSessionPointer(scope);
  if (!pointer.ok) return notVerified(pointer.detail);
  try {
    const { resolveSessionAuthority } = await import('../adapters/session-authority.js');
    const resolution = await resolveSessionAuthority({
      root: pointer.worktree,
      sessionId: pointer.sessionId,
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

function configuredPolicyCheck(config: FlowGuardConfig, cfgPath: string): DoctorCheck {
  return {
    file: 'policy.configured',
    status: 'info',
    check: 'policy-configured',
    detail: `defaultMode=${config.policy.defaultMode ?? 'unset (runtime fallback: team)'} source=${cfgPath}`,
  };
}

async function resolvedPolicyCheck(config: FlowGuardConfig): Promise<DoctorCheck> {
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
      detail:
        `requested=${resolved.requestedMode} effective=${resolved.effectiveMode} ` +
        `source=${resolved.effectiveSource} gate=${resolved.effectiveGateBehavior}` +
        (suffix ? ` ${suffix}` : ''),
    };
  } catch (error) {
    const code =
      error instanceof Error && 'code' in error && typeof error.code === 'string'
        ? ` [${error.code}]`
        : '';
    return {
      file: 'policy.resolved',
      status: 'error',
      check: 'policy-resolved',
      detail: `cannot resolve effective policy${code}: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

export async function buildDoctorPolicyResolutionChecks(
  config: FlowGuardConfig,
  cfgPath: string,
  scope: InstallScope,
): Promise<DoctorCheck[]> {
  return [
    configuredPolicyCheck(config, cfgPath),
    await resolvedPolicyCheck(config),
    await resolveSessionPolicyCheck(scope),
  ];
}
