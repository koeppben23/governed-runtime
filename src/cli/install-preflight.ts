/**
 * @module cli/install-preflight
 * @description Shared read-only preflight and planning authority for installer
 * apply and dry-run previews.
 *
 * Performs the same ownership, target, config, policy, and transaction checks
 * without writing files, probing writability, acquiring the install lock, or
 * invoking recovery. Regular installs apply the returned plan; previews only
 * report it.
 *
 * @version v1
 */

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { globalConfigPath, repoConfigPath } from '../adapters/persistence.js';
import { readConfig } from '../adapters/persistence-config.js';
import {
  FlowGuardConfigSchema,
  formatFlowGuardConfigIssues,
  type FlowGuardConfig,
} from '../config/flowguard-config.js';
import { CliInstallError } from './errors.js';
import { InstallError, resolveTarget } from './install-helpers.js';
import { claudeCodePluginFilePaths } from './claude-code-plugin-install.js';
import { codexPluginFilePaths } from './codex-plugin-install.js';
import { parseExistingFlowGuardConfig } from './install-json.js';
import {
  assertManagedMandatesOwnership,
  assertNativeOpenCodeInstallTarget,
  ownershipManifestPath,
  readInstallOwnershipManifest,
} from './install-ownership.js';
import { planInstallPolicy, type InstallPolicyPlan } from './install-policy.js';
import { resolveConfigTargetDir, validateTarball, type ValidatedTarball } from './install-steps.js';
import { inspectTransactionRecovery } from './install-transaction-rollback.js';
import { MANDATES_FILENAME } from './templates.js';
import type { InstallContext } from './install-types.js';

export interface InstallApplyPlan {
  readonly kind: 'apply';
  readonly tarball: ValidatedTarball;
  readonly policyPlan: InstallPolicyPlan;
  readonly transactionRecoveryRequired: boolean;
  readonly configTargetDir: string;
  readonly cfgPath: string;
}

export interface InstallAlreadyInstalledPlan {
  readonly kind: 'already-installed';
  readonly transactionRecoveryRequired: boolean;
  readonly configTargetDir: string;
  readonly cfgPath: string;
}

export type InstallPlan = InstallApplyPlan | InstallAlreadyInstalledPlan;

async function assertOwnershipManifest(ctx: InstallContext): Promise<boolean> {
  if (!existsSync(ownershipManifestPath(ctx.target))) return false;
  const ownership = await readInstallOwnershipManifest(ctx.target);
  if (!ownership) {
    throw new CliInstallError(
      'OWNERSHIP_MANIFEST_INVALID',
      'Unsupported installer ownership format; archive the old installation and evidence byte-for-byte before a fresh installation. --force does not migrate provenance.',
    );
  }
  if (ownership.platform !== ctx.installPlatform || ownership.scope !== ctx.args.installScope) {
    throw new CliInstallError(
      'OWNERSHIP_MANIFEST_SCOPE_MISMATCH',
      'Existing installer provenance belongs to another host/scope; preserving it.',
    );
  }
  return true;
}

function assertNoPartialNonOpencodeInstall(
  ctx: InstallContext,
  matchingOwnershipManifest: boolean,
): void {
  if (ctx.installPlatform === 'opencode' || ctx.args.force) return;

  const artifactPaths =
    ctx.installPlatform === 'claude-code'
      ? claudeCodePluginFilePaths(ctx.target)
      : codexPluginFilePaths(ctx.args.installScope);
  const present = artifactPaths.filter((candidate) => existsSync(candidate));
  if (present.length === 0) return;

  const preview =
    present.length > 3
      ? `${present.slice(0, 3).join(', ')} (+${present.length - 3} more)`
      : present.join(', ');

  if (matchingOwnershipManifest) {
    throw new InstallError(
      'PARTIAL_INSTALL_CONFLICT',
      `An incomplete FlowGuard install was detected at ${ctx.target}: ${preview} exist but the FlowGuard config is missing. Re-run with --force to repair it, or run uninstall first.`,
    );
  }
  throw new InstallError(
    'MANAGED_ARTIFACT_CONFLICT',
    `${preview} exist but are not proven FlowGuard-managed artifacts; refusing to merge into customer-owned material. Move or rename them, then retry.`,
  );
}

async function readNonOpencodeConfigFile(cfgPath: string): Promise<FlowGuardConfig> {
  const raw = await readFile(cfgPath, 'utf-8');
  const existingRaw = parseExistingFlowGuardConfig(raw, cfgPath);
  const parsed = FlowGuardConfigSchema.safeParse(existingRaw);
  if (!parsed.success) {
    throw new CliInstallError(
      'NON_OPENCODE_CONFIG_INVALID',
      `Existing FlowGuard config at ${cfgPath} is invalid (${formatFlowGuardConfigIssues(parsed.error)}).`,
    );
  }
  return parsed.data;
}

async function readTargetConfig(
  ctx: InstallContext,
  cfgPath: string,
): Promise<FlowGuardConfig | null> {
  if (!existsSync(cfgPath)) return null;
  if (ctx.installPlatform === 'opencode') {
    return readConfig(ctx.args.installScope === 'repo' ? resolve('.') : undefined);
  }
  return readNonOpencodeConfigFile(cfgPath);
}

async function readPreviousEffectiveConfig(
  ctx: InstallContext,
  existingTargetConfig: FlowGuardConfig | null,
): Promise<FlowGuardConfig | null> {
  if (existingTargetConfig !== null) return existingTargetConfig;
  // Host-wide scope-change contract: a fresh install inherits the other
  // scope's persisted policy for the same host (OpenCode repo/logical global
  // fallback, and the same Claude Code/Codex target config pair). No persisted
  // config means no prior policy authority to downgrade; the central minimum is
  // still enforced separately.
  if (ctx.installPlatform === 'opencode') {
    if (ctx.args.installScope === 'repo' && existsSync(globalConfigPath())) {
      return readConfig(resolve('.'));
    }
    if (ctx.args.installScope === 'global' && existsSync(repoConfigPath(resolve('.')))) {
      return readConfig(resolve('.'));
    }
    return null;
  }
  const otherScope = ctx.args.installScope === 'repo' ? 'global' : 'repo';
  const otherCfgPath = join(resolveTarget(otherScope, ctx.installPlatform), 'flowguard.json');
  if (existsSync(otherCfgPath)) return readNonOpencodeConfigFile(otherCfgPath);
  return null;
}

/**
 * Fast policy/config authorization check used before acquiring the install
 * lock. Full preflight runs again under the lock to avoid a TOCTOU plan.
 */
export async function preflightPolicy(ctx: InstallContext): Promise<void> {
  await assertOwnershipManifest(ctx);
  const configTargetDir = resolveConfigTargetDir(ctx);
  const cfgPath = join(configTargetDir, 'flowguard.json');
  if (existsSync(cfgPath) && !ctx.args.force) return;
  const existingTargetConfig = await readTargetConfig(ctx, cfgPath);
  const previousEffectiveConfig = await readPreviousEffectiveConfig(ctx, existingTargetConfig);
  await planInstallPolicy(ctx.args, { existingTargetConfig, previousEffectiveConfig });
}

/**
 * Run the shared read-only preflight and return the apply/preview plan.
 * Returns null when tarball validation already pushed errors into ctx.
 */
export async function planInstall(ctx: InstallContext): Promise<InstallPlan | null> {
  const matchingOwnershipManifest = await assertOwnershipManifest(ctx);
  if (ctx.installPlatform === 'opencode') {
    await assertNativeOpenCodeInstallTarget(ctx.target, [
      ctx.target,
      ...(ctx.args.installScope === 'repo' ? [resolve('.')] : []),
    ]);
  }

  const configTargetDir = resolveConfigTargetDir(ctx);
  const cfgPath = join(configTargetDir, 'flowguard.json');
  // Recovery inspection precedes ALREADY_INSTALLED so an interrupted
  // transaction is surfaced instead of being hidden by an existing config.
  const recovery = await inspectTransactionRecovery(configTargetDir);
  if (existsSync(cfgPath) && !ctx.args.force) {
    return {
      kind: 'already-installed',
      transactionRecoveryRequired: recovery.required,
      configTargetDir,
      cfgPath,
    };
  }
  assertNoPartialNonOpencodeInstall(ctx, matchingOwnershipManifest);
  await assertManagedMandatesOwnership(join(ctx.target, MANDATES_FILENAME));

  const existingTargetConfig = await readTargetConfig(ctx, cfgPath);
  const previousEffectiveConfig = await readPreviousEffectiveConfig(ctx, existingTargetConfig);
  const policyPlan = await planInstallPolicy(ctx.args, {
    existingTargetConfig,
    previousEffectiveConfig,
  });

  const tarball = await validateTarball(ctx);
  if (!tarball) return null;

  return {
    kind: 'apply',
    tarball,
    policyPlan,
    transactionRecoveryRequired: recovery.required,
    configTargetDir,
    cfgPath,
  };
}
