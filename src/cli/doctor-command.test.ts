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
import { repoArgs, globalArgs, setupCliTestEnvironment } from './install-test-helpers.test.js';
import type { DoctorCheck } from './install-types.js';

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
      'flowguard install --host opencode --install-scope <repo|global> --core-tarball <path> --force',
    );
    expect(result).toContain('real install/repair');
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
      'flowguard install --host opencode --install-scope <repo|global> --core-tarball <path> --force',
    );
    expect(result).toContain('real install/repair');
  });

  it.each(['opencode', 'claude-code', 'codex'] as const)(
    'names the selected %s host in real install/repair and doctor recovery commands',
    (host) => {
      const result = formatDoctor([{ file: 'x', status: 'missing' }], host);
      expect(result).toContain(
        `flowguard install --host ${host} --install-scope <repo|global> --core-tarball <path> --force`,
      );
      expect(result).toContain(`flowguard doctor --host ${host} --install-scope <repo|global>`);
      expect(result).toContain('real install/repair');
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

  it('labels strict CI mode in the doctor summary', () => {
    const result = formatDoctor([{ file: 'x', status: 'warn' }], 'opencode', { strict: true });
    expect(result).toContain('Strict CI mode: HEALTHY is required');
  });

  it('separates installation checks from host registration and operational readiness', () => {
    const result = formatDoctor(
      [
        { file: 'x', status: 'ok' },
        { file: 'trust://opencode/runtime', status: 'info', detail: 'not verified' },
      ],
      'opencode',
    );
    expect(result).toContain('Installation and configuration checks:');
    expect(result).toContain('Host registration, capabilities, and trust projection:');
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

  it('permits warnings by default but rejects them in strict CI mode', () => {
    const checks: DoctorCheck[] = [
      { file: 'x', status: 'ok' },
      { file: 'y', status: 'warn', detail: 'runtime not verified' },
    ];
    expect(doctorExitCode(checks)).toBe(0);
    expect(doctorExitCode(checks, true)).toBe(1);
  });

  it('passes when strict mode sees only healthy actionable checks', () => {
    expect(doctorExitCode([{ file: 'x', status: 'ok' }], true)).toBe(0);
  });
});
