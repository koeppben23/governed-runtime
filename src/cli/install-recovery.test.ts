/**
 * @module cli/install-recovery.test
 * @description Typed error propagation and recovery hints (C1/E5): both
 * installer error classes must keep their code end-to-end.
 *
 * @test-policy HAPPY, BAD, CORNER
 */

import { describe, expect, it } from 'vitest';
import { CliInstallError } from './errors.js';
import { InstallError, formatRecoveryLines, pushError, toCliError } from './install-recovery.js';
import type { CliError } from './install-types.js';

describe('toCliError', () => {
  it('preserves an InstallError code', () => {
    expect(toCliError(new InstallError('ALREADY_INSTALLED', 'already'))).toEqual({
      code: 'ALREADY_INSTALLED',
      message: 'already',
    });
  });

  it('preserves a CliInstallError code', () => {
    expect(toCliError(new CliInstallError('NON_OPENCODE_CONFIG_EXISTS', 'exists'))).toEqual({
      code: 'NON_OPENCODE_CONFIG_EXISTS',
      message: 'exists',
    });
  });

  it('leaves uncoded errors uncoded', () => {
    expect(toCliError(new Error('boom'))).toEqual({ message: 'boom' });
  });
});

describe('pushError', () => {
  it('preserves a CliInstallError code', () => {
    const errors: string[] = [];
    const details: CliError[] = [];
    pushError(errors, details, new CliInstallError('TRANSACTION_PHASE_INVALID', 'phase'));

    expect(errors).toEqual(['phase']);
    expect(details).toEqual([{ code: 'TRANSACTION_PHASE_INVALID', message: 'phase' }]);
  });

  it('attaches recovery context without changing the code', () => {
    const errors: string[] = [];
    const details: CliError[] = [];
    pushError(errors, details, new InstallError('INSTALL_LOCK_CONFLICT', 'locked'), {
      path: '/tmp/lock',
    });

    expect(details[0]?.code).toBe('INSTALL_LOCK_CONFLICT');
    expect(details[0]).toMatchObject({ recoveryContext: { path: '/tmp/lock' } });
  });
});

describe('formatRecoveryLines', () => {
  it('emits a code-specific recovery line for new C1 codes', () => {
    const lines = formatRecoveryLines([{ code: 'NON_OPENCODE_CONFIG_EXISTS', message: 'exists' }]);
    expect(lines.join('\n')).toContain('--force');
    expect(lines.some((line) => line.includes('doctor'))).toBe(false);
  });

  it('emits a code-specific recovery line for partial installs', () => {
    const lines = formatRecoveryLines([{ code: 'PARTIAL_INSTALL_CONFLICT', message: 'partial' }]);
    expect(lines.join('\n')).toContain('--force');
  });

  it('falls back to host-, scope-, and tarball-complete recovery commands for an unmapped code', () => {
    const lines = formatRecoveryLines([{ code: 'TRANSACTION_PHASE_INVALID', message: 'phase' }]);
    const output = lines.join('\n');
    expect(output).toContain(
      'npx --package <flowguard-core-tarball> flowguard doctor --host <opencode|claude-code|codex> --install-scope <repo|global>',
    );
    expect(output).toContain(
      'npx --package <flowguard-core-tarball> flowguard install --host <opencode|claude-code|codex> --install-scope <repo|global> --core-tarball <flowguard-core-tarball> --force',
    );
    expect(output).toContain(
      'npx --package <flowguard-core-tarball> flowguard uninstall --host <opencode|claude-code|codex> --install-scope <repo|global>',
    );
    expect(output).toContain('real install/repair');
  });

  it.each(['opencode', 'claude-code', 'codex'] as const)(
    'preserves the selected %s host in transaction recovery guidance',
    (host) => {
      const output = formatRecoveryLines(
        [{ code: 'TRANSACTION_RECOVERY_REQUIRED', message: 'pending' }],
        { host, scope: 'repo' },
      ).join('\n');
      expect(output).toContain(
        `npx --package <flowguard-core-tarball> flowguard install --host ${host} --install-scope repo --core-tarball <flowguard-core-tarball>`,
      );
      expect(output).toContain('--force');
      expect(output).toContain('without --dry-run');
      expect(output).toContain('real recovery install');
    },
  );

  it.each(['opencode', 'claude-code', 'codex'] as const)(
    'preserves a detail-level %s host in fallback recovery commands',
    (host) => {
      const output = formatRecoveryLines([
        {
          message: 'uncoded failure',
          recoveryContext: { host, scope: 'global' },
        },
      ]).join('\n');
      expect(output).toContain(
        `npx --package <flowguard-core-tarball> flowguard doctor --host ${host} --install-scope global → diagnose remaining issues`,
      );
      expect(output).toContain(
        `npx --package <flowguard-core-tarball> flowguard install --host ${host} --install-scope global --core-tarball <flowguard-core-tarball> --force`,
      );
      expect(output).toContain(
        `npx --package <flowguard-core-tarball> flowguard uninstall --host ${host} --install-scope global`,
      );
      expect(output).toContain('performs a real install/repair');
    },
  );
});
