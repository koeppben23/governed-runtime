/**
 * @module cli/install-policy-install.test
 * @description Installer policy preservation and downgrade-protection tests.
 * @test-policy HAPPY, BAD, CORNER, EDGE
 */

import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import { DEFAULT_CONFIG } from '../config/flowguard-config.js';
import { writeGlobalConfig, writeRepoConfig } from '../adapters/persistence-config.js';
import { install, resolveTarget } from './install.js';
import { TransactionPhase } from './install-transaction-journal.js';
import { withTestEnv } from '../integration/test-helpers.js';
import {
  tmpDir,
  repoArgs,
  globalArgs,
  createMockTarball,
  setupCliTestEnvironment,
} from './install-test-helpers.test.js';

vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>();
  const mockImpl = (
    cmd: string,
    args?: string[] | { cwd?: string; stdio?: unknown; timeout?: number },
    opts?: { cwd?: string; stdio?: unknown; timeout?: number },
  ) => {
    const isVersion =
      typeof cmd === 'string' &&
      (cmd.includes('--version') || (Array.isArray(args) && args[0] === '--version'));
    if (isVersion) return Buffer.from('1.0.0\n');
    const cwd =
      (typeof opts === 'object' && opts?.cwd) ||
      (typeof args === 'object' && !Array.isArray(args) && args?.cwd);
    if (cwd) {
      const corePath = path.join(cwd, 'node_modules', '@flowguard', 'core');
      mkdirSync(corePath, { recursive: true });
      return Buffer.from('');
    }
    return Buffer.from('');
  };
  const execSync = vi.fn(mockImpl);
  const execFileSync = vi.fn(
    (
      command: string,
      args: string[],
      options?: { cwd?: string; stdio?: unknown; timeout?: number },
    ) => execSync(`${command} ${args.join(' ')}`, options),
  );
  return {
    ...original,
    execFileSync,
    execSync,
  };
});

setupCliTestEnvironment();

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
  await fs.mkdir(transaction.stagingRoot, { recursive: true });
  await fs.writeFile(path.join(transaction.stagingRoot, 'staged'), 'pending', 'utf-8');
  await fs.writeFile(transaction.journalPath, JSON.stringify(transaction), 'utf-8');
  return transaction;
}

describe('cli/install policy protection', () => {
  describe('HAPPY', () => {
    it('re-install with --force and no explicit policy mode preserves a stronger existing mode', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball, policyMode: 'regulated' }));
      await install(
        repoArgs({
          coreTarball: tarball,
          policyMode: 'solo',
          policyModeExplicit: false,
          force: true,
        }),
      );
      const { readConfig } = await import('../adapters/persistence-config.js');
      expect((await readConfig(tmpDir)).policy.defaultMode).toBe('regulated');
    });

    it('rejects an unauthorized downgrade with --force before any installation mutation', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball, policyMode: 'regulated' }));
      const configPath = path.join(tmpDir, '.opencode', 'flowguard.json');
      const packagePath = path.join(tmpDir, '.opencode', 'package.json');
      const mandatesPath = path.join(tmpDir, '.opencode', 'flowguard-mandates.md');
      const configBefore = await fs.readFile(configPath, 'utf-8');
      const packageBefore = await fs.readFile(packagePath, 'utf-8');
      const mandatesBefore = await fs.readFile(mandatesPath, 'utf-8');
      const result = await install(
        repoArgs({
          coreTarball: tarball,
          policyMode: 'team',
          policyModeExplicit: true,
          force: true,
        }),
      );
      expect(result.errors.length).toBeGreaterThan(0);
      expect(
        result.errorDetails?.some((e) => e.code === 'POLICY_DOWNGRADE_REQUIRES_AUTHORIZATION'),
      ).toBe(true);
      expect(result.ops).toEqual([]);
      expect(existsSync(path.join(tmpDir, '.install.lock'))).toBe(false);
      expect(await fs.readFile(configPath, 'utf-8')).toBe(configBefore);
      expect(await fs.readFile(packagePath, 'utf-8')).toBe(packageBefore);
      expect(await fs.readFile(mandatesPath, 'utf-8')).toBe(mandatesBefore);
      const { readConfig } = await import('../adapters/persistence-config.js');
      expect((await readConfig(tmpDir)).policy.defaultMode).toBe('regulated');
    });

    it('allows an explicitly authorized downgrade and records the change notice', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball, policyMode: 'regulated' }));
      const result = await install(
        repoArgs({
          coreTarball: tarball,
          policyMode: 'team',
          policyModeExplicit: true,
          allowPolicyDowngrade: true,
          force: true,
        }),
      );
      expect(result.errors).toEqual([]);
      expect(result.notices?.some((n) => n.message.includes('regulated -> team'))).toBe(true);
      const { readConfig } = await import('../adapters/persistence-config.js');
      expect((await readConfig(tmpDir)).policy.defaultMode).toBe('team');
    });

    it('treats incomparable protection changes conservatively and requires authorization', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball, policyMode: 'team' }));
      const result = await install(
        repoArgs({
          coreTarball: tarball,
          policyMode: 'team-ci',
          policyModeExplicit: true,
          force: true,
        }),
      );
      expect(result.errors.length).toBeGreaterThan(0);
      expect(
        result.errorDetails?.some((e) => e.code === 'POLICY_DOWNGRADE_REQUIRES_AUTHORIZATION'),
      ).toBe(true);
      const { readConfig } = await import('../adapters/persistence-config.js');
      expect((await readConfig(tmpDir)).policy.defaultMode).toBe('team');
    });

    it('rejects an explicit policy choice below central minimum even when unchanged', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball, policyMode: 'solo' }));
      const centralPolicy = path.join(tmpDir, 'central-policy.json');
      await fs.writeFile(
        centralPolicy,
        JSON.stringify({ schemaVersion: 'v1', minimumMode: 'regulated' }),
        'utf-8',
      );
      const restore = withTestEnv({ FLOWGUARD_POLICY_PATH: centralPolicy });
      try {
        const result = await install(
          repoArgs({
            coreTarball: tarball,
            policyMode: 'solo',
            policyModeExplicit: true,
            allowPolicyDowngrade: true,
            force: true,
          }),
        );
        expect(result.errors.length).toBeGreaterThan(0);
        expect(result.errorDetails?.some((e) => e.code === 'POLICY_BELOW_CENTRAL_MINIMUM')).toBe(
          true,
        );
        const { readConfig } = await import('../adapters/persistence-config.js');
        expect((await readConfig(tmpDir)).policy.defaultMode).toBe('solo');
      } finally {
        restore();
      }
    });

    it('rejects downgrade below a central minimum even with --allow-policy-downgrade', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball, policyMode: 'regulated' }));
      const centralPolicy = path.join(tmpDir, 'central-policy.json');
      await fs.writeFile(
        centralPolicy,
        JSON.stringify({ schemaVersion: 'v1', minimumMode: 'regulated' }),
        'utf-8',
      );
      const restore = withTestEnv({ FLOWGUARD_POLICY_PATH: centralPolicy });
      try {
        const result = await install(
          repoArgs({
            coreTarball: tarball,
            policyMode: 'team',
            policyModeExplicit: true,
            allowPolicyDowngrade: true,
            force: true,
          }),
        );
        expect(result.errors.length).toBeGreaterThan(0);
        expect(result.errorDetails?.some((e) => e.code === 'POLICY_BELOW_CENTRAL_MINIMUM')).toBe(
          true,
        );
        const { readConfig } = await import('../adapters/persistence-config.js');
        expect((await readConfig(tmpDir)).policy.defaultMode).toBe('regulated');
      } finally {
        restore();
      }
    });

    it('rejects a fresh explicit mode below central minimum before creating files', async () => {
      const tarball = await createMockTarball();
      const centralPolicy = path.join(tmpDir, 'central-policy.json');
      await fs.writeFile(
        centralPolicy,
        JSON.stringify({ schemaVersion: 'v1', minimumMode: 'regulated' }),
        'utf-8',
      );
      const restore = withTestEnv({ FLOWGUARD_POLICY_PATH: centralPolicy });
      try {
        const result = await install(
          repoArgs({
            coreTarball: tarball,
            policyMode: 'team',
            policyModeExplicit: true,
          }),
        );
        expect(result.errors.length).toBeGreaterThan(0);
        expect(result.errorDetails?.some((e) => e.code === 'POLICY_BELOW_CENTRAL_MINIMUM')).toBe(
          true,
        );
        expect(result.ops).toEqual([]);
        expect(existsSync(path.join(tmpDir, '.opencode'))).toBe(false);
        expect(existsSync(path.join(tmpDir, '.install.lock'))).toBe(false);
      } finally {
        restore();
      }
    });

    it('rejects configured team-ci against a central team floor before creating files', async () => {
      const tarball = await createMockTarball();
      const centralPolicy = path.join(tmpDir, 'central-policy.json');
      await fs.writeFile(
        centralPolicy,
        JSON.stringify({ schemaVersion: 'v1', minimumMode: 'team' }),
        'utf-8',
      );
      const restore = withTestEnv({ FLOWGUARD_POLICY_PATH: centralPolicy });
      try {
        const result = await install(
          repoArgs({
            coreTarball: tarball,
            policyMode: 'team-ci',
            policyModeExplicit: true,
          }),
        );
        expect(result.errors.length).toBeGreaterThan(0);
        expect(result.errorDetails?.some((e) => e.code === 'POLICY_BELOW_CENTRAL_MINIMUM')).toBe(
          true,
        );
        expect(result.ops).toEqual([]);
        expect(existsSync(path.join(tmpDir, '.opencode'))).toBe(false);
      } finally {
        restore();
      }
    });

    it('rejects a preserved config whose overrides weaken a central regulated floor', async () => {
      const tarball = await createMockTarball();
      await writeRepoConfig(tmpDir, {
        ...DEFAULT_CONFIG,
        policy: {
          ...DEFAULT_CONFIG.policy,
          defaultMode: 'regulated',
          validationEvidence: { allowNoCommands: true },
        },
      });
      const centralPolicy = path.join(tmpDir, 'central-policy.json');
      await fs.writeFile(
        centralPolicy,
        JSON.stringify({ schemaVersion: 'v1', minimumMode: 'regulated' }),
        'utf-8',
      );
      const configPath = path.join(tmpDir, '.opencode', 'flowguard.json');
      const before = await fs.readFile(configPath, 'utf-8');
      const restore = withTestEnv({ FLOWGUARD_POLICY_PATH: centralPolicy });
      try {
        const result = await install(
          repoArgs({
            coreTarball: tarball,
            policyMode: 'team',
            policyModeExplicit: false,
            force: true,
          }),
        );
        expect(result.errors.length).toBeGreaterThan(0);
        expect(result.errorDetails?.some((e) => e.code === 'POLICY_BELOW_CENTRAL_MINIMUM')).toBe(
          true,
        );
        expect(result.ops).toEqual([]);
        expect(await fs.readFile(configPath, 'utf-8')).toBe(before);
        const { readConfig } = await import('../adapters/persistence-config.js');
        expect((await readConfig(tmpDir)).policy.defaultMode).toBe('regulated');
      } finally {
        restore();
      }
    });

    it('accepts team-ci under a central solo floor because its effective protection is stronger', async () => {
      const tarball = await createMockTarball();
      const centralPolicy = path.join(tmpDir, 'central-policy.json');
      await fs.writeFile(
        centralPolicy,
        JSON.stringify({ schemaVersion: 'v1', minimumMode: 'solo' }),
        'utf-8',
      );
      const restore = withTestEnv({ FLOWGUARD_POLICY_PATH: centralPolicy });
      try {
        const result = await install(
          repoArgs({
            coreTarball: tarball,
            policyMode: 'team-ci',
            policyModeExplicit: true,
          }),
        );
        expect(result.errors).toEqual([]);
        const { readConfig } = await import('../adapters/persistence-config.js');
        expect((await readConfig(tmpDir)).policy.defaultMode).toBe('team-ci');
      } finally {
        restore();
      }
    });

    it('preserves inherited global policy mode and overrides on fresh repo install', async () => {
      const tarball = await createMockTarball();
      await writeGlobalConfig({
        ...DEFAULT_CONFIG,
        policy: {
          ...DEFAULT_CONFIG.policy,
          defaultMode: 'regulated',
          minimumActorAssuranceForApproval: 'claim_validated',
        },
      });
      const globalPath = path.join(tmpDir, 'flowguard.json');
      const globalBefore = await fs.readFile(globalPath, 'utf-8');
      const result = await install(
        repoArgs({
          coreTarball: tarball,
          policyMode: 'team',
          policyModeExplicit: false,
        }),
      );
      expect(result.errors).toEqual([]);
      expect(await fs.readFile(globalPath, 'utf-8')).toBe(globalBefore);
      const { readConfig } = await import('../adapters/persistence-config.js');
      const local = await readConfig(tmpDir);
      expect(local.policy.defaultMode).toBe('regulated');
      expect(local.policy.minimumActorAssuranceForApproval).toBe('claim_validated');
    });

    it('rejects a fresh repo install that would downgrade an inherited global policy', async () => {
      const tarball = await createMockTarball();
      await writeGlobalConfig({
        ...DEFAULT_CONFIG,
        policy: { ...DEFAULT_CONFIG.policy, defaultMode: 'regulated' },
      });
      const globalPath = path.join(tmpDir, 'flowguard.json');
      const globalBefore = await fs.readFile(globalPath, 'utf-8');
      const result = await install(
        repoArgs({
          coreTarball: tarball,
          policyMode: 'team',
          policyModeExplicit: true,
        }),
      );
      expect(result.errors.length).toBeGreaterThan(0);
      expect(
        result.errorDetails?.some((e) => e.code === 'POLICY_DOWNGRADE_REQUIRES_AUTHORIZATION'),
      ).toBe(true);
      expect(result.ops).toEqual([]);
      expect(existsSync(path.join(tmpDir, '.opencode'))).toBe(false);
      expect(await fs.readFile(globalPath, 'utf-8')).toBe(globalBefore);
    });

    it('preserves repo policy when creating a fresh global config from that repo', async () => {
      const tarball = await createMockTarball();
      await writeRepoConfig(tmpDir, {
        ...DEFAULT_CONFIG,
        policy: { ...DEFAULT_CONFIG.policy, defaultMode: 'regulated' },
      });
      const result = await install(
        globalArgs({
          coreTarball: tarball,
          policyMode: 'team',
          policyModeExplicit: false,
        }),
      );
      expect(result.errors).toEqual([]);
      const { readConfig } = await import('../adapters/persistence-config.js');
      const globalConfig = await readConfig();
      expect(globalConfig.policy.defaultMode).toBe('regulated');
    });

    it.each(['claude-code', 'codex'] as const)(
      'preserves %s global policy on a fresh repo scope switch',
      async (platform) => {
        const tarball = await createMockTarball();
        const env =
          platform === 'claude-code'
            ? { CLAUDE_CONFIG_DIR: path.join(tmpDir, 'claude-global') }
            : { HOME: tmpDir, USERPROFILE: tmpDir };
        const restore = withTestEnv(env);
        try {
          const globalTarget = resolveTarget('global', platform);
          await fs.mkdir(globalTarget, { recursive: true });
          await fs.writeFile(
            path.join(globalTarget, 'flowguard.json'),
            JSON.stringify({
              schemaVersion: 'v1',
              policy: {
                defaultMode: 'regulated',
                minimumActorAssuranceForApproval: 'claim_validated',
              },
            }),
            'utf-8',
          );
          const result = await install(
            repoArgs({
              coreTarball: tarball,
              installPlatform: platform,
              policyMode: 'team',
              policyModeExplicit: false,
            }),
          );
          expect(result.errors).toEqual([]);
          const repoConfig = JSON.parse(
            await fs.readFile(
              path.join(resolveTarget('repo', platform), 'flowguard.json'),
              'utf-8',
            ),
          ) as { policy: { defaultMode?: string; minimumActorAssuranceForApproval?: string } };
          expect(repoConfig.policy.defaultMode).toBe('regulated');
          expect(repoConfig.policy.minimumActorAssuranceForApproval).toBe('claim_validated');
        } finally {
          restore();
        }
      },
    );

    it.each(['claude-code', 'codex'] as const)(
      'preserves %s repo policy on a fresh global scope switch',
      async (platform) => {
        const tarball = await createMockTarball();
        const env =
          platform === 'claude-code'
            ? { CLAUDE_CONFIG_DIR: path.join(tmpDir, 'claude-global') }
            : { HOME: tmpDir, USERPROFILE: tmpDir };
        const restore = withTestEnv(env);
        try {
          const repoTarget = resolveTarget('repo', platform);
          await fs.mkdir(repoTarget, { recursive: true });
          await fs.writeFile(
            path.join(repoTarget, 'flowguard.json'),
            JSON.stringify({
              schemaVersion: 'v1',
              policy: { defaultMode: 'regulated' },
            }),
            'utf-8',
          );
          const result = await install(
            globalArgs({
              coreTarball: tarball,
              installPlatform: platform,
              policyMode: 'team',
              policyModeExplicit: false,
            }),
          );
          expect(result.errors).toEqual([]);
          const globalConfig = JSON.parse(
            await fs.readFile(
              path.join(resolveTarget('global', platform), 'flowguard.json'),
              'utf-8',
            ),
          ) as { policy: { defaultMode?: string } };
          expect(globalConfig.policy.defaultMode).toBe('regulated');
        } finally {
          restore();
        }
      },
    );

    it.each(['opencode', 'claude-code', 'codex'] as const)(
      'recovers a valid %s pending transaction with existing config before a forced reinstall',
      async (platform) => {
        const tarball = await createMockTarball();
        const first = await install(
          repoArgs({ coreTarball: tarball, installPlatform: platform, policyMode: 'regulated' }),
        );
        expect(first.errors).toEqual([]);
        const configDir = resolveTarget('repo', platform);
        const pending = await writePendingJournal(configDir);
        const result = await install(
          repoArgs({
            coreTarball: tarball,
            installPlatform: platform,
            policyMode: 'team',
            policyModeExplicit: false,
            force: true,
          }),
        );
        expect(result.errors).toEqual([]);
        expect(existsSync(pending.journalPath)).toBe(false);
        expect(existsSync(pending.stagingRoot)).toBe(false);
        const stored = JSON.parse(
          await fs.readFile(path.join(configDir, 'flowguard.json'), 'utf-8'),
        ) as { policy: { defaultMode?: string } };
        expect(stored.policy.defaultMode).toBe('regulated');
      },
    );

    it.each(['opencode', 'claude-code', 'codex'] as const)(
      'recovers a valid %s pending transaction before reporting ALREADY_INSTALLED',
      async (platform) => {
        const tarball = await createMockTarball();
        const first = await install(
          repoArgs({ coreTarball: tarball, installPlatform: platform, policyMode: 'regulated' }),
        );
        expect(first.errors).toEqual([]);
        const configDir = resolveTarget('repo', platform);
        const pending = await writePendingJournal(configDir);
        const result = await install(
          repoArgs({
            coreTarball: tarball,
            installPlatform: platform,
            policyMode: 'team',
            policyModeExplicit: false,
          }),
        );
        expect(result.errorDetails?.some((e) => e.code === 'ALREADY_INSTALLED')).toBe(true);
        expect(existsSync(pending.journalPath)).toBe(false);
        expect(existsSync(pending.stagingRoot)).toBe(false);
      },
    );
  });
});
