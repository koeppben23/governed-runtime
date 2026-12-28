/**
 * @module cli/install-config
 * @description Config and package.json persistence step for the FlowGuard installer.
 *
 * Extracted from install-steps.ts to keep the module under the 650 LOC budget.
 * Applies the policy plan computed by the shared read-only preflight before any
 * artifact or package mutation.
 *
 * @version v2
 */

import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { writeGlobalConfig, writeRepoConfig } from '../adapters/persistence-config.js';
import { FlowGuardConfigSchema, formatFlowGuardConfigIssues } from '../config/flowguard-config.js';
import { getAdapterLogger } from '../logging/adapter-logger.js';
import { CliInstallError } from './errors.js';
import { InstallError } from './install-helpers.js';
import type { RollbackEntry } from './install-helpers-rollback.js';
import { mergePackageJson, parseExistingFlowGuardConfig } from './install-json.js';
import type { InstallPolicyPlan } from './install-policy.js';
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
  readonly plan: InstallPolicyPlan;
  readonly cfgPath: string;
}

export async function writeConfigFiles(
  ctx: InstallContext,
  snapshot: SnapshotResult,
  policyPlan: InstallPolicyPlan,
): Promise<PolicyUpdateResult | null> {
  const journal = snapshot.mutationJournal;

  const pkgOp = await mergePackageJson(snapshot.pkgPath, PACKAGE_VERSION());
  ctx.ops.push(pkgOp);
  if (pkgOp.action !== 'skipped') {
    journal.record(findPreState(snapshot.preStateEntries, snapshot.pkgPath));
  }

  await applyPolicyConfig(ctx, snapshot, policyPlan);
  return policyPlan.changed ? { plan: policyPlan, cfgPath: snapshot.cfgPath } : null;
}

async function applyPolicyConfig(
  ctx: InstallContext,
  snapshot: SnapshotResult,
  policyPlan: InstallPolicyPlan,
): Promise<void> {
  if (policyPlan.configAction === 'preserve') {
    ctx.ops.push({
      path: snapshot.cfgPath,
      action: 'skipped',
      reason: 'existing policy mode preserved',
    });
    return;
  }
  if (ctx.installPlatform !== 'opencode') {
    if (policyPlan.configAction === 'write') {
      await writeNewNonOpencodeConfig(ctx, snapshot, policyPlan);
    } else {
      await mergeNonOpencodeConfig(ctx, snapshot, policyPlan);
    }
    return;
  }
  if (policyPlan.configAction === 'write') {
    await writeNewOpencodeConfig(ctx, snapshot, policyPlan);
  } else {
    await mergeExistingOpencodeConfig(ctx, snapshot, policyPlan);
  }
}

export function emitPolicyUpdateNotice(
  ctx: InstallContext,
  update: PolicyUpdateResult | null,
): void {
  if (update !== null) recordPolicyUpdateNotice(ctx, update.plan, update.cfgPath);
}

function recordPolicyUpdateNotice(
  ctx: InstallContext,
  plan: InstallPolicyPlan,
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

async function writeNewNonOpencodeConfig(
  ctx: InstallContext,
  snapshot: SnapshotResult,
  policyPlan: InstallPolicyPlan,
): Promise<void> {
  await ensureDirTracked(dirname(snapshot.cfgPath), snapshot.mutationJournal);
  try {
    await writeFile(snapshot.cfgPath, JSON.stringify(policyPlan.nextConfig, null, 2) + '\n', {
      encoding: 'utf-8',
      flag: 'wx',
    });
  } catch (err) {
    if (err instanceof Error && 'code' in err && err.code === 'EEXIST') {
      throw new CliInstallError(
        'NON_OPENCODE_CONFIG_EXISTS',
        `FlowGuard config already exists at ${snapshot.cfgPath}; rerun with --force to update it or uninstall first.`,
      );
    }
    throw err;
  }
  ctx.ops.push({ path: snapshot.cfgPath, action: 'written' });
  snapshot.mutationJournal.record(findPreState(snapshot.preStateEntries, snapshot.cfgPath));
}

async function mergeNonOpencodeConfig(
  ctx: InstallContext,
  snapshot: SnapshotResult,
  policyPlan: InstallPolicyPlan,
): Promise<void> {
  const raw = await readFile(snapshot.cfgPath, 'utf-8');
  const existingRaw = parseExistingFlowGuardConfig(raw, snapshot.cfgPath);
  const priorPolicy = existingRaw['policy'];
  const policy =
    typeof priorPolicy === 'object' && priorPolicy !== null
      ? { ...(priorPolicy as Record<string, unknown>), defaultMode: policyPlan.nextMode }
      : { defaultMode: policyPlan.nextMode };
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
    reason: `policy mode updated: ${policyPlan.previousMode} -> ${policyPlan.nextMode}`,
  });
  snapshot.mutationJournal.record(findPreState(snapshot.preStateEntries, snapshot.cfgPath));
}

async function writeNewOpencodeConfig(
  ctx: InstallContext,
  snapshot: SnapshotResult,
  policyPlan: InstallPolicyPlan,
): Promise<void> {
  if (ctx.args.installScope === 'global') {
    await writeGlobalConfig(policyPlan.nextConfig);
  } else {
    await writeRepoConfig(resolve('.'), policyPlan.nextConfig);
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
  policyPlan: InstallPolicyPlan,
): Promise<void> {
  if (ctx.args.installScope === 'global') {
    await writeGlobalConfig(policyPlan.nextConfig);
  } else {
    await writeRepoConfig(resolve('.'), policyPlan.nextConfig);
  }
  ctx.ops.push({
    path: snapshot.cfgPath,
    action: 'merged',
    reason: `policy mode updated: ${policyPlan.previousMode} -> ${policyPlan.nextMode}`,
  });
  snapshot.mutationJournal.record(findPreState(snapshot.preStateEntries, snapshot.cfgPath));
}
