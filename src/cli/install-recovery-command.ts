/**
 * @module cli/install-recovery-command
 * @description Shell-safe, context-preserving CLI recovery command formatting.
 *
 * Recovery suggestions derive from the actual parsed invocation. They preserve
 * explicit user choices (host, scope, dry-run, policy, checksum and restart
 * flags) and never add authorization-boundary options such as --force,
 * --allow-policy-downgrade, or --allow-unverified-tarball on their own.
 *
 * @version v1
 */

import {
  PACKAGE_VERSION,
  type CliArgs,
  type InstallPlatform,
  type InstallScope,
  type PolicyMode,
} from './install-types.js';

export type RecoveryShell = 'posix' | 'powershell';

/** Marker shown when the artifact that invoked the running CLI is unknown. */
const RUNNING_INSTALLER_ARTIFACT_PLACEHOLDER = 'FLOWGUARD_INSTALLER_ARTIFACT';

export interface RecoveryCommandContext {
  readonly host?: InstallPlatform;
  readonly scope?: InstallScope;
  /** The artifact/package that invoked the running CLI, when reliably known. */
  readonly installerSource?: string;
  /** Target artifact for --core-tarball; never used as the installer source. */
  readonly coreTarball?: string;
  readonly checksumsFile?: string;
  readonly dryRun?: boolean;
  readonly policyMode?: PolicyMode;
  readonly policyModeExplicit?: boolean;
  readonly allowPolicyDowngrade?: boolean;
  readonly force?: boolean;
  readonly allowUnverifiedTarball?: boolean;
  readonly restartHost?: boolean;
  readonly logMode?: 'file' | 'console' | 'file+console';
  readonly strict?: boolean;
  readonly shell?: RecoveryShell;
}

/** Default shell syntax for recovery commands shown on this platform. */
function defaultRecoveryShell(): RecoveryShell {
  return process.platform === 'win32' ? 'powershell' : 'posix';
}

/** Canonical tarball name for the running artifact version. */
function defaultTarballPath(version = PACKAGE_VERSION()): string {
  return `./flowguard-core-${version}.tgz`;
}

/** Quote one shell argument using literal single-quote rules. */
export function quoteShellArg(
  value: string,
  shell: RecoveryShell = defaultRecoveryShell(),
): string {
  if (shell === 'powershell') {
    if (/^[A-Za-z0-9_@%+=:,./\\-]+$/.test(value)) return value;
    return `'${value.replace(/'/g, "''")}'`;
  }
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

function invocationPrefix(ctx: RecoveryCommandContext): string {
  const shell = ctx.shell ?? defaultRecoveryShell();
  const packageSpec = ctx.installerSource ?? RUNNING_INSTALLER_ARTIFACT_PLACEHOLDER;
  return `npx --package ${quoteShellArg(packageSpec, shell)} flowguard`;
}

export function usesRunningInstallerPlaceholder(ctx: RecoveryCommandContext): boolean {
  return ctx.installerSource === undefined;
}

export function runningInstallerSourceNote(): string {
  return (
    `Replace ${RUNNING_INSTALLER_ARTIFACT_PLACEHOLDER} with the exact artifact used to run this CLI; ` +
    'the --core-tarball value is only the target artifact, not the installer source.'
  );
}

function contextFlags(ctx: RecoveryCommandContext): string | null {
  const shell = ctx.shell ?? defaultRecoveryShell();
  if (ctx.host === undefined || ctx.scope === undefined) return null;
  return [
    '--host',
    quoteShellArg(ctx.host, shell),
    '--install-scope',
    quoteShellArg(ctx.scope, shell),
  ].join(' ');
}

function appendExplicitInstallFlags(
  parts: string[],
  ctx: RecoveryCommandContext,
  shell: RecoveryShell,
  omitDryRun: boolean,
): void {
  if (ctx.checksumsFile !== undefined) {
    parts.push('--checksums-file', quoteShellArg(ctx.checksumsFile, shell));
  }
  if (ctx.dryRun === true && !omitDryRun) parts.push('--dry-run');
  if (ctx.policyModeExplicit === true && ctx.policyMode !== undefined) {
    parts.push('--policy-mode', quoteShellArg(ctx.policyMode, shell));
  }
  if (ctx.allowPolicyDowngrade === true) parts.push('--allow-policy-downgrade');
  if (ctx.allowUnverifiedTarball === true) parts.push('--allow-unverified-tarball');
  if (ctx.force === true) parts.push('--force');
  if (ctx.restartHost === false) parts.push('--no-restart-host');
  else if (ctx.restartHost === true) parts.push('--restart-host');
  if (ctx.logMode !== undefined) parts.push('--log-mode', quoteShellArg(ctx.logMode, shell));
}

/** Build the install command for the exact recorded invocation context. */
export function buildInstallCommand(
  ctx: RecoveryCommandContext,
  options: { readonly omitDryRun?: boolean } = {},
): string | null {
  const shell = ctx.shell ?? defaultRecoveryShell();
  const context = contextFlags(ctx);
  if (context === null) return null;
  const parts = [
    invocationPrefix(ctx),
    'install',
    context,
    '--core-tarball',
    quoteShellArg(ctx.coreTarball ?? defaultTarballPath(), shell),
  ];
  appendExplicitInstallFlags(parts, ctx, shell, options.omitDryRun === true);
  return parts.join(' ');
}

/** Build a doctor command for the recorded host/scope context. */
export function buildDoctorCommand(ctx: RecoveryCommandContext): string | null {
  const shell = ctx.shell ?? defaultRecoveryShell();
  const context = contextFlags(ctx);
  if (context === null) return null;
  const parts = [invocationPrefix(ctx), 'doctor', context];
  if (ctx.strict === true) parts.push('--strict');
  if (ctx.logMode !== undefined) parts.push('--log-mode', quoteShellArg(ctx.logMode, shell));
  return parts.join(' ');
}

/** Build an uninstall command for the recorded host/scope context. */
export function buildUninstallCommand(ctx: RecoveryCommandContext): string | null {
  const shell = ctx.shell ?? defaultRecoveryShell();
  const context = contextFlags(ctx);
  if (context === null) return null;
  const parts = [invocationPrefix(ctx), 'uninstall', context];
  if (ctx.logMode !== undefined) parts.push('--log-mode', quoteShellArg(ctx.logMode, shell));
  return parts.join(' ');
}

/** Resolve the recovery context from a parsed CLI invocation. */
export function recoveryContextFromArgs(args: CliArgs): RecoveryCommandContext {
  return {
    host: args.installPlatform ?? 'opencode',
    scope: args.installScope,
    ...(args.coreTarball !== undefined ? { coreTarball: args.coreTarball } : {}),
    ...(args.checksumsFile !== undefined ? { checksumsFile: args.checksumsFile } : {}),
    ...(args.dryRun === true ? { dryRun: true } : {}),
    policyMode: args.policyMode,
    ...(args.policyModeExplicit === true ? { policyModeExplicit: true } : {}),
    ...(args.allowPolicyDowngrade === true ? { allowPolicyDowngrade: true } : {}),
    ...(args.force === true ? { force: true } : {}),
    ...(args.allowUnverifiedTarball === true ? { allowUnverifiedTarball: true } : {}),
    ...(args.restartHost !== undefined ? { restartHost: args.restartHost } : {}),
    ...(args.logMode !== undefined ? { logMode: args.logMode } : {}),
    ...(args.strict === true ? { strict: true } : {}),
  };
}
