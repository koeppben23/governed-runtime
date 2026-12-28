/**
 * @module cli/install-preview.test
 * @description Zero-side-effect contract for `flowguard install --dry-run`.
 *
 * @test-policy HAPPY, BAD, EDGE
 */

import { describe, it, expect, vi } from 'vitest';
import { existsSync } from 'node:fs';
import { chmod, readdir, readFile, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { install } from './install-command.js';
import { writeRepoConfig } from '../adapters/persistence-config.js';
import { DEFAULT_CONFIG } from '../config/flowguard-config.js';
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
});
