/**
 * @module cli/install-preview.test
 * @description Zero-side-effect contract for `flowguard install --dry-run`.
 *
 * @test-policy HAPPY, BAD, EDGE
 */

import { describe, it, expect, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { chmod, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { install } from './install-command.js';
import { writeRepoConfig } from '../adapters/persistence-config.js';
import { DEFAULT_CONFIG } from '../config/flowguard-config.js';
import { TransactionPhase } from './install-transaction-journal.js';
import {
  createMockTarball,
  repoArgs,
  setupCliTestEnvironment,
  tmpDir,
} from './install-test-helpers.test.js';

vi.mock('node:child_process', () => ({
  execFileSync: vi.fn(() => {
    throw new Error('dry-run must not execute package managers or host commands');
  }),
  execSync: vi.fn(() => {
    throw new Error('dry-run must not execute package managers or host commands');
  }),
}));

setupCliTestEnvironment();

async function treeFingerprint(root: string): Promise<string[]> {
  const entries: string[] = [];
  async function visit(current: string): Promise<void> {
    if (!existsSync(current)) return;
    const info = await stat(current);
    if (!info.isDirectory()) {
      entries.push(`${current}:${info.size}:${(await readFile(current)).toString('base64')}`);
      return;
    }
    const children = await readdir(current, { withFileTypes: true });
    for (const child of children.sort((a, b) => a.name.localeCompare(b.name))) {
      await visit(path.join(current, child.name));
    }
  }
  await visit(root);
  return entries;
}

async function writePendingJournal(configDir: string) {
  const transactionId = 'recovery-test';
  const transaction = {
    transactionId,
    phase: TransactionPhase.StagingActive,
    configTargetDir: configDir,
    liveModulesPath: path.join(configDir, 'node_modules'),
    stagingRoot: path.join(configDir, `node_modules.install.${transactionId}`),
    stagingModules: path.join(configDir, `node_modules.install.${transactionId}`, 'node_modules'),
    savedPath: null,
    failedPath: null,
    hadOriginal: false,
    liveWasIsolated: false,
    journalPath: path.join(configDir, `.flowguard-dependency-transaction.${transactionId}.json`),
    vendorTarballPath: path.join(configDir, 'flowguard-core.tgz'),
    startedAt: new Date().toISOString(),
  };
  await mkdir(transaction.stagingRoot, { recursive: true });
  await writeFile(path.join(transaction.stagingRoot, 'staged'), 'pending', 'utf-8');
  await writeFile(transaction.journalPath, JSON.stringify(transaction), 'utf-8');
  return transaction;
}

describe('install --dry-run', () => {
  it('plans a fresh repo install without creating files, config, or the lock', async () => {
    const tarball = await createMockTarball();
    const before = await treeFingerprint(tmpDir);
    const result = await install(
      repoArgs({
        coreTarball: tarball,
        dryRun: true,
        policyMode: 'regulated',
        policyModeExplicit: true,
      }),
    );
    expect(result.errors).toEqual([]);
    expect(result.ops.length).toBeGreaterThan(0);
    expect(result.ops.every((op) => op.action === 'planned')).toBe(true);
    expect(result.notices?.some((notice) => notice.message.includes('Dry-run complete'))).toBe(
      true,
    );
    expect(await treeFingerprint(tmpDir)).toEqual(before);
    expect(existsSync(path.join(tmpDir, '.opencode'))).toBe(false);
    expect(existsSync(path.join(tmpDir, '.install.lock'))).toBe(false);
  });

  it('reports a rejected downgrade without changing existing configuration', async () => {
    const tarball = await createMockTarball();
    const config = {
      ...DEFAULT_CONFIG,
      policy: { ...DEFAULT_CONFIG.policy, defaultMode: 'regulated' as const },
    };
    await writeRepoConfig(tmpDir, config);
    const configPath = path.join(tmpDir, '.opencode', 'flowguard.json');
    const beforeBytes = await readFile(configPath, 'utf-8');
    const before = await treeFingerprint(tmpDir);
    const result = await install(
      repoArgs({
        coreTarball: tarball,
        dryRun: true,
        force: true,
        policyMode: 'team',
        policyModeExplicit: true,
      }),
    );
    expect(result.errors.length).toBeGreaterThan(0);
    expect(
      result.errorDetails?.some(
        (detail) => detail.code === 'POLICY_DOWNGRADE_REQUIRES_AUTHORIZATION',
      ),
    ).toBe(true);
    expect(await readFile(configPath, 'utf-8')).toBe(beforeBytes);
    expect(await treeFingerprint(tmpDir)).toEqual(before);
  });

  it('previews an explicitly authorized policy downgrade without writing it', async () => {
    const tarball = await createMockTarball();
    const config = {
      ...DEFAULT_CONFIG,
      policy: { ...DEFAULT_CONFIG.policy, defaultMode: 'regulated' as const },
    };
    await writeRepoConfig(tmpDir, config);
    const configPath = path.join(tmpDir, '.opencode', 'flowguard.json');
    const beforeBytes = await readFile(configPath, 'utf-8');
    const before = await treeFingerprint(tmpDir);
    const result = await install(
      repoArgs({
        coreTarball: tarball,
        dryRun: true,
        force: true,
        policyMode: 'team',
        policyModeExplicit: true,
        allowPolicyDowngrade: true,
      }),
    );
    expect(result.errors).toEqual([]);
    expect(result.notices?.some((notice) => notice.message.includes('regulated -> team'))).toBe(
      true,
    );
    expect(await readFile(configPath, 'utf-8')).toBe(beforeBytes);
    expect(await treeFingerprint(tmpDir)).toEqual(before);
  });

  it('works on a read-only target without probing writability', async () => {
    const tarball = await createMockTarball();
    const before = await treeFingerprint(tmpDir);
    await chmod(tmpDir, 0o555);
    try {
      const result = await install(
        repoArgs({
          coreTarball: tarball,
          dryRun: true,
          policyMode: 'team',
          policyModeExplicit: true,
        }),
      );
      expect(result.errors).toEqual([]);
      expect(result.ops.every((op) => op.action === 'planned')).toBe(true);
    } finally {
      await chmod(tmpDir, 0o755);
    }
    expect(await treeFingerprint(tmpDir)).toEqual(before);
  });

  it('fails preview on pending transaction state without mutating or recovering it', async () => {
    const tarball = await createMockTarball();
    const configDir = path.join(tmpDir, '.opencode');
    const orphan = path.join(configDir, 'node_modules.install.orphan');
    await mkdir(orphan, { recursive: true });
    const before = await treeFingerprint(tmpDir);
    const result = await install(repoArgs({ coreTarball: tarball, dryRun: true }));
    expect(result.errorDetails?.some((e) => e.code === 'TRANSACTION_ORPHANED_ARTIFACTS')).toBe(
      true,
    );
    expect(result.ops).toEqual([]);
    expect(existsSync(orphan)).toBe(true);
    expect(await treeFingerprint(tmpDir)).toEqual(before);
  });

  it('fails preview on a customer-owned mandate instead of planning an overwrite', async () => {
    const tarball = await createMockTarball();
    const configDir = path.join(tmpDir, '.opencode');
    await mkdir(configDir, { recursive: true });
    const mandates = path.join(configDir, 'flowguard-mandates.md');
    await writeFile(mandates, '# customer content\n', 'utf-8');
    const before = await treeFingerprint(tmpDir);
    const result = await install(repoArgs({ coreTarball: tarball, dryRun: true }));
    expect(result.errorDetails?.some((e) => e.code === 'MANAGED_ARTIFACT_CONFLICT')).toBe(true);
    expect(result.ops).toEqual([]);
    expect(await readFile(mandates, 'utf-8')).toBe('# customer content\n');
    expect(await treeFingerprint(tmpDir)).toEqual(before);
  });

  it('fails preview on a conflicting native plugin path', async () => {
    const tarball = await createMockTarball();
    const pluginDir = path.join(tmpDir, '.opencode', 'plugins', 'flowguard');
    await mkdir(pluginDir, { recursive: true });
    const plugin = path.join(pluginDir, 'index.ts');
    await writeFile(plugin, '// customer plugin\n', 'utf-8');
    const before = await treeFingerprint(tmpDir);
    const result = await install(repoArgs({ coreTarball: tarball, dryRun: true }));
    expect(result.errorDetails?.some((e) => e.code === 'MANAGED_ARTIFACT_CONFLICT')).toBe(true);
    expect(result.ops).toEqual([]);
    expect(await readFile(plugin, 'utf-8')).toBe('// customer plugin\n');
    expect(await treeFingerprint(tmpDir)).toEqual(before);
  });

  it('fails preview on a partial non-OpenCode plugin tree like the real install path', async () => {
    const tarball = await createMockTarball();
    const pluginDir = path.join(tmpDir, '.claude', 'flowguard-plugin', '.claude-plugin');
    await mkdir(pluginDir, { recursive: true });
    await writeFile(path.join(pluginDir, 'plugin.json'), '{"name":"foreign"}', 'utf-8');
    const before = await treeFingerprint(tmpDir);
    const result = await install(
      repoArgs({ coreTarball: tarball, installPlatform: 'claude-code', dryRun: true }),
    );
    expect(result.errorDetails?.some((e) => e.code === 'MANAGED_ARTIFACT_CONFLICT')).toBe(true);
    expect(result.ops).toEqual([]);
    expect(existsSync(path.join(tmpDir, '.claude', 'flowguard.json'))).toBe(false);
    expect(await treeFingerprint(tmpDir)).toEqual(before);
  });

  it('reports recovery before ALREADY_INSTALLED with a complete command for existing config', async () => {
    const tarball = await createMockTarball();
    await writeRepoConfig(tmpDir, {
      ...DEFAULT_CONFIG,
      policy: { ...DEFAULT_CONFIG.policy, defaultMode: 'regulated' as const },
    });
    const configDir = path.join(process.cwd(), '.opencode');
    const pending = await writePendingJournal(configDir);
    const before = await treeFingerprint(tmpDir);
    const result = await install(repoArgs({ coreTarball: tarball, dryRun: true }));
    expect(
      result.errorDetails?.some((detail) => detail.code === 'TRANSACTION_RECOVERY_REQUIRED'),
    ).toBe(true);
    const message = result.errors.join('\n');
    expect(message).toContain('--install-scope repo');
    expect(message).toContain('--core-tarball <path>');
    expect(message).toContain('--force');
    expect(result.ops).toEqual([]);
    expect(existsSync(pending.journalPath)).toBe(true);
    expect(existsSync(pending.stagingRoot)).toBe(true);
    expect(await treeFingerprint(tmpDir)).toEqual(before);
  });
});
