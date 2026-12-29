/**
 * @module cli/install-recovery
 * @description Structured error helpers and recovery hints for the FlowGuard installer.
 *
 * Extracted from install-helpers.ts to keep the module under the file-size budget.
 *
 * @version v2
 */

import {
  buildDoctorCommand,
  buildInstallCommand,
  buildUninstallCommand,
  runningInstallerSourceNote,
  usesRunningInstallerPlaceholder,
  type RecoveryCommandContext,
} from './install-recovery-command.js';
import type { CliError, CliErrorCode, InstallErrorCode } from './install-types.js';
import { CliInstallError } from './errors.js';

export class InstallError extends Error {
  readonly code: InstallErrorCode;

  constructor(code: InstallErrorCode, message: string) {
    super(message);
    this.name = 'InstallError';
    this.code = code;
  }
}

export type RecoveryTarget = RecoveryCommandContext;

type RecoveryFormatter = (detail: CliError, context?: RecoveryTarget) => string;

function resolveContext(detail: CliError | undefined, context?: RecoveryTarget): RecoveryTarget {
  const recovery = detail?.recoveryContext;
  return {
    ...context,
    ...(recovery?.host !== undefined ? { host: recovery.host } : {}),
    ...(recovery?.scope !== undefined ? { scope: recovery.scope } : {}),
  };
}

function fallbackRecoveryLines(detail: CliError | undefined, context?: RecoveryTarget): string[] {
  const resolved = resolveContext(detail, context);
  const doctor = buildDoctorCommand(resolved);
  const install = buildInstallCommand(resolved);
  const uninstall = buildUninstallCommand(resolved);
  if (doctor === null || install === null || uninstall === null) {
    return [
      '    Re-run the original FlowGuard command with the same --host and --install-scope; no complete recovery context was recorded.',
    ];
  }
  const lines = [
    `    ${doctor} → diagnose remaining issues`,
    `    ${install} → real install with the original context; add --force explicitly only if you intend to replace an existing installation`,
    `    ${uninstall} → remove FlowGuard completely`,
  ];
  if (usesRunningInstallerPlaceholder(resolved)) lines.push(`    ${runningInstallerSourceNote()}`);
  return lines;
}

export function formatFallbackRecoveryLines(context?: RecoveryTarget): string[] {
  return fallbackRecoveryLines(undefined, context);
}

const RECOVERY_MAP: Partial<Record<CliErrorCode, string | RecoveryFormatter>> = {
  MISSING_CORE_TARBALL: 'Add --core-tarball <path> to your install command',
  INSTALL_SCOPE_REQUIRED:
    'Specify the target explicitly: --install-scope repo (project-local) or --install-scope global',
  POLICY_DOWNGRADE_REQUIRES_AUTHORIZATION:
    'If the downgrade is intentional, rerun with the same --policy-mode plus --allow-policy-downgrade',
  POLICY_BELOW_CENTRAL_MINIMUM:
    'Choose a policy mode at or above the centrally required minimum, or adjust the central policy authority',
  POLICY_CONFIGURATION_INVALID:
    'Fix or unset FLOWGUARD_POLICY_PATH and verify the central policy file before retrying',
  TARBALL_NOT_FOUND: 'Verify the tarball path exists and is readable',
  TARBALL_NAME_INVALID: 'Rename to flowguard-core-{version}.tgz or download the correct release',
  TARBALL_VERSION_MISMATCH:
    'Download the tarball matching installer version from the releases page',
  TARBALL_CHECKSUMS_UNREADABLE: 'Ensure checksums.sha256 is readable next to the tarball',
  TARBALL_SHA256_MISMATCH: 'Re-download tarball and checksums file; verify with sha256sum -c',
  TARBALL_INTEGRITY_FAILED:
    'Inspect the integrity error above, re-download the release artifacts, and retry verification.',
  ALREADY_INSTALLED: 'Add --force to overwrite, or run uninstall first',
  TRANSACTION_RECOVERY_REQUIRED: (detail, context) => {
    const resolved = resolveContext(detail, context);
    const preview = resolved.dryRun === true;
    const command = buildInstallCommand({ ...resolved, dryRun: false }, { omitDryRun: true });
    if (command === null) {
      return 'A pending dependency transaction requires a real recovery install; no complete invocation context was recorded.';
    }
    const sourceNote = usesRunningInstallerPlaceholder(resolved)
      ? ` ${runningInstallerSourceNote()}`
      : '';
    if (preview) {
      return (
        'A pending dependency transaction requires recovery; --dry-run made no changes and cannot recover it. ' +
        'No mutation occurred. If you explicitly intend to recover the pending transaction, run this separate mutating command without --dry-run: ' +
        `${command} (add --force explicitly only if you intend to replace an existing installation), then preview again.${sourceNote}`
      );
    }
    return (
      `Run this recovery command with the original host, scope, and flags: ${command} ` +
      `(add --force explicitly only if you intend to replace an existing installation).${sourceNote}`
    );
  },
  MANAGED_ARTIFACT_CONFLICT: 'Move or rename the customer-owned conflicting file, then retry.',
  PARTIAL_INSTALL_CONFLICT:
    'Re-run with --force to repair the incomplete FlowGuard install, or run uninstall first.',
  ROLLBACK_DIRECTORY_NOT_EMPTY:
    'Rollback preserved a directory that still contains foreign or concurrently created content. Inspect the reported path and remove leftover FlowGuard artifacts manually.',
  NON_OPENCODE_ARTIFACT_EXISTS:
    'A plugin artifact appeared after the install preflight. Remove or rename the reported path, then retry (or run uninstall first).',
  NON_OPENCODE_CONFIG_EXISTS:
    'Re-run with --force to update the existing FlowGuard config, or run uninstall first.',
  NON_OPENCODE_CONFIG_INVALID:
    'Inspect the reported config path, fix or remove the file, then retry; a backup may be required before re-running with --force.',
  OPENCODE_FRESH_INSTALL_REQUIRED:
    'Archive old FlowGuard installation and evidence byte-for-byte. Confirm ownership before removing obsolete registrations, then perform a fresh V2 installation; --force does not migrate old formats.',
  OPENCODE_CONFIG_INVALID:
    'Preserve and repair the reported OpenCode configuration before installing; the installer does not rewrite it.',
  OWNERSHIP_MANIFEST_INVALID:
    'Archive the old installation/configuration and evidence byte-for-byte, verify the archive, then perform a fresh install. --force does not migrate ownership formats.',
  OWNERSHIP_MANIFEST_SCOPE_MISMATCH:
    'Use the matching host/scope or resolve the provenance conflict without deleting evidence; the installer does not overwrite another scope.',
  DEPENDENCY_INSTALL_FAILED: 'Run npm install or bun install manually in the target directory',
  INSTALL_LOCK_CONFLICT: (detail) => {
    if (!detail.recoveryContext?.path)
      return 'Remove the stale FlowGuard installation lock and retry';
    return `Remove stale lock file: rm -f ${detail.recoveryContext.path}`;
  },
  HOST_SERVICE_RECORD_INVALID:
    'Inspect the OpenCode service record; the installer will not kill an unverified PID.',
  HOST_SERVICE_UNSAFE_URL:
    'Inspect the OpenCode service record; only loopback URLs are accepted for credentials.',
  HOST_SERVICE_STALE:
    'Start OpenCode or remove the stale service record; no process was signalled.',
  HOST_RESTART_REQUIRED:
    'Automatic restart is disabled or the installer cannot prove it is outside the service; rerun without --no-restart-host or restart the exact service shown above. Installed artifacts remain committed.',
  HOST_RESTART_FAILED:
    'Check the OpenCode host log, then retry the exact restart command shown above. Installed artifacts remain committed.',
  HOST_PLUGIN_MISMATCH:
    'Preserve the reported installation, remove or archive the foreign FlowGuard plugin, then reinstall the intended scope. No process was signalled.',
  HOST_COMMAND_MISSING:
    'Verify the plugin status and /start after restart; inspect the OpenCode host log.',
  HOST_VERIFICATION_UNAVAILABLE: (detail, context) => {
    const resolved = resolveContext(detail, context);
    const doctor = buildDoctorCommand(resolved);
    if (doctor === null) {
      return 'Check the OpenCode host log and re-run doctor with the original host and scope; no restart was attempted.';
    }
    const sourceNote = usesRunningInstallerPlaceholder(resolved)
      ? ` ${runningInstallerSourceNote()}`
      : '';
    return `Check the OpenCode host log and run ${doctor}; no restart was attempted.${sourceNote}`;
  },
};

export function formatRecoveryLines(errorDetails: CliError[], context?: RecoveryTarget): string[] {
  const lines: string[] = [];
  const seen = new Set<string>();
  let uncodedDetail: CliError | undefined;

  for (const detail of errorDetails) {
    if (!detail.code) {
      uncodedDetail ??= detail;
      continue;
    }
    if (seen.has(detail.code)) continue;
    seen.add(detail.code);

    const recovery = RECOVERY_MAP[detail.code];
    if (recovery) {
      if (typeof recovery === 'function') lines.push(`    ${recovery(detail, context)}`);
      else lines.push(`    ${recovery}`);
    } else {
      uncodedDetail ??= detail;
    }
  }

  if (uncodedDetail) lines.push(...fallbackRecoveryLines(uncodedDetail, context));

  return lines;
}

export function pushError(
  errors: string[],
  errorDetails: CliError[],
  error: unknown,
  recovery?: CliError['recoveryContext'],
): void {
  if (error instanceof InstallError || error instanceof CliInstallError) {
    const msg = error.message;
    errors.push(msg);
    errorDetails.push({
      code: error.code,
      message: msg,
      ...(recovery !== undefined ? { recoveryContext: recovery } : {}),
    });
  } else {
    const msg = error instanceof Error ? error.message : String(error);
    errors.push(msg);
    errorDetails.push({
      message: msg,
      ...(recovery !== undefined ? { recoveryContext: recovery } : {}),
    });
  }
}

export function toCliError(error: unknown): CliError {
  if (error instanceof InstallError || error instanceof CliInstallError) {
    return { code: error.code, message: error.message };
  }
  return { message: error instanceof Error ? error.message : String(error) };
}
