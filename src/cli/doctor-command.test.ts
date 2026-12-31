/**
 * @module cli/doctor-command.test
 * @description Contract tests for the doctor() public API.
 *
 * Verifies that doctor() never throws, always returns DoctorCheck[],
 * and correctly classifies missing/error artifacts on empty or partial
 * installations. Installed-artifact validation is exercised by owning suites.
 *
 * @test-policy HAPPY, BAD, CORNER
 */

import { describe, expect, it } from 'vitest';
import { doctor } from './doctor-command.js';
import { formatDoctor, doctorExitCode } from './install.js';
import { buildDoctorReadinessSummary } from './install-output.js';
import { repoArgs, globalArgs, setupCliTestEnvironment } from './install-test-helpers.test.js';
import { PACKAGE_VERSION, type DoctorCheck } from './install-types.js';

const VALID_STATUSES = [
  'ok',
  'missing',
  'modified',
  'unmanaged',
  'version_mismatch',
  'error',
  'warn',
  'info',
] as const;

function hasMissingFor(check: string, checks: DoctorCheck[]): boolean {
  return checks.some((c) => c.file?.includes(check) && c.status === 'missing');
}

function hasError(checks: DoctorCheck[]): boolean {
  return checks.some((c) => c.status === 'error');
}

setupCliTestEnvironment();

describe('doctor', () => {
  it('returns array without throwing on empty repo directory', async () => {
    const checks = await doctor(repoArgs({ action: 'doctor', installPlatform: 'opencode' }));
    expect(Array.isArray(checks)).toBe(true);
    expect(checks.length).toBeGreaterThan(0);
  });

  it('reports missing mandates on empty repo directory', async () => {
    const checks = await doctor(repoArgs({ action: 'doctor', installPlatform: 'opencode' }));
    expect(hasMissingFor('mandates', checks)).toBe(true);
  });

  it('reports config error on empty repo directory', async () => {
    const checks = await doctor(repoArgs({ action: 'doctor', installPlatform: 'opencode' }));
    expect(hasError(checks)).toBe(true);
  });

  it('returns checks for global scope without throwing', async () => {
    const checks = await doctor(globalArgs({ action: 'doctor', installPlatform: 'opencode' }));
    expect(Array.isArray(checks)).toBe(true);
    expect(checks.length).toBeGreaterThan(0);
  });

  it('all returned checks have valid status values', async () => {
    const checks = await doctor(repoArgs({ action: 'doctor', installPlatform: 'opencode' }));
    for (const check of checks) {
      expect(VALID_STATUSES).toContain(check.status);
    }
  });
});

describe('formatDoctor', () => {
  it('reports HEALTHY when all checks pass', () => {
    const result = formatDoctor([{ file: 'x', status: 'ok' }], 'opencode');
    expect(result).toContain('Status: HEALTHY');
    expect(result).toContain('1/1 actionable checks passed');
  });

  it('reports HEALTHY_WITH_WARNINGS with trust/context recovery', () => {
    const result = formatDoctor(
      [
        { file: 'x', status: 'ok' },
        { file: 'y', status: 'warn', detail: 'not verified' },
      ],
      'opencode',
    );
    expect(result).toContain('Status: HEALTHY_WITH_WARNINGS');
    expect(result).toContain('trust/context warning');
    expect(result).toContain('review check details');
  });

  it('reports HEALTHY_WITH_WARNINGS with shipped-executable reinstall recovery', () => {
    const result = formatDoctor(
      [
        { file: 'x', status: 'ok' },
        { file: 'node', status: 'warn', check: 'shipped-executable' },
        { file: 'y', status: 'warn' },
      ],
      'opencode',
    );
    expect(result).toContain('Status: HEALTHY_WITH_WARNINGS');
    expect(result).toContain('shipped-executable warning');
    expect(result).toContain(
      'npx --package <flowguard-core-tarball> flowguard install --host opencode --install-scope <repo|global> --core-tarball <flowguard-core-tarball>` (real install; add --force explicitly only if you intend to replace an existing installation)',
    );
    expect(result).toContain('trust/context warning');
  });

  it('reports NOT_VERIFIED when missing checks exist', () => {
    const result = formatDoctor(
      [
        { file: 'x', status: 'ok' },
        { file: 'y', status: 'missing' },
      ],
      'opencode',
    );
    expect(result).toContain('Status: NOT_VERIFIED');
    expect(result).toContain(
      'npx --package <flowguard-core-tarball> flowguard install --host opencode --install-scope <repo|global> --core-tarball <flowguard-core-tarball>',
    );
    expect(result).not.toMatch(/flowguard install[^\n→(.]*--force/);
    expect(result).toContain(
      'add --force explicitly only if you intend to replace an existing installation',
    );
  });

  it.each(['opencode', 'claude-code', 'codex'] as const)(
    'names the selected %s host in install and doctor recovery commands without auto-force',
    (host) => {
      const result = formatDoctor([{ file: 'x', status: 'missing' }], host, { scope: 'repo' });
      expect(result).toContain(
        `npx --package FLOWGUARD_INSTALLER_ARTIFACT flowguard install --host ${host} --install-scope repo --core-tarball ./flowguard-core-${PACKAGE_VERSION()}.tgz`,
      );
      expect(result).toContain(
        `npx --package FLOWGUARD_INSTALLER_ARTIFACT flowguard doctor --host ${host} --install-scope repo`,
      );
      expect(result).not.toMatch(/flowguard install[^\n→(.]*--force/);
      expect(result).toContain(
        'add --force explicitly only if you intend to replace an existing installation',
      );
      expect(result).toContain('only the target artifact');
    },
  );

  it('reports NOT_VERIFIED for empty check list', () => {
    const result = formatDoctor([], 'opencode');
    expect(result).toContain('Status: NOT_VERIFIED');
    expect(result).toContain('0/0 actionable checks passed');
  });

  it('names the selected host platform in recovery', () => {
    const result = formatDoctor(
      [{ file: 'x', status: 'warn', detail: 'not verified' }],
      'claude-code',
    );
    expect(result).toContain('Claude Code');
  });

  it('labels strict CI mode as an installation gate without claiming runtime readiness', () => {
    const result = formatDoctor(
      [
        { file: 'x', status: 'ok' },
        { file: 'trust://opencode/activation', status: 'warn', category: 'operational' },
      ],
      'opencode',
      { strict: true },
    );
    expect(result).toContain(
      'Strict CI mode: installation/configuration checks must pass; operational readiness warnings remain NOT_VERIFIED.',
    );
    expect(result).toContain('Strict CI gate: PASS');
  });

  it('distinguishes installed, configured, native-loaded, and operational readiness levels', () => {
    const checks: DoctorCheck[] = [
      { file: 'mandates.md', status: 'ok', readiness: 'installed' },
      { file: '.opencode/flowguard.json', status: 'ok', readiness: 'configured' },
      { file: 'trust://opencode/activation', status: 'ok', readiness: 'native-load' },
      {
        file: 'trust://opencode/runtime',
        status: 'warn',
        category: 'operational',
        readiness: 'operational',
      },
    ];
    expect(buildDoctorReadinessSummary(checks)).toEqual({
      installed: 'INSTALLED',
      configured: 'CONFIGURED',
      nativeLoad: 'NOT_VERIFIED',
      operational: 'NOT_VERIFIED',
    });
    const output = formatDoctor(checks, 'opencode');
    expect(output).toContain('Readiness levels:');
    expect(output).toContain('Installed: INSTALLED');
    expect(output).toContain('Configured: CONFIGURED');
    expect(output).toContain('Native host loaded: NOT_VERIFIED');
    expect(output).toContain('Operational readiness: NOT_VERIFIED');
    expect(output).not.toContain('Native host loaded: LOADED');
    expect(output).not.toContain('Operational readiness: READY');
  });

  it('counts one finding against every readiness level it affects', () => {
    const checks: DoctorCheck[] = [
      { file: 'mandates.md', status: 'ok', readiness: 'installed' },
      {
        file: '.claude/flowguard-plugin/.claude-plugin/plugin.json',
        status: 'missing',
        readiness: 'native-load',
        alsoAffects: ['installed'],
      },
    ];
    expect(buildDoctorReadinessSummary(checks)).toEqual({
      installed: 'INCOMPLETE',
      configured: 'NOT_VERIFIED',
      nativeLoad: 'BLOCKED',
      operational: 'NOT_VERIFIED',
    });
  });

  it('reports incomplete, invalid, and blocked readiness without conflating stages', () => {
    const checks: DoctorCheck[] = [
      { file: 'mandates.md', status: 'missing', readiness: 'installed' },
      { file: '.opencode/flowguard.json', status: 'error', readiness: 'configured' },
      { file: 'trust://opencode/activation', status: 'missing', readiness: 'native-load' },
      {
        file: 'trust://opencode/runtime',
        status: 'error',
        category: 'operational',
        readiness: 'operational',
      },
    ];
    expect(buildDoctorReadinessSummary(checks)).toEqual({
      installed: 'INCOMPLETE',
      configured: 'INVALID',
      nativeLoad: 'BLOCKED',
      operational: 'BLOCKED',
    });
    const output = formatDoctor(checks, 'opencode');
    expect(output).toContain('Installed: INCOMPLETE');
    expect(output).toContain('Configured: INVALID');
    expect(output).toContain('Native host loaded: BLOCKED');
    expect(output).toContain('Operational readiness: BLOCKED');
  });

  it('separates installation checks from host registration and operational readiness', () => {
    const result = formatDoctor(
      [
        { file: 'x', status: 'ok' },
        { file: 'trust://opencode/runtime', status: 'info', detail: 'not verified' },
        {
          file: 'trust://opencode/activation',
          status: 'warn',
          category: 'operational',
          detail: 'configured; runtime load not verified',
        },
      ],
      'opencode',
    );
    expect(result).toContain('Installation and configuration checks:');
    expect(result).toContain('Host registration, capabilities, and trust projection:');
    expect(result).toContain('Operational readiness checks:');
    expect(result).toContain('Readiness: installation/configuration checks do not prove');
  });
});

describe('doctorExitCode', () => {
  it('fails closed for no actionable checks or an error status', () => {
    expect(doctorExitCode([])).toBe(1);
    expect(doctorExitCode([{ file: 'x', status: 'info' }])).toBe(1);
    expect(doctorExitCode([{ file: 'x', status: 'missing' }])).toBe(1);
    expect(doctorExitCode([{ file: 'x', status: 'error' }], true)).toBe(1);
  });

  it('permits warnings by default and rejects installation warnings in strict CI mode', () => {
    const checks: DoctorCheck[] = [
      { file: 'x', status: 'ok' },
      { file: 'y', status: 'warn', detail: 'reviewer agent missing frontmatter' },
    ];
    expect(doctorExitCode(checks)).toBe(0);
    expect(doctorExitCode(checks, true)).toBe(1);
  });

  it('allows honest operational readiness warnings in strict CI mode while reporting them', () => {
    const checks: DoctorCheck[] = [
      { file: 'x', status: 'ok' },
      {
        file: 'trust://opencode/activation',
        status: 'warn',
        category: 'operational',
        detail: 'runtime load NOT_VERIFIED',
      },
    ];
    expect(doctorExitCode(checks)).toBe(0);
    expect(doctorExitCode(checks, true)).toBe(0);
    const output = formatDoctor(checks, 'opencode', { strict: true });
    expect(output).toContain('Status: HEALTHY_WITH_WARNINGS');
    expect(output).toContain('Operational readiness checks:');
    expect(output).toContain('NOT_VERIFIED');
    expect(output).toContain('Strict CI gate: PASS');
  });

  it('fails strict mode for operational errors even when installation checks pass', () => {
    const checks: DoctorCheck[] = [
      { file: 'x', status: 'ok' },
      { file: 'y', status: 'error', category: 'operational' },
    ];
    expect(doctorExitCode(checks, true)).toBe(1);
    expect(formatDoctor(checks, 'opencode', { strict: true })).toContain('Strict CI gate: FAIL');
  });

  it('passes when strict mode sees only healthy actionable checks', () => {
    expect(doctorExitCode([{ file: 'x', status: 'ok' }], true)).toBe(0);
  });
});
