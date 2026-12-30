import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CrossVersionRollbackError,
  PUBLISHED_TARGET,
  evaluateRollbackEvidence,
  parseTargetPolicyEvidence,
  verifyPinnedTargetTarball,
} from '../cross-version-rollback-smoke.mjs';

const validConfig = JSON.stringify({
  policy: { defaultMode: 'regulated', enforceRiskClassification: true },
});
const validPolicy = {
  requested: 'regulated',
  effective: 'regulated',
  source: 'repo',
  gate: 'human_gated',
  degradedReason: null,
  resolutionReason: null,
  centralMinimum: null,
};

describe('cross-version rollback documentation contract', () => {
  it('fixes one host/scope/config path and requires preflight, no-restart, and validated backup restore', () => {
    const rollback = readFileSync(
      join(process.cwd(), 'docs', 'upgrade-rollback.md'),
      'utf-8',
    ).replace(/\r\n/g, '\n');
    const start = rollback.indexOf('### Standard Rollback');
    const end = rollback.indexOf('\n---\n\n## Artifact Management', start);
    const section = rollback.slice(start, end);
    expect(section).toContain('CONFIG=.opencode/flowguard.json');
    expect(section).toContain('--install-scope repo');
    const codeBlocks = [...section.matchAll(/```(?:bash|powershell)\n([\s\S]*?)```/g)].map(
      (match) => match[1] ?? '',
    );
    expect(codeBlocks.length).toBeGreaterThan(5);
    for (const block of codeBlocks) {
      expect(block).not.toContain('--install-scope global');
      expect(block).not.toContain('~/.config/opencode/flowguard.json');
    }
    expect(section).toContain('stop the OpenCode host');
    expect(section).toContain('CURRENT_TARBALL');
    expect(section).toContain('TARGET_TARBALL');
    expect(section).toContain('checksums-current.sha256');
    expect(section).toContain('checksums-target.sha256');
    expect(section).toContain('inspect --rollback-preflight');
    expect(section).toContain('--policy-mode "$ROLLBACK_POLICY_MODE"');
    expect(section).toContain('--no-restart-host');
    expect(section).toContain('EXPECTED_SHA256');
    expect(section).toContain('ROLLBACK_EFFECTIVE_MODE');
    expect(section).toContain('Get-PolicyBaseline');
    expect(section).toContain('CURRENT_CONFIG_INVALID');
    const normalizedSection = section.replace(/\s+/g, ' ');
    expect(normalizedSection).toContain('materialized only to the preflight effective target mode');
    expect(normalizedSection).toContain('entire `policy` section is omitted');
    expect(section).toContain('if (-not $beforeMode -and $afterMode)');
    expect(section).toContain('FLOWGUARD_POLICY_PATH');
    expect(section).toContain('rollback-central-policy.sha256');
    expect(section).toContain('sha256sum -c "$BACKUP.sha256"');
    expect(section).toContain('RESTORE_TMP="${CONFIG}.restore.$$"');
    expect(section.indexOf('sha256sum -c "$BACKUP.sha256"')).toBeLessThan(
      section.indexOf('cp "$BACKUP" "$RESTORE_TMP"'),
    );
    expect(section).toContain('policy.current');
    expect(section).toContain('policy.target');
    expect(section).toContain('policyComparison:');
    expect(section).toContain(
      'Compare-Object (Get-PolicyBaseline rollback-preflight-before.txt) (Get-PolicyBaseline rollback-preflight-after.txt)',
    );
    expect(section).toContain('stop active host work');
    const bashFlow = codeBlocks.find(
      (block) =>
        block.includes('ROLLBACK_POLICY_MODE') &&
        block.includes('assert_bound_manifest "$CURRENT_TARBALL"'),
    );
    expect(bashFlow).toBeDefined();
    if (bashFlow !== undefined) {
      const preflight = bashFlow.indexOf('inspect --rollback-preflight');
      const install = bashFlow.indexOf('flowguard install');
      expect(preflight).toBeGreaterThan(-1);
      expect(install).toBeGreaterThan(preflight);
      expect(bashFlow.indexOf('assert_bound_manifest "$CURRENT_TARBALL"')).toBeLessThan(preflight);
      expect(bashFlow.indexOf('assert_bound_manifest "$TARGET_TARBALL"')).toBeGreaterThan(
        preflight,
      );
      expect(bashFlow.indexOf('assert_bound_manifest "$TARGET_TARBALL"')).toBeLessThan(install);
      const bashCentralCapture = bashFlow.indexOf(
        'sha256sum "$FLOWGUARD_POLICY_PATH" > rollback-central-policy.sha256',
      );
      expect(bashCentralCapture).toBeGreaterThan(-1);
      expect(bashCentralCapture).toBeLessThan(preflight);
      expect(bashCentralCapture).toBeLessThan(install);
    }
    const bashVerifyFlow = codeBlocks.find((block) =>
      block.includes('rollback-preflight-after.txt'),
    );
    expect(bashVerifyFlow).toBeDefined();
    if (bashVerifyFlow !== undefined) {
      const bashCentralVerify = bashVerifyFlow.indexOf(
        'sha256sum -c rollback-central-policy.sha256',
      );
      expect(bashCentralVerify).toBeGreaterThan(-1);
      expect(bashCentralVerify).toBeLessThan(bashVerifyFlow.indexOf('flowguard doctor'));
    }
    const powershellFlow = codeBlocks.find(
      (block) =>
        block.includes('inspect --rollback-preflight') &&
        block.includes('function Assert-BoundManifest') &&
        block.includes('flowguard install'),
    );
    expect(powershellFlow).toBeDefined();
    if (powershellFlow !== undefined) {
      expect(powershellFlow).toContain('Assert-BoundManifest $CURRENT_TARBALL');
      expect(powershellFlow).toContain('Assert-BoundManifest $TARGET_TARBALL');
      expect(powershellFlow).toContain('--no-restart-host');
      expect(powershellFlow.indexOf('Assert-BoundManifest $CURRENT_TARBALL')).toBeLessThan(
        powershellFlow.indexOf('inspect --rollback-preflight'),
      );
      expect(powershellFlow.indexOf('Assert-BoundManifest $TARGET_TARBALL')).toBeGreaterThan(
        powershellFlow.indexOf('inspect --rollback-preflight'),
      );
      const powershellCentralCapture = powershellFlow.indexOf(
        'Set-Content rollback-central-policy.sha256',
      );
      expect(powershellCentralCapture).toBeGreaterThan(-1);
      expect(powershellCentralCapture).toBeLessThan(
        powershellFlow.indexOf('inspect --rollback-preflight'),
      );
      expect(powershellCentralCapture).toBeLessThan(powershellFlow.indexOf('flowguard install'));
    }
    const powershellVerifyFlow = codeBlocks.find((block) =>
      block.includes('Get-PolicyBaseline rollback-preflight-before.txt'),
    );
    expect(powershellVerifyFlow).toBeDefined();
    if (powershellVerifyFlow !== undefined) {
      expect(powershellVerifyFlow).toContain('Central policy changed during rollback');
      expect(powershellVerifyFlow.indexOf('rollback-central-policy.sha256')).toBeLessThan(
        powershellVerifyFlow.indexOf('flowguard doctor'),
      );
    }
  });

  it('captures the central policy digest before rollback mutation in the smoke script', () => {
    const source = readFileSync(
      join(process.cwd(), 'scripts', 'cross-version-rollback-smoke.mjs'),
      'utf-8',
    );
    const start = source.indexOf('async function runPositiveCentralUpliftScenario');
    const end = source.indexOf('function runNegativeCentralPolicyMutationScenario', start);
    const scenario = source.slice(start, end);
    const capture = scenario.indexOf('const centralPolicyBefore = sha256File(centralPolicyPath);');
    const rollback = scenario.indexOf('runRollbackInstall(');
    expect(capture).toBeGreaterThan(-1);
    expect(rollback).toBeGreaterThan(capture);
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

  it('detects a central policy file changed during rollback', () => {
    const result = evaluateRollbackEvidence({
      configBeforeRaw: validConfig,
      configAfterRaw: validConfig,
      currentPolicy: validPolicy,
      targetPolicyBefore: validPolicy,
      targetPolicyAfter: { ...validPolicy },
      protectionClassificationBefore: 'equal',
      centralPolicyBefore: 'central-before',
      centralPolicyAfter: 'central-after',
      targetDoctorStatus: 0,
    });
    expect(result).toEqual({
      ok: false,
      failures: ['central policy evidence changed during rollback'],
    });
  });

  it('requires a real structured target policy line', () => {
    const line =
      'policy.target — requested=team effective=regulated source=central gate=human_gated resolutionReason=repo_weaker_than_central centralMinimum=regulated';
    expect(parseTargetPolicyEvidence(line)).toEqual({
      requested: 'team',
      effective: 'regulated',
      source: 'central',
      gate: 'human_gated',
      degradedReason: null,
      resolutionReason: 'repo_weaker_than_central',
      centralMinimum: 'regulated',
    });
    expect(parseTargetPolicyEvidence('cannot resolve effective policy')).toBeNull();
    expect(parseTargetPolicyEvidence('policy.target — error')).toBeNull();
  });

  it('fails closed when identical error strings replace real policy evidence', () => {
    const result = evaluateRollbackEvidence({
      configBeforeRaw: validConfig,
      configAfterRaw: validConfig,
      currentPolicy: validPolicy,
      targetPolicyBefore: 'cannot resolve effective policy before rollback',
      targetPolicyAfter: 'cannot resolve effective policy before rollback',
      protectionClassificationBefore: 'equal',
      centralPolicyBefore: 'central-a',
      centralPolicyAfter: 'central-a',
      targetDoctorStatus: 0,
    });
    expect(result.ok).toBe(false);
    expect(result.failures).toContain(
      'target runtime effective policy could not be resolved before or after rollback',
    );
  });

  it('allows only the planned implicit-default mode materialization during central uplift', () => {
    const beforeConfig = JSON.stringify({
      schemaVersion: 'v1',
      policy: { enforceRiskClassification: true },
    });
    const afterConfig = JSON.stringify({
      schemaVersion: 'v1',
      policy: { defaultMode: 'regulated', enforceRiskClassification: true },
    });
    const beforePolicy = {
      requested: 'team',
      effective: 'regulated',
      source: 'central',
      gate: 'human_gated',
      degradedReason: null,
      resolutionReason: 'default_weaker_than_central',
      centralMinimum: 'regulated',
    };
    const afterPolicy = {
      requested: 'regulated',
      effective: 'regulated',
      source: 'repo',
      gate: 'human_gated',
      degradedReason: null,
      resolutionReason: null,
      centralMinimum: 'regulated',
    };
    const base = {
      configBeforeRaw: beforeConfig,
      configAfterRaw: afterConfig,
      currentPolicy: beforePolicy,
      targetPolicyBefore: beforePolicy,
      targetPolicyAfter: afterPolicy,
      protectionClassificationBefore: 'equal',
      centralPolicyBefore: 'central-a',
      centralPolicyAfter: 'central-a',
      targetDoctorStatus: 0,
    };
    expect(evaluateRollbackEvidence(base).ok).toBe(false);
    expect(
      evaluateRollbackEvidence({
        ...base,
        allowImplicitDefaultModeMaterialization: true,
      }),
    ).toEqual({ ok: true, failures: [] });
    const wrongMode = evaluateRollbackEvidence({
      ...base,
      configAfterRaw: JSON.stringify({
        schemaVersion: 'v1',
        policy: { defaultMode: 'team', enforceRiskClassification: true },
      }),
      targetPolicyAfter: { ...afterPolicy, requested: 'team', effective: 'team' },
      allowImplicitDefaultModeMaterialization: true,
    });
    expect(wrongMode.ok).toBe(false);
    expect(wrongMode.failures).toEqual(
      expect.arrayContaining([expect.stringContaining('persisted configuration changed')]),
    );
    const unrelatedChange = evaluateRollbackEvidence({
      ...base,
      configAfterRaw: JSON.stringify({
        schemaVersion: 'v1',
        policy: { defaultMode: 'regulated', enforceRiskClassification: false },
      }),
      allowImplicitDefaultModeMaterialization: true,
    });
    expect(unrelatedChange.ok).toBe(false);
    expect(unrelatedChange.failures).toContain('persisted configuration changed during rollback');

    const missingPolicyBefore = JSON.stringify({ schemaVersion: 'v1' });
    const missingPolicyAfter = JSON.stringify({
      schemaVersion: 'v1',
      policy: { defaultMode: 'regulated' },
    });
    const missingPolicyBase = {
      ...base,
      configBeforeRaw: missingPolicyBefore,
      configAfterRaw: missingPolicyAfter,
    };
    expect(evaluateRollbackEvidence(missingPolicyBase).ok).toBe(false);
    expect(
      evaluateRollbackEvidence({
        ...missingPolicyBase,
        allowImplicitDefaultModeMaterialization: true,
      }).ok,
    ).toBe(false);
  });

  it('accepts matching configuration and structured target policy evidence', () => {
    const result = evaluateRollbackEvidence({
      configBeforeRaw: validConfig,
      configAfterRaw: validConfig,
      currentPolicy: validPolicy,
      targetPolicyBefore: validPolicy,
      targetPolicyAfter: { ...validPolicy },
      protectionClassificationBefore: 'equal',
      centralPolicyBefore: 'central-a',
      centralPolicyAfter: 'central-a',
      targetDoctorStatus: 0,
    });
    expect(result).toEqual({ ok: true, failures: [] });

    const stronger = evaluateRollbackEvidence({
      configBeforeRaw: validConfig,
      configAfterRaw: validConfig,
      currentPolicy: validPolicy,
      targetPolicyBefore: validPolicy,
      targetPolicyAfter: validPolicy,
      protectionClassificationBefore: 'stronger',
      centralPolicyBefore: 'central-a',
      centralPolicyAfter: 'central-a',
      targetDoctorStatus: 0,
    });
    expect(stronger.ok).toBe(true);
  });

  it('fails closed when configuration, policy, central evidence, or doctor status changes', () => {
    const downgraded = JSON.stringify({
      policy: { defaultMode: 'team', enforceRiskClassification: true },
    });
    const changedConfig = evaluateRollbackEvidence({
      configBeforeRaw: validConfig,
      configAfterRaw: downgraded,
      currentPolicy: validPolicy,
      targetPolicyBefore: validPolicy,
      targetPolicyAfter: { ...validPolicy, requested: 'team', effective: 'team' },
      protectionClassificationBefore: 'equal',
      centralPolicyBefore: 'central-a',
      centralPolicyAfter: 'central-a',
      targetDoctorStatus: 0,
    });
    expect(changedConfig.ok).toBe(false);
    expect(changedConfig.failures).toEqual(
      expect.arrayContaining([
        expect.stringContaining('persisted configuration changed'),
        expect.stringContaining('target runtime effective policy changed'),
      ]),
    );
    const weaker = evaluateRollbackEvidence({
      configBeforeRaw: validConfig,
      configAfterRaw: validConfig,
      currentPolicy: validPolicy,
      targetPolicyBefore: { ...validPolicy, requested: 'team', effective: 'team' },
      targetPolicyAfter: { ...validPolicy, requested: 'team', effective: 'team' },
      protectionClassificationBefore: 'weaker',
      centralPolicyBefore: 'central-a',
      centralPolicyAfter: 'central-a',
      targetDoctorStatus: 0,
    });
    expect(weaker.ok).toBe(false);
    expect(weaker.failures).toContain(
      'target runtime protection is weaker relative to the current runtime baseline',
    );
    const missingBaseline = evaluateRollbackEvidence({
      configBeforeRaw: validConfig,
      configAfterRaw: validConfig,
      currentPolicy: null,
      targetPolicyBefore: validPolicy,
      targetPolicyAfter: validPolicy,
      protectionClassificationBefore: 'equal',
      centralPolicyBefore: 'central-a',
      centralPolicyAfter: 'central-a',
      targetDoctorStatus: 0,
    });
    expect(missingBaseline.ok).toBe(false);
    expect(missingBaseline.failures).toContain(
      'current runtime effective security baseline could not be resolved',
    );
    const unverified = evaluateRollbackEvidence({
      configBeforeRaw: validConfig,
      configAfterRaw: validConfig,
      currentPolicy: validPolicy,
      targetPolicyBefore: null,
      targetPolicyAfter: null,
      protectionClassificationBefore: 'incomparable',
      centralPolicyBefore: 'central-a',
      centralPolicyAfter: 'central-b',
      targetDoctorStatus: 1,
    });
    expect(unverified.ok).toBe(false);
    expect(unverified.failures).toEqual(
      expect.arrayContaining([
        expect.stringContaining('target runtime effective policy could not be resolved'),
        expect.stringContaining('target runtime protection is incomparable'),
        expect.stringContaining('central policy evidence changed'),
        expect.stringContaining('rolled-back artifact doctor exited 1'),
      ]),
    );
  });
});

// Keep createHash imported for parity with the pinned-artifact helper tests.
void createHash;
