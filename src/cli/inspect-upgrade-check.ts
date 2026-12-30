/**
 * @module cli/inspect-upgrade-check
 * @description CLI surface for `flowguard inspect --upgrade-check`.
 *
 * Read-only pre-upgrade preflight for the current workspace. The read model and
 * classification live in `adapters/workspace/upgrade-preflight.ts`; this module
 * only renders the report and applies the exit contract: `0` when the
 * workspace is upgrade-ready, `1` when at least one blocker exists, the
 * workspace is not initialized, or the inventory cannot be determined
 * reliably.
 *
 * @version v2
 */

import { repoHostConfigPaths } from './install-helpers.js';
import {
  runUpgradePreflight,
  type UpgradeCheckReport,
  type WorkspaceIdentity,
} from '../adapters/workspace/upgrade-preflight.js';

export type { UpgradeCheckReport } from '../adapters/workspace/upgrade-preflight.js';

/**
 * Emit the structured fail-closed report for a workspace that cannot be
 * resolved at all. `--json` must stay machine-readable on this path too.
 */
const RECOVERY_UNRESOLVED = [
  'Run the preflight from inside the repository git worktree.',
  'No governance session is required to clear this diagnostic.',
] as const;

const RECOVERY_NOT_INITIALIZED = [
  'Install FlowGuard for this worktree with the matching --host and --install-scope repo, then re-run this preflight.',
  'A freshly configured workspace without sessions is upgrade-ready; do not activate a governance session solely to clear this diagnostic.',
] as const;

const RECOVERY_IDENTITY_CHANGED = [
  'Resolve or repair the prior workspace sessions with the release that wrote them, then re-run this preflight.',
  'Preserve all session and archive evidence; do not delete prior evidence or create a new governance session solely to clear this diagnostic.',
] as const;

const RECOVERY_INVENTORY_UNREADABLE = [
  'Check filesystem permissions and re-run the preflight.',
  'Preserve all session and archive evidence; do not delete directories or activate a governance session solely to clear this diagnostic.',
] as const;

export function reportWorkspaceUnresolved(json: boolean, message: string): number {
  if (json) {
    const payload: UpgradeCheckReport = {
      scope: 'workspace',
      workspaceFingerprint: null,
      upgradeReady: false,
      summary: { sessions: 0, archives: 0, blockers: 1, warnings: 0 },
      sessions: [],
      archives: [],
      findings: [
        {
          severity: 'blocker',
          code: 'WORKSPACE_UNRESOLVED',
          message: `Cannot resolve the workspace for the upgrade preflight: ${message}`,
          recovery: RECOVERY_UNRESOLVED,
        },
      ],
    };
    console.log(JSON.stringify(payload));
  } else {
    console.log(`[blocker] WORKSPACE_UNRESOLVED: cannot resolve the workspace (${message}).`);
    for (const line of RECOVERY_UNRESOLVED) console.log(`[recovery] ${line}`);
  }
  return 1;
}

/** Emit a standalone blocker report for a result that fails before inventory. */
function emitStandaloneBlocker(
  identity: WorkspaceIdentity,
  json: boolean,
  code: string,
  message: string,
  recovery: readonly string[],
): number {
  if (json) {
    const payload: UpgradeCheckReport = {
      scope: 'workspace',
      workspaceFingerprint: identity.fingerprint,
      upgradeReady: false,
      summary: { sessions: 0, archives: 0, blockers: 1, warnings: 0 },
      sessions: [],
      archives: [],
      findings: [{ severity: 'blocker', code, message, recovery }],
    };
    console.log(JSON.stringify(payload));
  } else {
    console.log(`[blocker] ${code}: ${message}`);
    for (const line of recovery) console.log(`[recovery] ${line}`);
  }
  return 1;
}

/** Run the workspace upgrade preflight. Returns the process exit code. */
export async function runUpgradeCheck(identity: WorkspaceIdentity, json: boolean): Promise<number> {
  const result = await runUpgradePreflight(identity, {
    repoConfigPaths: repoHostConfigPaths(identity.worktreeRoot),
  });
  if (result.kind === 'workspace-not-initialized') {
    return emitStandaloneBlocker(
      identity,
      json,
      'WORKSPACE_NOT_INITIALIZED',
      `No FlowGuard installation or initialized workspace was found for this worktree (${result.detail}).`,
      RECOVERY_NOT_INITIALIZED,
    );
  }
  if (result.kind === 'workspace-identity-changed') {
    return emitStandaloneBlocker(
      identity,
      json,
      'WORKSPACE_IDENTITY_CHANGED',
      `The worktree workspace identity changed after sessions existed (${result.detail}). Resolve the previous workspace before upgrading.`,
      RECOVERY_IDENTITY_CHANGED,
    );
  }
  if (result.kind === 'inventory-unreadable') {
    return emitStandaloneBlocker(
      identity,
      json,
      'INVENTORY_UNREADABLE',
      `Workspace session/archive inventory cannot be determined (${result.detail}).`,
      RECOVERY_INVENTORY_UNREADABLE,
    );
  }

  const report = result.report;
  if (json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatUpgradeCheck(report));
  }
  return report.upgradeReady ? 0 : 1;
}

function formatUpgradeCheck(report: UpgradeCheckReport): string {
  const lines: string[] = [];
  lines.push(`Upgrade preflight for workspace ${report.workspaceFingerprint}`);
  lines.push('');
  lines.push(
    `Sessions: ${report.summary.sessions}  Archives: ${report.summary.archives}  ` +
      `Blockers: ${report.summary.blockers}  Warnings: ${report.summary.warnings}`,
  );
  for (const session of report.sessions) {
    lines.push(
      `  [${session.state}] ${session.sessionId} phase=${session.phase ?? '?'} ` +
        `audit=${session.audit}`,
    );
    for (const finding of session.findings)
      lines.push(`    [${finding.severity}] ${finding.message}`);
  }
  for (const archive of report.archives) {
    lines.push(
      `  [archive] ${archive.file} extractable=${archive.extractable} ` +
        `contract=${archive.currentContract}`,
    );
    for (const finding of archive.findings)
      lines.push(`    [${finding.severity}] ${finding.message}`);
  }
  lines.push('');
  lines.push(
    report.upgradeReady
      ? 'Upgrade-ready: no upgrade blockers found in this workspace.'
      : 'Not upgrade-ready: resolve the blockers above before upgrading.',
  );
  return lines.join('\n');
}
