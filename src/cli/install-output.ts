/**
 * @module cli/install-output
 * @description Console formatting for CLI results, doctor checks, and usage.
 *
 * Split from install.ts following the file-size budget; output text is
 * unchanged.
 *
 * @version v1
 */

import { basename } from 'node:path';
import { formatFallbackRecoveryLines, formatRecoveryLines } from './install-recovery.js';
import type { RecoveryTarget } from './install-recovery.js';
import {
  buildDoctorCommand,
  buildInstallCommand,
  runningInstallerSourceNote,
  usesRunningInstallerPlaceholder,
} from './install-recovery-command.js';
import {
  CLI_INVOCATION_PREFIX,
  FLOWGUARD_TARBALL_PLACEHOLDER,
  PACKAGE_VERSION,
  SHIPPED_EXECUTABLE_CHECK,
  type CliResult,
  type DoctorReadinessStage,
  type DoctorStatus,
  type DoctorCheck,
  type InstallPlatform,
  type InstallScope,
} from './install-types.js';

// ─── CLI Output ───────────────────────────────────────────────────────────────

function countOps(ops: Array<{ action: string }>) {
  return {
    written: ops.filter((o) => o.action === 'written').length,
    merged: ops.filter((o) => o.action === 'merged').length,
    skipped: ops.filter((o) => o.action === 'skipped').length,
    removed: ops.filter((o) => o.action === 'removed').length,
    planned: ops.filter((o) => o.action === 'planned').length,
  };
}

function appendPreviewHeader(
  lines: string[],
  result: CliResult,
  counts: { written: number; merged: number; removed: number; planned: number },
): void {
  const previewOnly =
    counts.planned > 0 &&
    counts.written === 0 &&
    counts.merged === 0 &&
    counts.removed === 0 &&
    result.errors.length === 0;
  if (previewOnly) {
    lines.push('Installation preview (dry-run; no changes made)', `  Target: ${result.target}`, '');
  }
}

function appendCountSummary(
  lines: string[],
  counts: { written: number; merged: number; skipped: number; removed: number; planned: number },
): void {
  lines.push('');
  if (counts.written > 0) lines.push(`  Written: ${counts.written} files`);
  if (counts.merged > 0) lines.push(`  Merged:  ${counts.merged} files`);
  if (counts.skipped > 0) lines.push(`  Skipped: ${counts.skipped} files`);
  if (counts.removed > 0) lines.push(`  Removed: ${counts.removed} files`);
  if (counts.planned > 0) {
    lines.push(`  Planned: ${counts.planned} files (dry-run; no changes made)`);
  }
}

function appendWarningsAndNotices(lines: string[], result: CliResult): void {
  for (const warning of result.warnings) lines.push(`  [warn] ${warning}`);
  for (const notice of result.notices ?? []) {
    const tag = notice.kind === 'next' ? 'next' : 'status';
    lines.push(`  [${tag}] ${notice.message}`);
  }
}

/** Format a CliResult for human-readable console output. */
export function formatResult(result: CliResult, recovery?: RecoveryTarget): string {
  const lines: string[] = [];
  const counts = countOps(result.ops);
  appendPreviewHeader(lines, result, counts);
  for (const op of result.ops) {
    const suffix = op.reason ? ` (${op.reason})` : '';
    lines.push(`  [${op.action}] ${op.path}${suffix}`);
  }
  appendCountSummary(lines, counts);
  appendWarningsAndNotices(lines, result);
  formatResultErrors(result, lines, recovery);
  return lines.join('\n');
}

function formatResultErrors(result: CliResult, lines: string[], recovery?: RecoveryTarget): void {
  if (result.errors.length === 0) return;
  lines.push('');
  for (const err of result.errors) {
    lines.push(`  [error] ${err}`);
  }
  lines.push('');
  lines.push('  Recovery plan:');
  const details = result.errorDetails ?? [];
  if (details.length > 0) {
    lines.push(...formatRecoveryLines(details, recovery));
  } else {
    lines.push(...formatFallbackRecoveryLines(recovery));
  }
}

/**
 * Resolve the readiness evidence level for a doctor check. Checks without an
 * explicit stage default to installation evidence, except for operational
 * category checks and known configuration artifacts.
 */
function doctorReadinessStage(check: DoctorCheck): DoctorReadinessStage {
  if (check.readiness !== undefined) return check.readiness;
  if (check.category === 'operational') return 'operational';
  if (
    check.check?.startsWith('policy-') ||
    basename(check.file) === 'flowguard.json' ||
    check.detail?.includes('CONFIG_MISSING')
  ) {
    return 'configured';
  }
  if (
    check.check === 'opencode-native-v2-installation' ||
    check.check === 'plugin-activation' ||
    check.file.startsWith('trust://')
  ) {
    return 'native-load';
  }
  return 'installed';
}

function failedCheck(check: DoctorCheck): boolean {
  return check.status !== 'ok' && check.status !== 'warn' && check.status !== 'info';
}

/** Derived four-level readiness projection; it never upgrades evidence. */
export interface DoctorReadinessSummary {
  readonly installed: 'INSTALLED' | 'INCOMPLETE' | 'NOT_VERIFIED';
  readonly configured: 'CONFIGURED' | 'CONFIGURED_WITH_WARNINGS' | 'INVALID' | 'NOT_VERIFIED';
  readonly nativeLoad: 'NOT_VERIFIED' | 'BLOCKED';
  readonly operational: 'NOT_VERIFIED' | 'BLOCKED';
}

function checkAffectsStage(check: DoctorCheck, stage: DoctorReadinessStage): boolean {
  return doctorReadinessStage(check) === stage || check.alsoAffects?.includes(stage) === true;
}

export function buildDoctorReadinessSummary(checks: DoctorCheck[]): DoctorReadinessSummary {
  const forStage = (stage: DoctorReadinessStage): DoctorCheck[] =>
    checks.filter((check) => checkAffectsStage(check, stage));
  const installedActionable = forStage('installed').filter((c) => c.status !== 'info');
  const configuredActionable = forStage('configured').filter((c) => c.status !== 'info');
  const nativeChecks = forStage('native-load');
  const operationalChecks = forStage('operational');

  let installed: DoctorReadinessSummary['installed'] = 'NOT_VERIFIED';
  if (installedActionable.some(failedCheck)) installed = 'INCOMPLETE';
  else if (installedActionable.length > 0) installed = 'INSTALLED';

  let configured: DoctorReadinessSummary['configured'] = 'NOT_VERIFIED';
  if (configuredActionable.some(failedCheck)) configured = 'INVALID';
  else if (configuredActionable.some((c) => c.status === 'warn'))
    configured = 'CONFIGURED_WITH_WARNINGS';
  else if (configuredActionable.length > 0) configured = 'CONFIGURED';

  const nativeLoad: DoctorReadinessSummary['nativeLoad'] = nativeChecks.some(failedCheck)
    ? 'BLOCKED'
    : 'NOT_VERIFIED';
  const operational: DoctorReadinessSummary['operational'] = operationalChecks.some(failedCheck)
    ? 'BLOCKED'
    : 'NOT_VERIFIED';

  return { installed, configured, nativeLoad, operational };
}

function appendReadinessLevels(lines: string[], checks: DoctorCheck[]): void {
  const readiness = buildDoctorReadinessSummary(checks);
  lines.push(
    '  Readiness levels:',
    `    Installed: ${readiness.installed}`,
    `    Configured: ${readiness.configured}`,
    `    Native host loaded: ${readiness.nativeLoad}`,
    `    Operational readiness: ${readiness.operational}`,
  );
}

function computeOverallStatus(
  actionableChecks: DoctorCheck[],
  infoChecks: DoctorCheck[],
  warnCount: number,
): string {
  const actionable = actionableChecks.length;
  if (actionable === 0) return 'NOT_VERIFIED';
  if (actionableChecks.some((c) => c.status !== 'ok' && c.status !== 'warn')) return 'NOT_VERIFIED';
  if (warnCount > 0) return 'HEALTHY_WITH_WARNINGS';
  return 'HEALTHY';
}

/**
 * Exit contract shared by the doctor CLI. The default run fails on errors or
 * NOT_VERIFIED but permits warnings; --strict requires every
 * installation/configuration criterion to pass while operational readiness and
 * trust warnings remain visible as NOT_VERIFIED. Any error anywhere still
 * fails in both modes.
 */
export function doctorExitCode(checks: DoctorCheck[], strict = false): 0 | 1 {
  const actionableChecks = checks.filter((c) => c.status !== 'info');
  if (actionableChecks.length === 0) return 1;
  if (actionableChecks.some((c) => c.status !== 'ok' && c.status !== 'warn')) return 1;
  if (strict) {
    const installationChecks = actionableChecks.filter((c) => c.category !== 'operational');
    if (installationChecks.length === 0) return 1;
    if (installationChecks.some((c) => c.status === 'warn')) return 1;
  }
  return 0;
}

function appendPlatformInfo(lines: string[], checks: DoctorCheck[]): void {
  if (checks.length === 0) return;
  lines.push(
    '',
    '  Host registration, capabilities, and trust projection:',
    '    (see docs/platform-limitations.md for details)',
  );
  for (const check of checks) {
    lines.push(`    [NOTE] ${check.file} — ${check.detail ?? ''}`);
  }
}

function appendPolicyInfo(lines: string[], checks: DoctorCheck[]): void {
  if (checks.length === 0) return;
  lines.push('', '  Policy resolution:');
  for (const check of checks) {
    lines.push(`    [NOTE] ${check.file} — ${check.detail ?? ''}`);
  }
}

function doctorRecoveryCommands(
  host: InstallPlatform,
  scope: InstallScope | undefined,
  strict: boolean,
): { install: string; doctor: string; note: string } {
  if (scope === undefined) {
    return {
      install: `${CLI_INVOCATION_PREFIX} install --host ${host} --install-scope <repo|global> --core-tarball ${FLOWGUARD_TARBALL_PLACEHOLDER}`,
      doctor: `${CLI_INVOCATION_PREFIX} doctor --host ${host} --install-scope <repo|global>`,
      note: '',
    };
  }
  return {
    install: buildInstallCommand({ host, scope }) ?? '',
    doctor: buildDoctorCommand({ host, scope, strict }) ?? '',
    note: usesRunningInstallerPlaceholder({ host, scope })
      ? ` ${runningInstallerSourceNote()}`
      : '',
  };
}

function appendDoctorStatusSummary(input: {
  readonly lines: string[];
  readonly checks: DoctorCheck[];
  readonly actionableChecks: DoctorCheck[];
  readonly platformInfoChecks: DoctorCheck[];
  readonly policyInfoChecks: DoctorCheck[];
  readonly host: InstallPlatform;
  readonly hostName: string;
  readonly strict: boolean;
  readonly scope?: InstallScope;
}): void {
  const {
    lines,
    checks,
    actionableChecks,
    platformInfoChecks,
    policyInfoChecks,
    host,
    hostName,
    strict,
    scope,
  } = input;
  const ok = actionableChecks.filter((c) => c.status === 'ok').length;
  const warn = actionableChecks.filter((c) => c.status === 'warn').length;
  const actionable = actionableChecks.length;
  const overall = computeOverallStatus(actionableChecks, checks, warn);
  lines.push('', `  Status: ${overall}`, `  ${ok}/${actionable} actionable checks passed`);
  appendReadinessLevels(lines, checks);
  if (platformInfoChecks.length > 0) {
    lines.push(`  ${platformInfoChecks.length} platform characteristic(s)`);
  }
  if (policyInfoChecks.length > 0) {
    lines.push(`  ${policyInfoChecks.length} policy resolution note(s)`);
  }
  if (strict) {
    lines.push(
      '  Strict CI mode: installation/configuration checks must pass; operational readiness warnings remain NOT_VERIFIED.',
    );
    lines.push(`  Strict CI gate: ${doctorExitCode(checks, true) === 0 ? 'PASS' : 'FAIL'}`);
  }
  lines.push(
    '  Readiness: installation/configuration checks do not prove native host registration, plugin load, or governance activation.',
  );
  if (warn > 0) {
    appendWarningSummary({
      checks,
      lines,
      host,
      hostName,
      warnCount: warn,
      strict,
      ...(scope !== undefined ? { scope } : {}),
    });
  }
  if (actionable === 0 || actionableChecks.some((c) => c.status !== 'ok' && c.status !== 'warn')) {
    const recovery = doctorRecoveryCommands(host, scope, strict);
    lines.push(
      `  Next: \`${recovery.install}\` (real install; add --force explicitly only if you intend to replace an existing installation) to repair, or \`${recovery.doctor}\` after fixing.${recovery.note}`,
    );
  }
}

/** Format doctor check results for console output. */
export function formatDoctor(
  checks: DoctorCheck[],
  host: InstallPlatform,
  options: { readonly strict?: boolean; readonly scope?: InstallScope } = {},
): string {
  const hostNames: Record<InstallPlatform, string> = {
    opencode: 'OpenCode',
    'claude-code': 'Claude Code',
    codex: 'Codex',
  };
  const hostName = hostNames[host] ?? host;
  const lines: string[] = [];
  const iconMap: Record<DoctorStatus, string> = {
    ok: 'ok',
    missing: 'MISSING',
    modified: 'MODIFIED',
    unmanaged: 'UNMANAGED',
    version_mismatch: 'VERSION',
    error: 'ERROR',
    warn: 'WARN',
    info: 'NOTE',
  };

  const actionableChecks = checks.filter((c) => c.status !== 'info');
  const installationChecks = actionableChecks.filter((c) => c.category !== 'operational');
  const operationalChecks = actionableChecks.filter((c) => c.category === 'operational');
  const infoChecks = checks.filter((c) => c.status === 'info');
  const policyInfoChecks = infoChecks.filter((c) => c.check?.startsWith('policy-'));
  const platformInfoChecks = infoChecks.filter((c) => !c.check?.startsWith('policy-'));
  const appendCheck = (check: DoctorCheck): void => {
    const suffix = check.detail ? ` — ${check.detail}` : '';
    lines.push(`  [${iconMap[check.status]}] ${check.file}${suffix}`);
  };

  if (installationChecks.length > 0) {
    lines.push('  Installation and configuration checks:');
    installationChecks.forEach(appendCheck);
  }
  appendPlatformInfo(lines, platformInfoChecks);
  if (operationalChecks.length > 0) {
    lines.push('', '  Operational readiness checks:');
    operationalChecks.forEach(appendCheck);
  }
  appendPolicyInfo(lines, policyInfoChecks);
  appendDoctorStatusSummary({
    lines,
    checks,
    actionableChecks,
    platformInfoChecks,
    policyInfoChecks,
    host,
    hostName,
    strict: options.strict === true,
    ...(options.scope !== undefined ? { scope: options.scope } : {}),
  });
  return lines.join('\n');
}

function appendWarningSummary(input: {
  readonly checks: DoctorCheck[];
  readonly lines: string[];
  readonly host: InstallPlatform;
  readonly hostName: string;
  readonly warnCount: number;
  readonly strict: boolean;
  readonly scope?: InstallScope;
}): void {
  const { checks, lines, host, hostName, warnCount, strict, scope } = input;
  const binaryWarns = checks.filter(
    (c) => c.status === 'warn' && c.check === SHIPPED_EXECUTABLE_CHECK,
  ).length;
  lines.push(`  ${warnCount} warning(s)`);
  const recovery = doctorRecoveryCommands(host, scope, strict);
  if (binaryWarns > 0)
    lines.push(
      `  ${binaryWarns} shipped-executable warning(s) — repair via \`${recovery.install}\` (real install; add --force explicitly only if you intend to replace an existing installation) and re-run \`${recovery.doctor}\`.${recovery.note}`,
    );
  const otherWarns = warnCount - binaryWarns;
  if (otherWarns > 0)
    lines.push(
      `  ${otherWarns} trust/context warning(s) for ${hostName} — review check details above and re-run \`${recovery.doctor}\``,
    );
}

export function getUsage(): string {
  const v = PACKAGE_VERSION();
  return `\
Usage: ${CLI_INVOCATION_PREFIX} <command> [options]

Commands:
  install     Install FlowGuard tools, plugins, and commands
  uninstall   Remove FlowGuard files
  doctor      Verify installation is correct and complete
  inspect     Show session compliance status (read-only)
  debug-export
              Create a bounded, read-only diagnostic snapshot
  run         Execute FlowGuard commands in headless mode
  serve       Start a supported host server for headless operation

Options:
  --install-scope  Required for install/uninstall: repo (project-local) or global
  --platform       Install host platform: opencode (default), claude-code, or codex
  --host           Alias for --platform during install; runtime host for run/serve
  --policy-mode    FlowGuard policy: team (default), solo, team-ci, regulated.
                   Reinstalls preserve the existing policy unless explicitly set.
  --allow-policy-downgrade
                   Explicitly authorize a weaker or incomparable policy-mode change
                   (must be combined with --policy-mode)
  --dry-run        Preview install operations without changing files/config/host (console logging only)
  --strict         Doctor only: fail on installation/configuration warnings; operational readiness remains NOT_VERIFIED
  --force          Overwrite all managed artifacts
  --core-tarball   Path to flowguard-core-{version}.tgz (required for install)
  --checksums-file Path to checksums.sha256 (defaults to tarball-adjacent checksums.sha256)
  --allow-unverified-tarball
                   Supply-chain opt-out: install without tarball integrity verification (not recommended)
  --restart-host   Restart the exact running OpenCode service after an applied install (default)
  --no-restart-host
                   Verify the host read-only; never restart it automatically

Examples:
  npx --package ./flowguard-core-${v}.tgz flowguard install --host opencode --install-scope repo --core-tarball ./flowguard-core-${v}.tgz --checksums-file ./checksums.sha256
  npx --package ./flowguard-core-${v}.tgz flowguard install --host opencode --install-scope repo --core-tarball ./flowguard-core-${v}.tgz --checksums-file ./checksums.sha256 --policy-mode regulated
  npx --package ./flowguard-core-${v}.tgz flowguard doctor --host opencode --install-scope repo
  npx --package ./flowguard-core-${v}.tgz flowguard doctor --host opencode --install-scope repo --strict
  npx --package ./flowguard-core-${v}.tgz flowguard uninstall --host opencode --install-scope repo
  npx --package ./flowguard-core-${v}.tgz flowguard run --host opencode -- "Inspect the project without activating FlowGuard"
  npx --package ./flowguard-core-${v}.tgz flowguard run --host claude-code -- "Run /validate"
  npx --package ./flowguard-core-${v}.tgz flowguard run --host codex -- "Run /status"
  npx --package ./flowguard-core-${v}.tgz flowguard serve --host opencode --port 4096

Headless prompt examples do not activate governance.
Native OpenCode governance activation (inside an OpenCode session; not via flowguard run):
  /start team-ci
`;
}
