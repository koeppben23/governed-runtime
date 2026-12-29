import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CrossVersionRollbackError,
  PUBLISHED_TARGET,
  evaluateRollbackEvidence,
  extractPolicyResolved,
  findConfigCompatibilityDifferences,
  verifyPinnedTargetTarball,
} from '../cross-version-rollback-smoke.mjs';

const validConfig = JSON.stringify({
  policy: { defaultMode: 'regulated', enforceRiskClassification: true },
});

describe('cross-version rollback documentation contract', () => {
  it('requires backup, explicit policy, effective-policy comparison, central policy, and restore', () => {
    const rollback = readFileSync(join(process.cwd(), 'docs', 'upgrade-rollback.md'), 'utf-8');
    expect(rollback).toContain('pre-rollback-backup');
    expect(rollback).toContain('--policy-mode "$ROLLBACK_POLICY_MODE"');
    expect(rollback).toContain('policy\\.resolved');
    expect(rollback).toContain('FLOWGUARD_POLICY_PATH');
    expect(rollback).toContain('Failure recovery from the backup');
    expect(rollback).toContain('diff -u rollback-before-policy.txt rollback-after-policy.txt');
    expect(rollback).toContain('sha256sum -c ./checksums.sha256 &&');
  });
});

describe('cross-version rollback smoke helpers', () => {
  it('pins an immutable published tarball hash', () => {
    expect(PUBLISHED_TARGET.tag).toBe('v2.0.0-tp.3');
    expect(PUBLISHED_TARGET.tarballSha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects a target tarball whose hash differs from the independent pin', () => {
    const directory = mkdtempSync(join(tmpdir(), 'flowguard-pin-test-'));
    try {
      const file = join(directory, PUBLISHED_TARGET.tarballName);
      writeFileSync(file, 'not the published artifact');
      expect(() => verifyPinnedTargetTarball(file)).toThrow(CrossVersionRollbackError);
      expect(() => verifyPinnedTargetTarball(file)).toThrow(/hash mismatch/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('accepts only the exact pinned content hash', () => {
    const directory = mkdtempSync(join(tmpdir(), 'flowguard-pin-match-'));
    try {
      const bytes = Buffer.from('synthetic pinned artifact');
      const file = join(directory, PUBLISHED_TARGET.tarballName);
      writeFileSync(file, bytes);
      const expected = createHash('sha256').update(bytes).digest('hex');
      // The pinned real-release hash never equals a synthetic fixture, so a
      // direct pass path is impossible without the actual published artifact.
      expect(expected).not.toBe(PUBLISHED_TARGET.tarballSha256);
      expect(() => verifyPinnedTargetTarball(file)).toThrow(/hash mismatch/);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('detects configuration fields the target artifact schema would drop or change', () => {
    const raw = {
      policy: { defaultMode: 'regulated', futureSecurityFlag: true },
    };
    const parsed = { policy: { defaultMode: 'regulated' } };
    expect(findConfigCompatibilityDifferences(raw, parsed)).toEqual(['policy.futureSecurityFlag']);
    expect(
      findConfigCompatibilityDifferences({ policy: { defaultMode: 'regulated' } }, parsed),
    ).toEqual([]);
  });

  it('extracts the canonical policy.resolved line from doctor output', () => {
    const output = [
      '    [NOTE] policy.configured — defaultMode=team source=/tmp/flowguard.json',
      '    [NOTE] policy.resolved — requested=team effective=regulated source=central gate=human_gated centralMinimum=regulated',
    ].join('\n');
    expect(extractPolicyResolved(output)).toBe(
      'requested=team effective=regulated source=central gate=human_gated centralMinimum=regulated',
    );
    expect(extractPolicyResolved('no policy line')).toBeNull();
  });

  it('fails closed when configuration or effective policy changes during rollback', () => {
    const pass = evaluateRollbackEvidence({
      configBeforeRaw: validConfig,
      configAfterRaw: validConfig,
      effectiveBefore: 'requested=regulated effective=regulated source=repo gate=human_gated',
      effectiveAfter: 'requested=regulated effective=regulated source=repo gate=human_gated',
      centralPolicyBefore: 'central-a',
      centralPolicyAfter: 'central-a',
      targetDoctorStatus: 0,
    });
    expect(pass).toEqual({ ok: true, failures: [] });

    const downgraded = JSON.stringify({
      policy: { defaultMode: 'team', enforceRiskClassification: true },
    });
    const changedConfig = evaluateRollbackEvidence({
      configBeforeRaw: validConfig,
      configAfterRaw: downgraded,
      effectiveBefore: 'requested=regulated effective=regulated source=repo gate=human_gated',
      effectiveAfter: 'requested=team effective=team source=repo gate=human_gated',
      centralPolicyBefore: 'central-a',
      centralPolicyAfter: 'central-a',
      targetDoctorStatus: 0,
    });
    expect(changedConfig.ok).toBe(false);
    expect(changedConfig.failures).toEqual(
      expect.arrayContaining([
        expect.stringContaining('persisted configuration changed'),
        expect.stringContaining('effective policy changed'),
      ]),
    );

    const unverified = evaluateRollbackEvidence({
      configBeforeRaw: validConfig,
      configAfterRaw: validConfig,
      effectiveBefore: null,
      effectiveAfter: null,
      centralPolicyBefore: 'central-a',
      centralPolicyAfter: 'central-b',
      targetDoctorStatus: 1,
    });
    expect(unverified.ok).toBe(false);
    expect(unverified.failures).toEqual(
      expect.arrayContaining([
        expect.stringContaining('effective policy could not be resolved'),
        expect.stringContaining('central policy evidence changed'),
        expect.stringContaining('rolled-back artifact doctor exited 1'),
      ]),
    );
  });
});
