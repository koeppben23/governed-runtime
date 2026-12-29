/**
 * @module cli/install-recovery
 * @description Structured error helpers and recovery hints for the FlowGuard CLI installer.
 *
 * Extracted from install-helpers.ts to keep the module under the file-size budget.
 *
 * @version v1
 */

import {
  CLI_INVOCATION_PREFIX,
  FLOWGUARD_TARBALL_PLACEHOLDER,
  type CliError,
  type CliErrorCode,
  type InstallErrorCode,
  type InstallPlatform,
  type InstallScope,
} from './install-types.js';
import { CliInstallError } from './errors.js';

export class InstallError extends Error {
  readonly code: InstallErrorCode;

  constructor(code: InstallErrorCode, message: string) {
    super(message);
    this.name = 'InstallError';
    this.code = code;
  }
}

export interface RecoveryTarget {
  readonly host?: InstallPlatform;
  readonly scope?: InstallScope;
}

type RecoveryFormatter = (detail: CliError, context?: RecoveryTarget) => string;

const HOST_PLACEHOLDER = '<opencode|claude-code|codex>';
const SCOPE_PLACEHOLDER = '<repo|global>';

function recoveryHost(detail: CliError | undefined, context?: RecoveryTarget): string {
  return detail?.recoveryContext?.host ?? context?.host ?? HOST_PLACEHOLDER;
}

function recoveryScope(detail: CliError | undefined, context?: RecoveryTarget): string {
  return detail?.recoveryContext?.scope ?? context?.scope ?? SCOPE_PLACEHOLDER;
}

function installRecoveryCommand(host: string, scope: string, force: boolean): string {
  const forceFlag = force ? ' --force' : '';
  return `${CLI_INVOCATION_PREFIX} install --host ${host} --install-scope ${scope} --core-tarball ${FLOWGUARD_TARBALL_PLACEHOLDER}${forceFlag}`;
}

function fallbackRecoveryLines(detail: CliError | undefined, context?: RecoveryTarget): string[] {
  const host = recoveryHost(detail, context);
  const scope = recoveryScope(detail, context);
  return [
    `    ${CLI_INVOCATION_PREFIX} doctor --host ${host} --install-scope ${scope} → diagnose remaining issues`,
    `    ${installRecoveryCommand(host, scope, true)} → performs a real install/repair; repairs incomplete install`,
    `    ${CLI_INVOCATION_PREFIX} uninstall --host ${host} --install-scope ${scope} → remove FlowGuard completely`,
  ];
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
    const host = recoveryHost(detail, context);
    const scope = recoveryScope(detail, context);
    return (
      `Run ${installRecoveryCommand(host, scope, false)} [--force] without --dry-run ` +
      'to perform a real recovery install, then preview again'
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
  HOST_VERIFICATION_UNAVAILABLE: `Check the OpenCode host log and run ${CLI_INVOCATION_PREFIX} doctor --host opencode --install-scope <repo|global>; no restart was attempted.`,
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
