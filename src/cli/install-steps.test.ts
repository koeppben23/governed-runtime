/**
 * @module cli/install-steps.test
 * @description Contract tests for the public API of install-steps.
 *
 * Covers initInstallContext (pure), validateTarball (FS-dependent),
 * and emitPostInstallWarnings (pure). Remaining pipeline functions
 * are intentionally left to integration-level tests.
 *
 * @test-policy HAPPY, BAD, CORNER
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initInstallContext, validateTarball, emitPostInstallWarnings } from './install-steps.js';
import { PACKAGE_VERSION } from './install-types.js';
import { repoArgs, globalArgs } from './install-test-helpers.test.js';

const VERSION = PACKAGE_VERSION();

async function createTarballFixture(
  dir: string,
  options: { writeChecksum?: boolean; checksumContent?: string } = {},
): Promise<string> {
  const tarballPath = join(dir, `flowguard-core-${VERSION}.tgz`);
  const content = 'mock tarball content';
  await writeFile(tarballPath, content);
  if (options.writeChecksum !== false) {
    const hash = createHash('sha256').update(content).digest('hex');
    const line = options.checksumContent ?? `${hash}  flowguard-core-${VERSION}.tgz\n`;
    await writeFile(join(dir, 'checksums.sha256'), line);
  }
  return tarballPath;
}

describe('initInstallContext', () => {
  it('creates repo-scoped context with opencode platform', () => {
    const ctx = initInstallContext(repoArgs({ installPlatform: 'opencode' }));
    expect(ctx.installPlatform).toBe('opencode');
    expect(ctx.target).toContain('.opencode');
    expect(ctx.ops).toEqual([]);
    expect(ctx.errors).toEqual([]);
    expect(ctx.warnings).toEqual([]);
    expect(ctx.args.installScope).toBe('repo');
  });

  it('creates global-scoped context with non-empty target', () => {
    const ctx = initInstallContext(globalArgs());
    expect(ctx.target.length).toBeGreaterThan(0);
    expect(ctx.ops).toEqual([]);
    expect(ctx.warnings).toEqual([]);
    expect(ctx.args.installScope).toBe('global');
  });

  it('creates claude-code platform context', () => {
    const ctx = initInstallContext(repoArgs({ installPlatform: 'claude-code' }));
    expect(ctx.installPlatform).toBe('claude-code');
  });
});

describe('validateTarball', () => {
  let testDir: string;

  beforeEach(async () => {
    testDir = await mkdtemp(join(tmpdir(), 'fg-install-steps-'));
  });

  afterEach(async () => {
    await rm(testDir, { recursive: true, force: true }).catch(() => {});
  });

  it('returns ValidatedTarball for valid tarball with matching checksum', async () => {
    const tarballPath = await createTarballFixture(testDir);
    const ctx = initInstallContext(repoArgs({ coreTarball: tarballPath }));
    const result = await validateTarball(ctx);
    expect(result).not.toBeNull();
    expect(result!.valid).toBe(true);
    expect(result!.name).toContain(`flowguard-core-${VERSION}`);
    expect(result!.version).toBe(VERSION);
    expect(result!.integrity).toBe('verified');
  });

  it('records explicit integrity skip without claiming verification', async () => {
    const tarballPath = await createTarballFixture(testDir, { writeChecksum: false });
    const ctx = initInstallContext(
      repoArgs({ coreTarball: tarballPath, allowUnverifiedTarball: true }),
    );
    const result = await validateTarball(ctx);
    expect(result).not.toBeNull();
    expect(result!.integrity).toBe('skipped');
    expect(ctx.warnings.join('\n')).toContain('explicitly skipped via --allow-unverified-tarball');
  });

  it('reports a missing core tarball from the actual host, scope, preview, and flag context', async () => {
    const ctx = initInstallContext(
      globalArgs({
        installPlatform: 'codex',
        dryRun: true,
        checksumsFile: '/tmp/checksums with space.sha256',
        policyMode: 'team',
        policyModeExplicit: false,
      }),
    );
    const result = await validateTarball(ctx);
    expect(result).toBeNull();
    const message = ctx.errors.join('\n');
    expect(message).toContain(
      `npx --package FLOWGUARD_INSTALLER_ARTIFACT flowguard install --host codex --install-scope global --core-tarball ./flowguard-core-${VERSION}.tgz`,
    );
    expect(message).toContain("--checksums-file '/tmp/checksums with space.sha256'");
    expect(message).toContain('--dry-run');
    expect(message).toContain('only the target artifact');
    expect(message).not.toContain('--host opencode');
    expect(message).not.toContain('--install-scope repo');
    expect(message).not.toContain('--force');
    expect(message).not.toContain('--policy-mode');
  });

  it('returns null when tarball does not exist', async () => {
    const ctx = initInstallContext(repoArgs({ coreTarball: join(testDir, 'nonexistent.tgz') }));
    const result = await validateTarball(ctx);
    expect(result).toBeNull();
    expect(ctx.errors.length).toBeGreaterThan(0);
    expect(ctx.errors.some((e) => e.includes('not found'))).toBe(true);
  });

  it('returns null on checksum mismatch', async () => {
    const tarballPath = await createTarballFixture(testDir, {
      checksumContent: `0000000000000000000000000000000000000000000000000000000000000000  flowguard-core-${VERSION}.tgz\n`,
    });
    const ctx = initInstallContext(repoArgs({ coreTarball: tarballPath }));
    const result = await validateTarball(ctx);
    expect(result).toBeNull();
    expect(ctx.errors.length).toBeGreaterThan(0);
    expect(ctx.errors.some((e) => e.includes('integrity'))).toBe(true);
  });

  it('returns null when checksums file is missing', async () => {
    const tarballPath = await createTarballFixture(testDir, { writeChecksum: false });
    const ctx = initInstallContext(repoArgs({ coreTarball: tarballPath }));
    const result = await validateTarball(ctx);
    expect(result).toBeNull();
    expect(ctx.errors.length).toBeGreaterThan(0);
  });
});

describe('emitPostInstallWarnings', () => {
  it('adds native host verification notice without claiming activation for opencode', () => {
    const ctx = initInstallContext(repoArgs({ installPlatform: 'opencode' }));
    emitPostInstallWarnings(ctx);
    expect(
      ctx.notices.some(
        (n) =>
          n.message.includes('verifies the running host') &&
          n.message.includes('does not activate'),
      ),
    ).toBe(true);
  });

  it('adds plugin-dir notice for claude-code', () => {
    const ctx = initInstallContext(repoArgs({ installPlatform: 'claude-code' }));
    emitPostInstallWarnings(ctx);
    expect(ctx.notices.some((n) => n.message.includes('claude --plugin-dir'))).toBe(true);
  });

  it('adds marketplace registration note and native load warning for codex', () => {
    const ctx = initInstallContext(repoArgs({ installPlatform: 'codex' }));
    emitPostInstallWarnings(ctx);
    expect(ctx.notices.some((n) => n.message.includes('Codex'))).toBe(true);
    expect(ctx.warnings.some((w) => w.includes('NOT_VERIFIED_NATIVE_LOAD'))).toBe(true);
  });
});
