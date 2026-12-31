/**
 * @module cli/install-preview
 * @description Zero-side-effect dry-run planning for `flowguard install`.
 *
 * Uses the shared read-only installer preflight and plan authority. It never
 * creates a lock, writes files or config, runs package managers, probes
 * writability, or signals/restarts the host.
 *
 * @version v2
 */

import { join } from 'node:path';
import { CliInstallError } from './errors.js';
import { reviewerDefinitionForPlatform, toCliError } from './install-helpers.js';
import { planPackageJsonMutation } from './install-json.js';
import { planInstall, type InstallApplyPlan } from './install-preflight.js';
import type { InstallConfigAction } from './install-policy.js';
import {
  buildInstallCommand,
  recoveryContextFromArgs,
  runningInstallerSourceNote,
  usesRunningInstallerPlaceholder,
} from './install-recovery-command.js';
import { initInstallContext, resolveConfigTargetDir } from './install-steps.js';
import { ownershipManifestPath } from './install-ownership.js';
import { claudeCodePluginSnapshotPaths } from './claude-code-plugin-install.js';
import { codexPluginSnapshotPaths } from './codex-plugin-install.js';
import {
  COMMANDS,
  MANDATES_FILENAME,
  PLUGIN_RELATIVE_PATH,
  TUI_PLUGIN_RELATIVE_PATH,
  GUI_PLUGIN_RELATIVE_PATH,
} from './templates.js';
import type {
  CliArgs,
  CliError,
  CliErrorCode,
  CliResult,
  FileOp,
  InstallContext,
} from './install-types.js';
import type { TarballIntegrityStatus, ValidatedTarball } from './install-steps.js';

function plannedOp(path: string, reason: string): FileOp {
  return { path, action: 'planned', reason: `dry-run: ${reason}` };
}

function failure(
  ctx: InstallContext,
  code: CliErrorCode,
  message: string,
  recoveryContext?: CliError['recoveryContext'],
): CliResult {
  return {
    target: ctx.target,
    ops: ctx.ops,
    errors: [message],
    errorDetails: [
      { code, message, ...(recoveryContext !== undefined ? { recoveryContext } : {}) },
    ],
    warnings: ctx.warnings,
    notices: ctx.notices,
  };
}

function resultFromContext(ctx: InstallContext): CliResult {
  return {
    target: ctx.target,
    ops: ctx.ops,
    errors: ctx.errors,
    errorDetails: ctx.errorDetails,
    warnings: ctx.warnings,
    notices: ctx.notices,
  };
}

function failureFromError(ctx: InstallContext, error: unknown): CliResult {
  const cliError = toCliError(error);
  const code: CliErrorCode = cliError.code
    ? cliError.code
    : error instanceof CliInstallError
      ? error.code
      : 'POLICY_CONFIGURATION_INVALID';
  return failure(ctx, code, error instanceof Error ? error.message : String(error));
}

function collectOpencodePaths(ctx: InstallContext): string[] {
  const reviewerPath = join(ctx.target, reviewerDefinitionForPlatform('opencode').relativePath);
  return [
    reviewerPath,
    join(ctx.target, PLUGIN_RELATIVE_PATH),
    join(ctx.target, TUI_PLUGIN_RELATIVE_PATH),
    join(ctx.target, GUI_PLUGIN_RELATIVE_PATH),
    ...Object.keys(COMMANDS).map((name) => join(ctx.target, 'commands', name)),
  ];
}

function collectPlatformPaths(ctx: InstallContext, args: CliArgs): string[] {
  if (ctx.installPlatform === 'claude-code') {
    return claudeCodePluginSnapshotPaths(ctx.target);
  }
  return codexPluginSnapshotPaths(args.installScope);
}

function tarballIntegrityLabel(status: TarballIntegrityStatus): string {
  if (status === 'verified') return 'VERIFIED';
  if (status === 'skipped')
    return 'NOT VERIFIED (explicitly skipped via --allow-unverified-tarball)';
  return 'NOT VERIFIED';
}

function tarballIntegrityReason(status: TarballIntegrityStatus): string {
  if (status === 'verified') return 'would copy verified core tarball';
  if (status === 'skipped') {
    return 'would copy core tarball with integrity NOT VERIFIED (explicitly skipped via --allow-unverified-tarball)';
  }
  return 'would copy core tarball with integrity NOT VERIFIED';
}

async function collectPlannedOps(
  ctx: InstallContext,
  args: CliArgs,
  tarball: ValidatedTarball,
  configAction: InstallConfigAction,
): Promise<FileOp[]> {
  const cfgPath = join(resolveConfigTargetDir(ctx), 'flowguard.json');
  const pkgPath = join(ctx.target, 'package.json');
  const pkgPlan = await planPackageJsonMutation(pkgPath);
  const pkgReason =
    pkgPlan.kind === 'merge'
      ? 'would merge package.json'
      : pkgPlan.kind === 'replace-malformed'
        ? 'would overwrite malformed package.json after creating a timestamped .flowguard-backup-* backup'
        : 'would write package.json';
  const ops = [
    plannedOp(join(ctx.target, 'vendor', tarball.name), tarballIntegrityReason(tarball.integrity)),
    plannedOp(join(ctx.target, MANDATES_FILENAME), 'would write managed mandates'),
    plannedOp(pkgPath, pkgReason),
    plannedOp(
      cfgPath,
      configAction === 'merge'
        ? 'would merge explicit policy-mode change'
        : configAction === 'preserve'
          ? 'would preserve existing config policy'
          : 'would write default config',
    ),
    plannedOp(ownershipManifestPath(ctx.target), 'would persist ownership provenance'),
  ];
  const platformPaths =
    ctx.installPlatform === 'opencode'
      ? collectOpencodePaths(ctx)
      : collectPlatformPaths(ctx, args);
  ops.push(
    ...platformPaths.map((path) => plannedOp(path, 'would write host plugin/command artifact')),
  );
  return ops;
}

function configActionDescription(action: InstallConfigAction): string {
  if (action === 'write') return 'be written';
  if (action === 'merge') return 'merge an explicit policy-mode change';
  return 'be preserved';
}

function appendPreviewPolicyNotice(ctx: InstallContext, plan: InstallApplyPlan): void {
  const { configAction, changed, previousMode, nextMode, downgradeAuthorized } = plan.policyPlan;
  if (configAction === 'write') {
    const prior = changed ? ` (previous effective policy: ${previousMode})` : '';
    ctx.notices.push({
      kind: 'status',
      message: `New configuration would set policy mode: ${nextMode}${prior}`,
    });
    return;
  }
  if (changed) {
    ctx.notices.push({
      kind: 'status',
      message:
        `Policy mode would change: ${previousMode} -> ${nextMode}` +
        (downgradeAuthorized ? ' (explicitly authorized downgrade)' : ''),
    });
    return;
  }
  ctx.notices.push({
    kind: 'status',
    message: `Policy mode preserved: ${nextMode}`,
  });
}

function appendPreviewPlanNotices(ctx: InstallContext, plan: InstallApplyPlan): void {
  appendPreviewPolicyNotice(ctx, plan);
  const integrity = tarballIntegrityLabel(plan.tarball.integrity);
  ctx.notices.push({
    kind: 'status',
    message:
      `Artifact integrity: ${integrity}; artifact ${plan.tarball.name} (version ${plan.tarball.version}); ` +
      `configuration ${plan.cfgPath} would ${configActionDescription(plan.policyPlan.configAction)}.`,
  });
  ctx.notices.push({
    kind: 'status',
    message:
      'Dry-run complete: no files, configuration, dependency trees, lock files, or host processes were changed.',
  });
  ctx.notices.push({
    kind: 'next',
    message:
      'To apply this plan, re-run the same command without --dry-run; preview never changes files, configuration, dependencies, or the host.',
  });
}

export async function previewInstall(args: CliArgs): Promise<CliResult> {
  const ctx = initInstallContext(args);
  try {
    const plan = await planInstall(ctx);
    if (plan === null) return resultFromContext(ctx);
    if (plan.transactionRecoveryRequired) {
      const recoveryContext = recoveryContextFromArgs(args);
      const command = buildInstallCommand(
        { ...recoveryContext, dryRun: false },
        { omitDryRun: true },
      );
      const sourceNote = usesRunningInstallerPlaceholder(recoveryContext)
        ? ` ${runningInstallerSourceNote()}`
        : '';
      const commandLine =
        command !== null
          ? ` If you explicitly intend to recover the pending transaction, run this separate mutating command without --dry-run: ${command}. ` +
            'Add --force explicitly only if you intend to replace an existing installation.' +
            sourceNote +
            ' '
          : '';
      return failure(
        ctx,
        'TRANSACTION_RECOVERY_REQUIRED',
        'A pending dependency transaction requires recovery before installation. ' +
          'Dry-run made no changes and cannot recover it; no mutation occurred.' +
          commandLine +
          'Then preview again with --dry-run.',
        { host: ctx.installPlatform, scope: args.installScope },
      );
    }
    if (plan.kind === 'already-installed') {
      return failure(
        ctx,
        'ALREADY_INSTALLED',
        'FlowGuard is already installed. Use --force to reinstall. (preview with --dry-run)',
      );
    }
    appendPreviewPlanNotices(ctx, plan);
    ctx.ops.push(
      ...(await collectPlannedOps(ctx, args, plan.tarball, plan.policyPlan.configAction)),
    );
    if (ctx.installPlatform === 'opencode') {
      ctx.notices.push({
        kind: 'status',
        message:
          'A real install would verify or restart the running OpenCode service unless --no-restart-host is used; no host action was taken in dry-run.',
      });
    }
    return resultFromContext(ctx);
  } catch (error) {
    return failureFromError(ctx, error);
  }
}
