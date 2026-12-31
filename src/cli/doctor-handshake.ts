/**
 * @module cli/doctor-handshake
 * @description Session handshake check for the doctor command.
 *
 * Extracted from doctor-command.ts to keep the module under the 700 LOC
 * threshold. Reads the canonical persisted session pointer, verifies the bound
 * session through resolveSessionAuthority, and reports whether the last session
 * has a pending review obligation without a plugin handshake — a sign that
 * enforcement hooks are not active.
 *
 * @version v2
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { configRoot, readSessionPointer, readWorkspaceInfo } from '../adapters/workspace/init.js';
import { POINTER_FILE } from '../adapters/workspace/types.js';
import type { DoctorCheck, InstallScope } from './install-types.js';

function checkObligations(
  state: {
    reviewAssurance?:
      { obligations?: Array<{ status?: string; pluginHandshakeAt?: unknown }> } | undefined;
  },
  pointerPath: string,
  checks: DoctorCheck[],
): void {
  const pendingObligation = state.reviewAssurance?.obligations?.find(
    (obligation) => obligation.status === 'pending',
  );
  if (!pendingObligation) return;

  if (pendingObligation.pluginHandshakeAt == null) {
    checks.push({
      file: pointerPath,
      status: 'error',
      category: 'operational',
      detail:
        'Pending review obligation without plugin handshake — plugin enforcement hooks are not active. Use /reload in OpenCode V2 and verify the native FlowGuard plugin loads; installation does not activate governance.',
    });
  } else {
    checks.push({
      file: pointerPath,
      status: 'ok',
      category: 'operational',
      detail: 'Last session plugin handshake present',
    });
  }
}

export async function checkLastSessionHandshake(scope: InstallScope): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];
  if (scope !== 'global') return checks;

  const pointerPath = join(configRoot(), POINTER_FILE);
  if (!existsSync(pointerPath)) return checks;

  const pointer = await readSessionPointer();
  if (pointer === null) {
    checks.push({
      file: pointerPath,
      status: 'warn',
      category: 'operational',
      detail:
        'SESSION_POINTER.json is unreadable or missing canonical pointer fields — cannot verify handshake',
    });
    return checks;
  }

  try {
    const workspace = await readWorkspaceInfo(pointer.activeRepoFingerprint);
    if (workspace === null) {
      checks.push({
        file: pointerPath,
        status: 'warn',
        category: 'operational',
        detail: `SESSION_POINTER.json references unknown workspace ${pointer.activeRepoFingerprint} — cannot verify handshake`,
      });
      return checks;
    }
    const { resolveSessionAuthority } = await import('../adapters/session-authority.js');
    const resolution = await resolveSessionAuthority({
      root: workspace.worktreePath,
      sessionId: pointer.activeSessionId,
    });
    if (resolution.status === 'absent') {
      checks.push({
        file: pointerPath,
        status: 'warn',
        category: 'operational',
        detail: 'Session state file not found — cannot verify handshake',
      });
      return checks;
    }
    if (resolution.status === 'unavailable') {
      checks.push({
        file: pointerPath,
        status: 'warn',
        category: 'operational',
        detail: `Cannot verify handshake [${resolution.code}]: ${resolution.reason}`,
      });
      return checks;
    }
    checkObligations(resolution.state, pointerPath, checks);
  } catch (err) {
    checks.push({
      file: pointerPath,
      status: 'warn',
      category: 'operational',
      detail:
        'Cannot check session handshake: ' + (err instanceof Error ? err.message : String(err)),
    });
  }
  return checks;
}
