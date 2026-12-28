/**
 * @module cli/install-policy-install.test
 * @description Installer policy preservation and downgrade-protection tests.
 * @test-policy HAPPY, BAD, CORNER, EDGE
 */

import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { mkdirSync } from 'node:fs';
import { install } from './install.js';
import { withTestEnv } from '../integration/test-helpers.js';
import {
  tmpDir,
  repoArgs,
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

    it('rejects an unauthorized downgrade with --force before changing the existing policy', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball, policyMode: 'regulated' }));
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
  });
});
