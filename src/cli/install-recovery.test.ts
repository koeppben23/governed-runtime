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
import { PACKAGE_VERSION, type CliError } from './install-types.js';

const tarball = `./flowguard-core-${PACKAGE_VERSION()}.tgz`;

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

  it('requires recorded host/scope before emitting fallback commands', () => {
    const output = formatRecoveryLines([
      { code: 'TRANSACTION_PHASE_INVALID', message: 'phase' },
    ]).join('\n');
    expect(output).toContain('no complete recovery context was recorded');
    expect(output).not.toContain('npx --package');
  });

  it('emits fallback commands from recorded context without auto-adding force or relaxations', () => {
    const output = formatRecoveryLines([{ code: 'TRANSACTION_PHASE_INVALID', message: 'phase' }], {
      host: 'codex',
      scope: 'global',
    }).join('\n');
    expect(output).toContain(
      'npx --package FLOWGUARD_INSTALLER_ARTIFACT flowguard doctor --host codex --install-scope global → diagnose remaining issues',
    );
    expect(output).toContain(
      `npx --package FLOWGUARD_INSTALLER_ARTIFACT flowguard install --host codex --install-scope global --core-tarball ${tarball} → real install with the original context`,
    );
    expect(output).toContain(
      'npx --package FLOWGUARD_INSTALLER_ARTIFACT flowguard uninstall --host codex --install-scope global',
    );
    expect(output).toContain('the --core-tarball value is only the target artifact');
    expect(output).not.toMatch(/flowguard install[^\n→(.]*--force/);
    expect(output).not.toContain('--allow-policy-downgrade');
    expect(output).not.toContain('--allow-unverified-tarball');
  });

  it.each(['opencode', 'claude-code', 'codex'] as const)(
    'preserves the selected %s host in transaction recovery guidance',
    (host) => {
      const output = formatRecoveryLines(
        [{ code: 'TRANSACTION_RECOVERY_REQUIRED', message: 'pending' }],
        { host, scope: 'repo' },
      ).join('\n');
      expect(output).toContain(
        `npx --package FLOWGUARD_INSTALLER_ARTIFACT flowguard install --host ${host} --install-scope repo --core-tarball ${tarball}`,
      );
      expect(output).not.toMatch(/flowguard install[^\n→(.]*--force/);
      expect(output).toContain('add --force explicitly only if you intend to replace');
    },
  );

  it('does not silently turn a dry-run preview into a mutating recovery command', () => {
    const output = formatRecoveryLines(
      [{ code: 'TRANSACTION_RECOVERY_REQUIRED', message: 'pending' }],
      { host: 'codex', scope: 'global', dryRun: true },
    ).join('\n');
    expect(output).toContain('--dry-run made no changes and cannot recover it');
    expect(output).toContain('No mutation occurred');
    expect(output).toContain('separate mutating command without --dry-run');
    expect(output).toContain('flowguard install --host codex --install-scope global');
  });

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
        `npx --package FLOWGUARD_INSTALLER_ARTIFACT flowguard doctor --host ${host} --install-scope global → diagnose remaining issues`,
      );
      expect(output).toContain(
        `npx --package FLOWGUARD_INSTALLER_ARTIFACT flowguard install --host ${host} --install-scope global --core-tarball ${tarball} → real install with the original context`,
      );
      expect(output).toContain(
        'npx --package FLOWGUARD_INSTALLER_ARTIFACT flowguard uninstall --host ' +
          host +
          ' --install-scope global',
      );
      expect(output).not.toMatch(/flowguard install[^\n→(.]*--force/);
    },
  );

  it('preserves explicitly supplied security flags without inventing missing ones', () => {
    const output = formatRecoveryLines([{ code: 'TRANSACTION_PHASE_INVALID', message: 'phase' }], {
      host: 'opencode',
      scope: 'repo',
      policyMode: 'regulated',
      policyModeExplicit: true,
      allowPolicyDowngrade: true,
      allowUnverifiedTarball: true,
      force: true,
      dryRun: true,
    }).join('\n');
    expect(output).toContain('--dry-run');
    expect(output).toContain('--policy-mode regulated');
    expect(output).toContain('--allow-policy-downgrade');
    expect(output).toContain('--allow-unverified-tarball');
    expect(output).toContain('--force');
  });
});
