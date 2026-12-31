import { describe, expect, it } from 'vitest';
import { parseArgs } from './install-args.js';
import {
  buildDoctorCommand,
  buildInstallCommand,
  buildUninstallCommand,
  quoteShellArg,
  recoveryContextFromArgs,
} from './install-recovery-command.js';
import type { CliArgs } from './install-types.js';

function args(overrides: Partial<CliArgs> = {}): CliArgs {
  return {
    action: 'install',
    installScope: 'repo',
    installPlatform: 'opencode',
    policyMode: 'team',
    force: false,
    ...overrides,
  };
}

describe('install recovery command formatting', () => {
  it('quotes spaces, quotes, and shell metacharacters for POSIX and PowerShell', () => {
    expect(quoteShellArg('plain/path.tgz', 'posix')).toBe('plain/path.tgz');
    expect(quoteShellArg('path with spaces/a.tgz', 'posix')).toBe("'path with spaces/a.tgz'");
    expect(quoteShellArg("a'b", 'posix')).toBe("'a'\\''b'");
    expect(quoteShellArg('$HOME;rm', 'posix')).toBe("'$HOME;rm'");
    expect(quoteShellArg("a'b", 'powershell')).toBe("'a''b'");
    expect(quoteShellArg('$env:USERPROFILE', 'powershell')).toBe("'$env:USERPROFILE'");
  });

  it('preserves host, scope, dry-run, checksum, and explicit policy context', () => {
    const context = recoveryContextFromArgs(
      args({
        installPlatform: 'codex',
        installScope: 'global',
        dryRun: true,
        coreTarball: './my artifacts/flowguard-core-2.0.0.tp.tgz',
        checksumsFile: "./checksums 'file'.sha256",
        policyMode: 'regulated',
        policyModeExplicit: true,
        force: true,
        allowPolicyDowngrade: true,
        allowUnverifiedTarball: true,
        restartHost: false,
        logMode: 'console',
      }),
    );
    const command = buildInstallCommand(context);
    expect(command).toContain('--host codex');
    expect(command).toContain('--install-scope global');
    expect(command).toContain('--dry-run');
    expect(command).toContain('--policy-mode regulated');
    expect(command).toContain('--force');
    expect(command).toContain('--allow-policy-downgrade');
    expect(command).toContain('--allow-unverified-tarball');
    expect(command).toContain('--no-restart-host');
    expect(command).toContain('--log-mode console');
    expect(command).toContain("'./my artifacts/flowguard-core-2.0.0.tp.tgz'");
    expect(command).toContain("'./checksums '\\''file'\\''.sha256'");
  });

  it('keeps installer source separate from the target --core-tarball artifact', () => {
    const command = buildInstallCommand({
      host: 'codex',
      scope: 'global',
      installerSource: './running-installer.tgz',
      coreTarball: './target-rollback.tgz',
      shell: 'posix',
    });
    expect(command).toContain('npx --package ./running-installer.tgz flowguard install');
    expect(command).toContain('--core-tarball ./target-rollback.tgz');
    expect(command).not.toContain('--package ./target-rollback.tgz');
  });

  it('discloses an unknown executing installer source instead of using the target tarball', () => {
    const command = buildInstallCommand({
      host: 'codex',
      scope: 'global',
      coreTarball: './target-rollback.tgz',
      shell: 'posix',
    });
    expect(command).toContain('npx --package FLOWGUARD_INSTALLER_ARTIFACT flowguard install');
    expect(command).toContain('--core-tarball ./target-rollback.tgz');
    expect(command).not.toContain('--package ./target-rollback.tgz');
  });

  it('never adds security-boundary flags or force that were not explicitly present', () => {
    const command = buildInstallCommand(
      recoveryContextFromArgs(
        args({
          installPlatform: 'codex',
          installScope: 'global',
          dryRun: true,
        }),
      ),
    );
    expect(command).toContain('--host codex');
    expect(command).toContain('--install-scope global');
    expect(command).toContain('--dry-run');
    expect(command).not.toContain('--force');
    expect(command).not.toContain('--allow-policy-downgrade');
    expect(command).not.toContain('--allow-unverified-tarball');
    expect(command).not.toContain('--policy-mode');
  });

  it('does not invent a command when host or scope context is missing', () => {
    expect(buildInstallCommand({})).toBeNull();
    expect(buildDoctorCommand({ host: 'opencode' })).toBeNull();
    expect(buildUninstallCommand({ scope: 'repo' })).toBeNull();
  });

  it('keeps doctor and uninstall commands within their supported option surface', () => {
    const context = recoveryContextFromArgs(
      args({
        installPlatform: 'claude-code',
        installScope: 'global',
        policyMode: 'regulated',
        policyModeExplicit: true,
        allowPolicyDowngrade: true,
        allowUnverifiedTarball: true,
        strict: false,
        logMode: 'console',
      }),
    );
    const doctor = buildDoctorCommand({ ...context, strict: true });
    expect(doctor).toContain('flowguard doctor --host claude-code --install-scope global');
    expect(doctor).toContain('--strict');
    expect(doctor).not.toContain('--policy-mode');
    expect(doctor).not.toContain('--allow-policy-downgrade');
    expect(doctor).not.toContain('--allow-unverified-tarball');
    const uninstall = buildUninstallCommand(context);
    expect(uninstall).toContain('flowguard uninstall --host claude-code --install-scope global');
    expect(uninstall).not.toContain('--force');
    expect(uninstall).not.toContain('--core-tarball');
  });

  it('generates commands the CLI parser accepts for safe quoted paths', () => {
    const command = buildInstallCommand(
      recoveryContextFromArgs(
        args({
          installPlatform: 'codex',
          installScope: 'global',
          dryRun: true,
          coreTarball: './artifact with space.tgz',
          checksumsFile: './checksums.sha256',
        }),
      ),
    );
    expect(command).not.toBeNull();
    const tail = command?.slice(command.indexOf(' flowguard ') + ' flowguard '.length) ?? '';
    const tokens = tail.match(/'[^']*'|\S+/g)?.map((token) => token.replace(/^'|'$/g, '')) ?? [];
    const parsed = parseArgs(tokens);
    expect(parsed.kind).toBe('ok');
    if (parsed.kind === 'ok') {
      expect(parsed.value.installPlatform).toBe('codex');
      expect(parsed.value.installScope).toBe('global');
      expect(parsed.value.dryRun).toBe(true);
      expect(parsed.value.coreTarball).toBe('./artifact with space.tgz');
    }
  });
});
