/**
 * @module cli/install-cli.test
 * @description Tests for formatResult, formatDoctor, and main() CLI entrypoint.
 * @test-policy HAPPY, BAD, CORNER, EDGE, PERF — all five categories present.
 */

import { describe, it, expect, vi, afterAll, beforeEach } from 'vitest';
import * as path from 'node:path';
import {
  existsSync,
  readdirSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  dispatchCliEntrypoint,
  formatResult,
  formatDoctor,
  isDirectCliExecution,
  main,
} from './install.js';
import { getUsage } from './install-output.js';
import { PACKAGE_VERSION, type CliResult, type DoctorCheck } from './install-types.js';
import { createMockTarball, setupCliTestEnvironment } from './install-test-helpers.test.js';

const { hostLifecycleMock } = vi.hoisted(() => ({ hostLifecycleMock: vi.fn() }));

vi.mock('./opencode-host-lifecycle.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./opencode-host-lifecycle.js')>();
  return { ...actual, runOpenCodeHostLifecycle: hostLifecycleMock };
});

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
  return {
    ...original,
    execFileSync: vi.fn(mockImpl),
    execSync: vi.fn(mockImpl),
  };
});

setupCliTestEnvironment();

describe('cli/getUsage', () => {
  it('separates a non-activating headless prompt from native /start activation', () => {
    const usage = getUsage();
    expect(usage).toContain(
      'flowguard run --host opencode -- "Inspect the project without activating FlowGuard"',
    );
    expect(usage).not.toMatch(/flowguard run[^\n]*\/start/);
    expect(usage).toContain('Headless prompt examples do not activate governance.');
    expect(usage).toContain(
      'Native OpenCode governance activation (inside an OpenCode session; not via flowguard run):',
    );
    expect(usage.split('\n').map((line) => line.trim())).toContain('/start team-ci');
    expect(usage).not.toContain('/hydrate');
  });
});

describe('cli/formatResult', () => {
  describe('HAPPY', () => {
    it('formats install result with summary lines', () => {
      const result: CliResult = {
        target: '/tmp/test',
        ops: [
          { path: '/tmp/test/a', action: 'written' },
          { path: '/tmp/test/b', action: 'merged' },
          { path: '/tmp/test/c', action: 'skipped', reason: 'already exists' },
        ],
        errors: [],
        errorDetails: [],
        warnings: [],
        notices: [],
      };
      const output = formatResult(result);
      expect(output).toContain('Written: 1 files');
      expect(output).toContain('Merged:  1 files');
      expect(output).toContain('Skipped: 1 files');
      expect(output).toContain('already exists');
    });
  });

  describe('BAD', () => {
    it('formats errors when present', () => {
      const result: CliResult = {
        target: '/tmp/test',
        ops: [],
        errors: ['something broke'],
        errorDetails: [],
        warnings: [],
        notices: [],
      };
      const output = formatResult(result);
      expect(output).toContain('[error]');
      expect(output).toContain('something broke');
    });

    it.each(['opencode', 'claude-code', 'codex'] as const)(
      'preserves the selected %s host in fallback recovery commands',
      (host) => {
        const result: CliResult = {
          target: '/tmp/test',
          ops: [],
          errors: ['something broke'],
          errorDetails: [],
          warnings: [],
          notices: [],
        };
        const output = formatResult(result, { host, scope: 'repo' });
        expect(output).toMatch(
          new RegExp(
            `npx --package FLOWGUARD_INSTALLER_ARTIFACT flowguard doctor --host ${host} --install-scope repo → diagnose remaining issues`,
          ),
        );
        expect(output).toMatch(
          new RegExp(
            `npx --package FLOWGUARD_INSTALLER_ARTIFACT flowguard install --host ${host} --install-scope repo --core-tarball \\./flowguard-core-[^ ]+\\.tgz → real install with the original context`,
          ),
        );
        expect(output).toContain('only the target artifact');
        expect(output).not.toMatch(/flowguard install[^\n→(.]*--force/);
        expect(output).toContain(
          `npx --package FLOWGUARD_INSTALLER_ARTIFACT flowguard uninstall --host ${host} --install-scope repo → remove FlowGuard completely`,
        );
      },
    );

    it('preserves detail-level host and scope without silently converting preview to mutation', () => {
      const result: CliResult = {
        target: '/tmp/test',
        ops: [],
        errors: ['pending transaction'],
        errorDetails: [
          {
            code: 'TRANSACTION_RECOVERY_REQUIRED',
            message: 'pending transaction',
            recoveryContext: { host: 'codex', scope: 'global' },
          },
        ],
        warnings: [],
        notices: [],
      };
      const output = formatResult(result, { host: 'opencode', scope: 'repo', dryRun: true });
      expect(output).toContain(
        `npx --package FLOWGUARD_INSTALLER_ARTIFACT flowguard install --host codex --install-scope global --core-tarball ./flowguard-core-${PACKAGE_VERSION()}.tgz`,
      );
      expect(output).toContain('separate mutating command');
      expect(output).toContain('No mutation occurred');
      expect(output).toContain('only the target artifact');
      expect(output).toContain('--dry-run made no changes');
      expect(output).not.toMatch(/flowguard install[^\n→(.]*--force/);
    });
  });

  describe('CORNER', () => {
    it('handles empty ops, errors, and warnings gracefully', () => {
      const result: CliResult = {
        target: '/tmp/test',
        ops: [],
        errors: [],
        errorDetails: [],
        warnings: [],
        notices: [],
      };
      expect(typeof formatResult(result)).toBe('string');
    });

    it('formats warnings when present', () => {
      const result: CliResult = {
        target: '/tmp/test',
        ops: [],
        errors: [],
        errorDetails: [],
        warnings: ['something was modified'],
        notices: [],
      };
      const output = formatResult(result);
      expect(output).toContain('[warn]');
      expect(output).toContain('something was modified');
    });
  });

  describe('EDGE', () => {
    it('formatDoctor shows ok/total counts', () => {
      const checks: DoctorCheck[] = [
        { file: 'a.ts', status: 'ok' },
        { file: 'b.ts', status: 'missing' },
        { file: 'c.ts', status: 'ok' },
      ];
      expect(formatDoctor(checks, 'opencode')).toContain('2/3 actionable checks passed');
    });

    it('formatDoctor shows status labels for all statuses', () => {
      const checks: DoctorCheck[] = [
        { file: 'a', status: 'ok' },
        { file: 'b', status: 'missing' },
        { file: 'c', status: 'modified', detail: 'digest mismatch' },
        { file: 'd', status: 'unmanaged' },
        { file: 'e', status: 'version_mismatch', detail: 'v1 != v2' },
        { file: 'g', status: 'error', detail: 'malformed' },
      ];
      const output = formatDoctor(checks, 'opencode');
      expect(output).toContain('[ok]');
      expect(output).toContain('[MISSING]');
      expect(output).toContain('[MODIFIED]');
      expect(output).toContain('[UNMANAGED]');
      expect(output).toContain('[VERSION]');
      expect(output).toContain('[ERROR]');
    });

    it('all-info checks produce NOT_VERIFIED status', () => {
      const checks: DoctorCheck[] = [
        { file: 'trust://opencode/authority', status: 'info' },
        { file: 'trust://opencode/capabilities', status: 'info' },
      ];
      const output = formatDoctor(checks, 'opencode');
      expect(output).toContain('Status: NOT_VERIFIED');
      expect(output).toContain('0/0 actionable checks passed');
    });
  });

  describe('PERF', () => {
    it('formatting 100 ops is sub-millisecond', () => {
      const ops = Array.from({ length: 100 }, (_, i) => ({
        path: `/tmp/file-${i}.ts`,
        action: 'written' as const,
      }));
      const result: CliResult = {
        target: '/tmp',
        ops,
        errors: [],
        errorDetails: [],
        warnings: [],
        notices: [],
      };
      const start = performance.now();
      for (let i = 0; i < 100; i++) formatResult(result);
      expect(performance.now() - start).toBeLessThan(50);
    });
  });
});

describe('cli/main', () => {
  beforeEach(() => {
    hostLifecycleMock.mockClear();
    hostLifecycleMock.mockResolvedValue({
      status: 'no-service',
      notices: [],
      warnings: [],
      errors: [],
      errorDetails: [],
    });
  });

  describe('HAPPY', () => {
    it('returns 0 for successful install (repo scope)', async () => {
      const tarball = await createMockTarball();
      const code = await main(['install', '--install-scope', 'repo', '--core-tarball', tarball]);
      expect(code).toBe(0);
      expect(hostLifecycleMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ allowRestart: true, forceRestart: true }),
      );
    });

    it('dry-run preview succeeds without changing files or invoking the host lifecycle', async () => {
      const tarball = await createMockTarball();
      const code = await main([
        'install',
        '--install-scope',
        'repo',
        '--core-tarball',
        tarball,
        '--dry-run',
      ]);
      expect(code).toBe(0);
      expect(hostLifecycleMock).not.toHaveBeenCalled();
      expect(existsSync(path.join(process.cwd(), '.opencode'))).toBe(false);
    });

    it('keeps host restart explicitly disabled with --no-restart-host', async () => {
      const tarball = await createMockTarball();
      const code = await main([
        'install',
        '--install-scope',
        'repo',
        '--core-tarball',
        tarball,
        '--no-restart-host',
      ]);
      expect(code).toBe(0);
      expect(hostLifecycleMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ allowRestart: false, forceRestart: true }),
      );
    });
  });

  describe('BAD', () => {
    it('returns 2 for invalid args', async () => {
      await expect(main([])).resolves.toBe(2);
    });

    it('returns 2 for unknown command', async () => {
      await expect(main(['deploy'])).resolves.toBe(2);
    });

    it.each(['file', 'file+console'])(
      'rejects dry-run with persistent log mode %s before logger initialization',
      async (logMode) => {
        const tarball = await createMockTarball();
        mkdirSync(path.join(process.cwd(), '.opencode'), { recursive: true });
        const code = await main([
          'install',
          '--install-scope',
          'repo',
          '--core-tarball',
          tarball,
          '--dry-run',
          '--log-mode',
          logMode,
        ]);
        expect(code).toBe(2);
        expect(existsSync(path.join(process.cwd(), '.opencode', 'logs'))).toBe(false);
        expect(readdirSync(path.join(process.cwd(), '.opencode'))).toEqual([]);
      },
    );

    it('returns 1 when install is called without --core-tarball', async () => {
      await expect(main(['install', '--install-scope', 'repo'])).resolves.toBe(1);
    });

    it('returns 1 when the running host requires a restart', async () => {
      const tarball = await createMockTarball();
      hostLifecycleMock.mockResolvedValueOnce({
        status: 'restart-required',
        notices: [],
        warnings: [],
        errors: ['restart required'],
        errorDetails: [{ code: 'HOST_RESTART_REQUIRED', message: 'restart required' }],
      });
      const code = await main(['install', '--install-scope', 'repo', '--core-tarball', tarball]);
      expect(code).toBe(1);
    });

    it.each([['--mode', 'team'], ['--global'], ['--project']])(
      'returns 2 for removed install option %s',
      async (...args) => {
        await expect(main(['install', ...args])).resolves.toBe(2);
      },
    );
  });

  describe('CORNER', () => {
    it('returns 1 for doctor on empty directory (repo scope)', async () => {
      await expect(main(['doctor', '--install-scope', 'repo'])).resolves.toBe(1);
    });
  });

  describe('EDGE', () => {
    it('uninstall returns 0 even if nothing was installed (repo scope)', async () => {
      await expect(main(['uninstall', '--install-scope', 'repo'])).resolves.toBe(0);
    });

    it('doctor returns 1 when real errors exist', async () => {
      await expect(main(['doctor', '--install-scope', 'repo'])).resolves.toBe(1);
    });
  });

  describe('PERF', () => {
    it('main dispatch overhead is negligible', async () => {
      const tarball = await createMockTarball();
      const start = performance.now();
      await main(['install', '--install-scope', 'repo', '--core-tarball', tarball]);
      expect(performance.now() - start).toBeLessThan(1000);
    });
  });
});

// ─── Entry-point boundary ─────────────────────────────────────────────────────

describe('cli/entrypoint boundary', () => {
  const installModuleUrl = new URL('./install.ts', import.meta.url);
  const installModulePath = fileURLToPath(installModuleUrl);
  let boundaryDir: string | undefined;

  function boundaryDirOrThrow(): string {
    boundaryDir ??= mkdtempSync(path.join(tmpdir(), 'fg-cli-entrypoint-'));
    return boundaryDir;
  }

  afterAll(() => {
    if (boundaryDir !== undefined) rmSync(boundaryDir, { recursive: true, force: true });
  });

  describe('direct execution detection', () => {
    it('HAPPY: recognizes this module as direct execution', () => {
      expect(isDirectCliExecution(installModulePath, installModuleUrl.href)).toBe(true);
    });

    it.skipIf(process.platform === 'win32')(
      'HAPPY: resolves npm-bin-style symlinks to the same module',
      () => {
        const dir = boundaryDirOrThrow();
        const target = path.join(dir, 'real-install.js');
        const link = path.join(dir, 'flowguard');
        writeFileSync(target, '// entry\n', 'utf8');
        symlinkSync(target, link);
        expect(isDirectCliExecution(link, pathToFileURL(target).href)).toBe(true);
      },
    );

    it('BAD: rejects a different existing install.js', () => {
      const other = path.join(boundaryDirOrThrow(), 'other', 'install.js');
      mkdirSync(path.dirname(other), { recursive: true });
      writeFileSync(other, '// other entry\n', 'utf8');
      expect(isDirectCliExecution(other, installModuleUrl.href)).toBe(false);
    });

    it('BAD: rejects an unresolvable argv entry without throwing', () => {
      const missing = path.join(boundaryDirOrThrow(), 'missing', 'install.js');
      expect(() => isDirectCliExecution(missing, installModuleUrl.href)).not.toThrow();
      expect(isDirectCliExecution(missing, installModuleUrl.href)).toBe(false);
    });

    it('BAD: rejects a missing argv entry', () => {
      expect(isDirectCliExecution(undefined, installModuleUrl.href)).toBe(false);
    });
  });

  describe('process-boundary dispatcher', () => {
    function capture(): {
      exitCodes: number[];
      errors: string[];
      exit: (code: number) => void;
      reportError: (message: string) => void;
    } {
      const exitCodes: number[] = [];
      const errors: string[] = [];
      return {
        exitCodes,
        errors,
        exit: (code: number) => exitCodes.push(code),
        reportError: (message: string) => errors.push(message),
      };
    }

    it.each([0, 1, 2])('HAPPY: exits with the runner code %i', async (code) => {
      const sink = capture();
      await dispatchCliEntrypoint(['x'], async () => code, sink.exit, sink.reportError);
      expect(sink.exitCodes).toEqual([code]);
      expect(sink.errors).toEqual([]);
    });

    it('BAD: reports an Error rejection deterministically and exits 1', async () => {
      const sink = capture();
      await dispatchCliEntrypoint(
        ['x'],
        async () => {
          throw new Error('boom');
        },
        sink.exit,
        sink.reportError,
      );
      expect(sink.exitCodes).toEqual([1]);
      expect(sink.errors).toEqual(['[error] flowguard CLI failed unexpectedly: boom']);
    });

    it('BAD: reports a non-Error rejection deterministically and exits 1', async () => {
      const sink = capture();
      await dispatchCliEntrypoint(
        ['x'],
        () => Promise.reject('plain failure'),
        sink.exit,
        sink.reportError,
      );
      expect(sink.exitCodes).toEqual([1]);
      expect(sink.errors).toEqual(['[error] flowguard CLI failed unexpectedly: plain failure']);
    });
  });
});
