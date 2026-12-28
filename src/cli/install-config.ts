/**
 * @module cli/install-config
 * @description Config and package.json persistence step for the FlowGuard installer.
 *
 * Extracted from install-steps.ts to keep the module under the 650 LOC budget.
 * Reinstall preserves existing policy unless an explicit authorized change is requested.
 *
 * @version v1
 */

import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { readConfig, writeGlobalConfig, writeRepoConfig } from '../adapters/persistence-config.js';
import {
  DEFAULT_CONFIG,
  FlowGuardConfigSchema,
  formatFlowGuardConfigIssues,
} from '../config/flowguard-config.js';
import { getAdapterLogger } from '../logging/adapter-logger.js';
import { CliInstallError } from './errors.js';
import { InstallError } from './install-helpers.js';
import type { RollbackEntry } from './install-helpers-rollback.js';
import { mergePackageJson, parseExistingFlowGuardConfig } from './install-json.js';
import { planPolicyModeUpdate, type PolicyModeUpdatePlan } from './install-policy.js';
import { ensureDirTracked, type MutationJournal } from './install-transaction.js';
import type { InstallContext } from './install-types.js';
import { PACKAGE_VERSION } from './install-types.js';

export interface SnapshotResult {
  preStateEntries: RollbackEntry[];
  vendorTarballPath: string;
  mandatesPath: string;
  configTargetDir: string;
  pkgPath: string;
  cfgPath: string;
  reviewerPath: string;
  mutationJournal: MutationJournal;
}

export function findPreState(entries: RollbackEntry[], path: string): RollbackEntry {
  const entry = entries.find((e) => e.path === path);
  if (!entry)
    throw new CliInstallError('PRE_STATE_ENTRY_MISSING', `Pre-state entry not found: ${path}`);
  return entry;
}

export interface PolicyUpdateResult {
  readonly plan: PolicyModeUpdatePlan;
  readonly cfgPath: string;
}

export async function writeConfigFiles(
  ctx: InstallContext,
  snapshot: SnapshotResult,
): Promise<PolicyUpdateResult | null> {
  const { installPlatform, args } = ctx;
  const journal = snapshot.mutationJournal;

  const pkgOp = await mergePackageJson(snapshot.pkgPath, PACKAGE_VERSION());
  ctx.ops.push(pkgOp);
  if (pkgOp.action !== 'skipped') {
    journal.record(findPreState(snapshot.preStateEntries, snapshot.pkgPath));
  }

  if (installPlatform !== 'opencode') {
    return await writeNonOpencodeConfig(ctx, snapshot);
  }
  if (!existsSync(snapshot.cfgPath)) {
    await writeNewOpencodeConfig(ctx, snapshot);
    return null;
  }
  if (args.force) {
    return await mergeExistingOpencodeConfig(ctx, snapshot);
  }
  return null;
}

export function emitPolicyUpdateNotice(
  ctx: InstallContext,
  update: PolicyUpdateResult | null,
): void {
  if (update !== null) recordPolicyUpdateNotice(ctx, update.plan, update.cfgPath);
}

function recordPolicyUpdateNotice(
  ctx: InstallContext,
  plan: PolicyModeUpdatePlan,
  cfgPath: string,
): void {
  if (!plan.changed) return;
  ctx.notices.push({
    kind: 'status',
    message:
      `Policy mode changed: ${plan.previousMode} -> ${plan.nextMode}` +
      (plan.downgradeAuthorized ? ' (explicitly authorized downgrade)' : ''),
  });
  getAdapterLogger().info('cli', 'policy mode updated', {
    path: cfgPath,
    from: plan.previousMode,
    to: plan.nextMode,
    classification: plan.classification,
    downgradeAuthorized: plan.downgradeAuthorized,
  });
}

async function updateExistingNonOpencodeConfig(
  ctx: InstallContext,
  snapshot: SnapshotResult,
): Promise<PolicyUpdateResult | null> {
  const raw = await readFile(snapshot.cfgPath, 'utf-8');
  const existingRaw = parseExistingFlowGuardConfig(raw, snapshot.cfgPath);
  const parsed = FlowGuardConfigSchema.safeParse(existingRaw);
  if (!parsed.success) {
    throw new CliInstallError(
      'NON_OPENCODE_CONFIG_INVALID',
      `Existing FlowGuard config at ${snapshot.cfgPath} is invalid (${formatFlowGuardConfigIssues(parsed.error)}).`,
    );
  }
  const plan = await planPolicyModeUpdate(ctx.args, parsed.data);
  if (!plan.changed) {
    ctx.ops.push({
      path: snapshot.cfgPath,
      action: 'skipped',
      reason: 'existing policy mode preserved',
    });
    return null;
  }
  const priorPolicy = existingRaw['policy'];
  const policy =
    typeof priorPolicy === 'object' && priorPolicy !== null
      ? { ...(priorPolicy as Record<string, unknown>), defaultMode: plan.nextMode }
      : { defaultMode: plan.nextMode };
  const updated = { ...existingRaw, policy };
  const validated = FlowGuardConfigSchema.safeParse(updated);
  if (!validated.success) {
    throw new CliInstallError(
      'NON_OPENCODE_CONFIG_INVALID',
      `Updated FlowGuard config for ${snapshot.cfgPath} would be invalid (${formatFlowGuardConfigIssues(validated.error)}).`,
    );
  }
  await writeFile(snapshot.cfgPath, JSON.stringify(updated, null, 2) + '\n', 'utf-8');
  ctx.ops.push({
    path: snapshot.cfgPath,
    action: 'merged',
    reason: `policy mode updated: ${plan.previousMode} -> ${plan.nextMode}`,
  });
  snapshot.mutationJournal.record(findPreState(snapshot.preStateEntries, snapshot.cfgPath));
  return { plan, cfgPath: snapshot.cfgPath };
}

async function writeNonOpencodeConfig(
  ctx: InstallContext,
  snapshot: SnapshotResult,
): Promise<PolicyUpdateResult | null> {
  const config = {
    ...DEFAULT_CONFIG,
    policy: { ...DEFAULT_CONFIG.policy, defaultMode: ctx.args.policyMode },
  };
  await ensureDirTracked(dirname(snapshot.cfgPath), snapshot.mutationJournal);
  if (existsSync(snapshot.cfgPath)) {
    if (!ctx.args.force) {
      throw new CliInstallError(
        'NON_OPENCODE_CONFIG_EXISTS',
        `FlowGuard config already exists at ${snapshot.cfgPath}; rerun with --force to update it or uninstall first.`,
      );
    }
    return await updateExistingNonOpencodeConfig(ctx, snapshot);
  }
  try {
    await writeFile(snapshot.cfgPath, JSON.stringify(config, null, 2) + '\n', {
      encoding: 'utf-8',
      flag: 'wx',
    });
  } catch (err) {
    if (!(err instanceof Error && 'code' in err && err.code === 'EEXIST')) throw err;
    if (!ctx.args.force) {
      throw new CliInstallError(
        'NON_OPENCODE_CONFIG_EXISTS',
        `FlowGuard config already exists at ${snapshot.cfgPath}; rerun with --force to update it or uninstall first.`,
      );
    }
    return await updateExistingNonOpencodeConfig(ctx, snapshot);
  }
  ctx.ops.push({ path: snapshot.cfgPath, action: 'written' });
  snapshot.mutationJournal.record(findPreState(snapshot.preStateEntries, snapshot.cfgPath));
  return null;
}

async function writeNewOpencodeConfig(
  ctx: InstallContext,
  snapshot: SnapshotResult,
): Promise<void> {
  const config = {
    ...DEFAULT_CONFIG,
    policy: { ...DEFAULT_CONFIG.policy, defaultMode: ctx.args.policyMode },
  };
  if (ctx.args.installScope === 'global') {
    await writeGlobalConfig(config);
  } else {
    await writeRepoConfig(resolve('.'), config);
  }
  if (!existsSync(snapshot.cfgPath)) {
    throw new InstallError(
      'TARBALL_CHECKSUMS_UNREADABLE',
      `CONFIG_WRITE_FAILED: config is required but missing at ${snapshot.cfgPath}`,
    );
  }
  ctx.ops.push({ path: snapshot.cfgPath, action: 'written' });
  snapshot.mutationJournal.record(findPreState(snapshot.preStateEntries, snapshot.cfgPath));
}

async function mergeExistingOpencodeConfig(
  ctx: InstallContext,
  snapshot: SnapshotResult,
): Promise<PolicyUpdateResult | null> {
  const existing = await readConfig(ctx.args.installScope === 'repo' ? resolve('.') : undefined);
  const plan = await planPolicyModeUpdate(ctx.args, existing);
  if (!plan.changed) {
    ctx.ops.push({
      path: snapshot.cfgPath,
      action: 'skipped',
      reason: 'existing policy mode preserved',
    });
    return null;
  }
  existing.policy.defaultMode = plan.nextMode;
  if (ctx.args.installScope === 'global') {
    await writeGlobalConfig(existing);
  } else {
    await writeRepoConfig(resolve('.'), existing);
  }
  ctx.ops.push({
    path: snapshot.cfgPath,
    action: 'merged',
    reason: `policy mode updated: ${plan.previousMode} -> ${plan.nextMode}`,
  });
  snapshot.mutationJournal.record(findPreState(snapshot.preStateEntries, snapshot.cfgPath));
  return { plan, cfgPath: snapshot.cfgPath };
}
