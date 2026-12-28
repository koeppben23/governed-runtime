/**
 * @module cli/install-preview
 * @description Zero-side-effect dry-run planning for `flowguard install`.
 *
 * Reads and verifies inputs, but never creates a lock, writes files or config,
 * runs package managers, probes writability, or signals/restarts the host.
 *
 * @version v1
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readConfig } from '../adapters/persistence-config.js';
import {
  FlowGuardConfigSchema,
  formatFlowGuardConfigIssues,
  type FlowGuardConfig,
} from '../config/flowguard-config.js';
import { CliInstallError } from './errors.js';
import { reviewerDefinitionForPlatform, toCliError } from './install-helpers.js';
import { parseExistingFlowGuardConfig } from './install-json.js';
import { planPolicyModeUpdate } from './install-policy.js';
import { initInstallContext, resolveConfigTargetDir, validateTarball } from './install-steps.js';
import { ownershipManifestPath, readInstallOwnershipManifest } from './install-ownership.js';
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
import type { ValidatedTarball } from './install-steps.js';

type ConfigAction = 'write' | 'merge' | 'preserve';

function plannedOp(path: string, reason: string): FileOp {
  return { path, action: 'planned', reason: `dry-run: ${reason}` };
}

function failure(ctx: InstallContext, code: CliErrorCode, message: string): CliResult {
  return {
    target: ctx.target,
    ops: ctx.ops,
    errors: [message],
    errorDetails: [{ code, message }],
    warnings: ctx.warnings,
    notices: ctx.notices,
  };
}

async function checkExistingOwnership(
  ctx: InstallContext,
  args: CliArgs,
): Promise<CliResult | null> {
  const ownershipPath = ownershipManifestPath(ctx.target);
  if (!existsSync(ownershipPath)) return null;
  try {
    const ownership = await readInstallOwnershipManifest(ctx.target);
    if (!ownership) {
      return failure(
        ctx,
        'OWNERSHIP_MANIFEST_INVALID',
        'Unsupported installer ownership format; dry-run would block before changing files.',
      );
    }
    if (ownership.platform !== ctx.installPlatform || ownership.scope !== args.installScope) {
      return failure(
        ctx,
        'OWNERSHIP_MANIFEST_SCOPE_MISMATCH',
        'Existing installer provenance belongs to another host/scope; dry-run would block.',
      );
    }
    return null;
  } catch (error) {
    return failure(
      ctx,
      'OWNERSHIP_MANIFEST_INVALID',
      error instanceof Error ? error.message : String(error),
    );
  }
}

async function readExistingConfig(
  ctx: InstallContext,
  args: CliArgs,
  cfgPath: string,
): Promise<FlowGuardConfig> {
  if (ctx.installPlatform === 'opencode') {
    return readConfig(args.installScope === 'repo' ? process.cwd() : undefined);
  }
  const existingRaw = parseExistingFlowGuardConfig(await readFile(cfgPath, 'utf-8'), cfgPath);
  const parsed = FlowGuardConfigSchema.safeParse(existingRaw);
  if (!parsed.success) {
    throw new CliInstallError(
      'NON_OPENCODE_CONFIG_INVALID',
      `Existing FlowGuard config at ${cfgPath} is invalid (${formatFlowGuardConfigIssues(parsed.error)}).`,
    );
  }
  return parsed.data;
}

async function planConfigChange(
  ctx: InstallContext,
  args: CliArgs,
  cfgPath: string,
): Promise<{ action: ConfigAction; failure?: CliResult }> {
  if (!existsSync(cfgPath)) return { action: 'write' };
  try {
    const existing = await readExistingConfig(ctx, args, cfgPath);
    const plan = await planPolicyModeUpdate(args, existing);
    if (!plan.changed) return { action: 'preserve' };
    ctx.notices.push({
      kind: 'status',
      message:
        `Policy mode would change: ${plan.previousMode} -> ${plan.nextMode}` +
        (plan.downgradeAuthorized ? ' (explicitly authorized downgrade)' : ''),
    });
    return { action: 'merge' };
  } catch (error) {
    const cliError: CliError = toCliError(error);
    const code: CliErrorCode = cliError.code
      ? cliError.code
      : error instanceof CliInstallError
        ? error.code
        : 'POLICY_CONFIGURATION_INVALID';
    return {
      action: 'preserve',
      failure: failure(ctx, code, error instanceof Error ? error.message : String(error)),
    };
  }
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

function collectPlannedOps(
  ctx: InstallContext,
  args: CliArgs,
  tarball: ValidatedTarball,
  configAction: ConfigAction,
): FileOp[] {
  const cfgPath = join(resolveConfigTargetDir(ctx), 'flowguard.json');
  const pkgPath = join(ctx.target, 'package.json');
  const ops = [
    plannedOp(join(ctx.target, 'vendor', tarball.name), 'would copy verified core tarball'),
    plannedOp(join(ctx.target, MANDATES_FILENAME), 'would write managed mandates'),
    plannedOp(
      pkgPath,
      existsSync(pkgPath) ? 'would merge package.json' : 'would write package.json',
    ),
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

export async function previewInstall(args: CliArgs): Promise<CliResult> {
  const ctx = initInstallContext(args);
  const ownershipFailure = await checkExistingOwnership(ctx, args);
  if (ownershipFailure) return ownershipFailure;

  const cfgPath = join(resolveConfigTargetDir(ctx), 'flowguard.json');
  if (existsSync(cfgPath) && !args.force) {
    return failure(
      ctx,
      'ALREADY_INSTALLED',
      'FlowGuard is already installed. Use --force to reinstall (preview with --dry-run).',
    );
  }

  const tarball = await validateTarball(ctx);
  if (!tarball) {
    return {
      target: ctx.target,
      ops: ctx.ops,
      errors: ctx.errors,
      errorDetails: ctx.errorDetails,
      warnings: ctx.warnings,
      notices: ctx.notices,
    };
  }

  const configPlan = await planConfigChange(ctx, args, cfgPath);
  if (configPlan.failure) return configPlan.failure;
  ctx.ops.push(...collectPlannedOps(ctx, args, tarball, configPlan.action));
  ctx.notices.push({
    kind: 'status',
    message:
      'Dry-run complete: no files, configuration, dependency trees, lock files, or host processes were changed.',
  });
  if (ctx.installPlatform === 'opencode') {
    ctx.notices.push({
      kind: 'status',
      message:
        'A real install would verify or restart the running OpenCode service unless --no-restart-host is used; no host action was taken in dry-run.',
    });
  }
  return {
    target: ctx.target,
    ops: ctx.ops,
    errors: ctx.errors,
    errorDetails: ctx.errorDetails,
    warnings: ctx.warnings,
    notices: ctx.notices,
  };
}
