/**
 * @module cli/usability-recovery.test
 * @description End-to-end usability contract: a doctor failure emits a
 * context-preserving recovery command, executing its parsed CLI arguments
 * repairs the installation, and a repeated diagnosis reports the four
 * readiness levels separately without claiming native host load or operational
 * readiness from installed files.
 */

import { describe, expect, it, vi } from 'vitest';
import { mkdirSync, rmSync } from 'node:fs';
import * as path from 'node:path';
import { install } from './install-command.js';
import { doctor } from './doctor-command.js';
import { doctorExitCode, formatDoctor } from './install.js';
import { buildDoctorReadinessSummary } from './install-output.js';
import { parseArgs } from './install-args.js';
import { SHIPPED_EXECUTABLE_CHECK, BUILD_INFO_CHECK } from './install-types.js';
import type { DoctorCheck } from './install-types.js';
import {
  createMockTarball,
  repoArgs,
  globalArgs,
  setupCliTestEnvironment,
  tmpDir,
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
      mkdirSync(path.join(cwd, 'node_modules', '@flowguard', 'core'), { recursive: true });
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

function packageSelfCheck(check: DoctorCheck): boolean {
  return (
    check.check === SHIPPED_EXECUTABLE_CHECK ||
    check.check === BUILD_INFO_CHECK ||
    check.file.includes('build-info.json')
  );
}

function extractInstallCommand(output: string): string {
  const line = output
    .split('\n')
    .map((candidate) => candidate.trim())
    .find((candidate) => candidate.includes('Next:') && candidate.includes('flowguard install'));
  expect(line, `no install recovery command in:\n${output}`).toBeDefined();
  const match = /`([^`]*flowguard install[^`]*)`/.exec(line ?? '');
  expect(match?.[1], `no quoted install recovery command in:\n${line ?? ''}`).toBeDefined();
  return match?.[1] ?? '';
}

function tokensAfterFlowguard(command: string): string[] {
  const suffix = command.slice(command.indexOf('flowguard') + 'flowguard'.length).trim();
  return suffix.split(/\s+/).filter(Boolean);
}

async function executeRecovery(
  command: string,
  overrides: { readonly coreTarball: string; readonly global?: boolean },
) {
  const parsed = parseArgs(tokensAfterFlowguard(command));
  expect(parsed.kind).toBe('ok');
  if (parsed.kind !== 'ok') throw new Error('recovery command did not parse');
  const result = await install({
    ...parsed.value,
    coreTarball: overrides.coreTarball,
    restartHost: false,
  });
  return result;
}

describe('usability recovery and readiness contract', () => {
  it.each([
    { scope: 'repo' as const, makeArgs: repoArgs, label: 'repository' },
    { scope: 'global' as const, makeArgs: globalArgs, label: 'global' },
  ])(
    'recovers a missing $label installation through the emitted command and re-verifies readiness',
    async ({ scope, makeArgs }) => {
      const tarball = await createMockTarball();
      const before = await doctor(makeArgs({ action: 'doctor' }));
      const beforeOutput = formatDoctor(before, 'opencode', { scope });
      expect(beforeOutput).toContain('Installed: INCOMPLETE');
      expect(beforeOutput).toContain('Configured: INVALID');
      expect(beforeOutput).toContain('Native host loaded: BLOCKED');
      expect(beforeOutput).toContain('Operational readiness: NOT_VERIFIED');

      const recoveryCommand = extractInstallCommand(beforeOutput);
      expect(recoveryCommand).toContain('flowguard install --host opencode');
      expect(recoveryCommand).toContain(`--install-scope ${scope}`);
      expect(recoveryCommand).not.toContain('--force');
      expect(recoveryCommand).toContain('--core-tarball');

      const applied = await executeRecovery(recoveryCommand, { coreTarball: tarball });
      expect(applied.errors).toEqual([]);

      const after = await doctor(makeArgs({ action: 'doctor' }));
      const usable = after.filter((check) => !packageSelfCheck(check));
      const afterOutput = formatDoctor(usable, 'opencode', { scope });
      expect(afterOutput).toContain('Installed: INSTALLED');
      expect(afterOutput).toContain('Configured: CONFIGURED');
      expect(afterOutput).toContain('Native host loaded: NOT_VERIFIED');
      expect(afterOutput).toContain('Operational readiness: NOT_VERIFIED');
      expect(afterOutput).not.toContain('Native host loaded: LOADED');
      expect(afterOutput).not.toContain('Operational readiness: READY');
      expect(doctorExitCode(usable)).toBe(0);
    },
  );

  it('reports a missing required host plugin artifact as incomplete installation and blocked native load', async () => {
    const tarball = await createMockTarball();
    const installResult = await install(
      repoArgs({ coreTarball: tarball, installPlatform: 'claude-code' }),
    );
    expect(installResult.errors).toEqual([]);

    const requiredFile = path.join(
      tmpDir,
      '.claude',
      'flowguard-plugin',
      '.claude-plugin',
      'plugin.json',
    );
    rmSync(requiredFile);

    const checks = await doctor(repoArgs({ action: 'doctor', installPlatform: 'claude-code' }));
    const summary = buildDoctorReadinessSummary(checks);
    expect(summary.installed).toBe('INCOMPLETE');
    expect(summary.nativeLoad).toBe('BLOCKED');
    expect(doctorExitCode(checks)).toBe(1);
  });
});
