/**
 * @module cli/install-preview.test
 * @description Zero-side-effect contract for `flowguard install --dry-run`.
 *
 * @test-policy HAPPY, BAD, EDGE
 */

import { describe, it, expect, vi } from 'vitest';
import { existsSync, type Dirent } from 'node:fs';
import { chmod, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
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
    let children: Dirent[];
    try {
      children = await readdir(current, { withFileTypes: true });
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return;
      throw error;
    }
    for (const child of children.sort((a, b) => a.name.localeCompare(b.name))) {
      const childPath = path.join(current, child.name);
      if (child.isDirectory()) {
        await visit(childPath);
        continue;
      }
      const bytes = await readFile(childPath);
      entries.push(`${childPath}:${bytes.length}:${bytes.toString('base64')}`);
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
    expect(
      result.notices?.some((notice) => notice.message.includes('Artifact integrity: VERIFIED;')),
    ).toBe(true);
    expect(
      result.notices?.some((notice) =>
        notice.message.includes('New configuration would set policy mode:'),
      ),
    ).toBe(true);
    expect(
      result.notices?.some((notice) => notice.message.includes('Policy mode preserved:')),
    ).toBe(false);
    expect(
      result.notices?.some(
        (notice) =>
          notice.message.includes('configuration') && notice.message.includes('would be written'),
      ),
    ).toBe(true);
    expect(result.notices?.some((notice) => notice.message.includes('To apply this plan'))).toBe(
      true,
    );
    if (result.notices) {
      const { formatResult } = await import('./install-output.js');
      const rendered = formatResult(result);
      expect(rendered).toContain('Installation preview (dry-run; no changes made)');
      expect(rendered).toContain(`Target: ${result.target}`);
      expect(rendered).toContain('Artifact integrity: VERIFIED;');
    }
    expect(await treeFingerprint(tmpDir)).toEqual(before);
    expect(existsSync(path.join(tmpDir, '.opencode'))).toBe(false);
    expect(existsSync(path.join(tmpDir, '.install.lock'))).toBe(false);
  });

  it.each([
    ['malformed JSON', '{ not valid json }'],
    ['JSON null', 'null'],
    ['JSON string', '"text"'],
    ['JSON number', '42'],
    ['JSON array root', '[]'],
    ['null dependencies shape', '{"dependencies":null}'],
    ['invalid dependencies shape', '{"dependencies":[]}'],
  ])(
    'plans an explicit backup-backed package.json overwrite for %s without mutating',
    async (_name, content) => {
      const tarball = await createMockTarball();
      const pkgDir = path.join(tmpDir, '.opencode');
      const pkgPath = path.join(pkgDir, 'package.json');
      await mkdir(pkgDir, { recursive: true });
      await writeFile(pkgPath, content, 'utf-8');
      const before = await treeFingerprint(tmpDir);
      const result = await install(
        repoArgs({
          coreTarball: tarball,
          dryRun: true,
          policyMode: 'team',
          policyModeExplicit: true,
        }),
      );
      expect(result.errors).toEqual([]);
      const pkgOp = result.ops.find((op) =>
        op.path.endsWith(path.join('.opencode', 'package.json')),
      );
      expect(pkgOp?.action).toBe('planned');
      expect(pkgOp?.reason).toContain('would overwrite malformed package.json');
      expect(pkgOp?.reason).toContain('.flowguard-backup-');
      expect(await treeFingerprint(tmpDir)).toEqual(before);
    },
  );

  it('keeps the merge preview for a valid package.json object without mutating', async () => {
    const tarball = await createMockTarball();
    const pkgDir = path.join(tmpDir, '.opencode');
    const pkgPath = path.join(pkgDir, 'package.json');
    await mkdir(pkgDir, { recursive: true });
    await writeFile(pkgPath, '{"name":"demo","dependencies":{}}', 'utf-8');
    const before = await treeFingerprint(tmpDir);
    const result = await install(
      repoArgs({
        coreTarball: tarball,
        dryRun: true,
        policyMode: 'team',
        policyModeExplicit: true,
      }),
    );
    expect(result.errors).toEqual([]);
    const pkgOp = result.ops.find((op) => op.path.endsWith(path.join('.opencode', 'package.json')));
    expect(pkgOp?.action).toBe('planned');
    expect(pkgOp?.reason).toBe('dry-run: would merge package.json');
    expect(await treeFingerprint(tmpDir)).toEqual(before);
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

  it('truthfully reports explicitly skipped tarball integrity and never calls it verified', async () => {
    const tarball = await createMockTarball();
    const before = await treeFingerprint(tmpDir);
    const result = await install(
      repoArgs({
        coreTarball: tarball,
        dryRun: true,
        allowUnverifiedTarball: true,
      }),
    );
    expect(result.errors).toEqual([]);
    expect(result.warnings.join('\n')).toContain('explicitly skipped');
    expect(
      result.notices?.some((notice) =>
        notice.message.includes(
          'Artifact integrity: NOT VERIFIED (explicitly skipped via --allow-unverified-tarball)',
        ),
      ),
    ).toBe(true);
    expect(
      result.notices?.some((notice) => notice.message.includes('Artifact integrity: VERIFIED')),
    ).toBe(false);
    const vendorOp = result.ops.find((op) =>
      op.path.includes(path.join('vendor', path.basename(tarball))),
    );
    expect(vendorOp?.reason).toContain('integrity NOT VERIFIED');
    expect(vendorOp?.reason).not.toContain('copy verified');
    const { formatResult } = await import('./install-output.js');
    const rendered = formatResult(result);
    expect(rendered).not.toContain('Verified artifact:');
    expect(rendered).not.toContain('would copy verified core tarball');
    expect(rendered).toContain('explicitly skipped via --allow-unverified-tarball');
    expect(await treeFingerprint(tmpDir)).toEqual(before);
  });

  it('reports preserved and changed policies distinctly from a new configuration', async () => {
    const tarball = await createMockTarball();
    await writeRepoConfig(tmpDir, DEFAULT_CONFIG);
    const preserved = await install(
      repoArgs({
        coreTarball: tarball,
        dryRun: true,
        force: true,
        policyMode: 'team',
        policyModeExplicit: false,
      }),
    );
    expect(preserved.errors).toEqual([]);
    expect(
      preserved.notices?.some((notice) =>
        notice.message.includes(
          `Policy mode preserved: ${DEFAULT_CONFIG.policy.defaultMode ?? 'team'}`,
        ),
      ),
    ).toBe(true);
    expect(
      preserved.notices?.some((notice) =>
        notice.message.includes('New configuration would set policy mode:'),
      ),
    ).toBe(false);

    const changed = await install(
      repoArgs({
        coreTarball: tarball,
        dryRun: true,
        force: true,
        policyMode: 'regulated',
        policyModeExplicit: true,
      }),
    );
    expect(changed.errors).toEqual([]);
    expect(
      changed.notices?.some((notice) => notice.message.includes('Policy mode would change:')),
    ).toBe(true);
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

  it.each([
    { platform: 'opencode' as const, configDirParts: ['.opencode'] },
    { platform: 'claude-code' as const, configDirParts: ['.claude'] },
    { platform: 'codex' as const, configDirParts: ['.agents', 'plugins', 'flowguard'] },
  ])(
    'reports recovery before ALREADY_INSTALLED with a complete host-specific command for existing $platform config',
    async ({ platform, configDirParts }) => {
      const tarball = await createMockTarball();
      const configDir = path.join(process.cwd(), ...configDirParts);
      await mkdir(configDir, { recursive: true });
      await writeFile(
        path.join(configDir, 'flowguard.json'),
        JSON.stringify({
          ...DEFAULT_CONFIG,
          policy: { ...DEFAULT_CONFIG.policy, defaultMode: 'regulated' },
        }),
        'utf-8',
      );
      const pending = await writePendingJournal(configDir);
      const before = await treeFingerprint(tmpDir);
      const result = await install(
        repoArgs({ coreTarball: tarball, installPlatform: platform, dryRun: true }),
      );
      expect(
        result.errorDetails?.some((detail) => detail.code === 'TRANSACTION_RECOVERY_REQUIRED'),
      ).toBe(true);
      const message = result.errors.join('\n');
      expect(message).toContain(
        `npx --package FLOWGUARD_INSTALLER_ARTIFACT flowguard install --host ${platform} --install-scope repo --core-tarball ${tarball}`,
      );
      expect(message).toContain('--policy-mode solo');
      expect(message).not.toMatch(/flowguard install[^\n→(.]*--force/);
      expect(message).toContain('without --dry-run');
      expect(message).toContain('no mutation occurred');
      expect(message).toContain('Add --force explicitly only if you intend to replace');
      expect(message).toContain('only the target artifact');
      expect(result.ops).toEqual([]);
      expect(existsSync(pending.journalPath)).toBe(true);
      expect(existsSync(pending.stagingRoot)).toBe(true);
      expect(await treeFingerprint(tmpDir)).toEqual(before);
    },
  );
});
