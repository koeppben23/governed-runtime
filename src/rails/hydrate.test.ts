/**
 * @module hydrate.test
 * @test-policy HAPPY, BAD, CORNER — targets applyHydrateOverrides, input validation,
 * activeChecks fallback, phaseRuleContent, defaults via ?? operators.
 */
import { describe, it, expect, vi } from 'vitest';
import {
  executeHydrate,
  applyHydrateOverrides,
  resolveTerminalHydrate,
  type HydrateInput,
} from './hydrate.js';
import { isCommandAllowed } from '../machine/commands.js';

vi.mock('../machine/commands.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../machine/commands.js')>();
  return { ...actual, isCommandAllowed: vi.fn(actual.isCommandAllowed) };
});
import type { RailContext } from './types.js';
import {
  FIXED_TIME,
  FIXED_SESSION_UUID,
  FIXED_FINGERPRINT,
  DECISION_IDENTITY_INITIATOR,
  makeState,
} from '../fixtures.js';
import { getPolicyPreset } from '../config/policy.js';
import { defaultProfileRegistry } from '../config/profile.js';
import { hashText } from '../shared/hashing.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const digestFn = hashText;

const baseCtx: RailContext = {
  now: () => FIXED_TIME,
  digest: digestFn,
  policy: getPolicyPreset('solo'),
};

function minimalInput(overrides?: {
  session?: Partial<HydrateInput['session']>;
  policy?: Partial<HydrateInput['policy']>;
  profile?: Partial<HydrateInput['profile']>;
}): HydrateInput {
  return {
    session: {
      sessionId: FIXED_SESSION_UUID,
      worktree: '/tmp/test-repo',
      fingerprint: FIXED_FINGERPRINT,
      ...overrides?.session,
    },
    policy: { ...overrides?.policy },
    profile: { ...overrides?.profile },
  };
}

function hydrateNew(input: HydrateInput, ctx = baseCtx) {
  return executeHydrate(null, input, ctx);
}

/** Asserts result is ok and returns the state for further assertions. */
function expectOk(result: ReturnType<typeof executeHydrate>) {
  expect(result.kind).toBe('ok');
  if (result.kind !== 'ok') throw new Error('unreachable — assertion above fails first');
  return result.state;
}

/** Asserts result is blocked with the expected code. */
function expectBlocked(result: ReturnType<typeof executeHydrate>, code: string) {
  expect(result.kind).toBe('blocked');
  if (result.kind === 'blocked') expect(result.code).toBe(code);
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('hydrate rail unit tests', () => {
  // ─── Input Validation ─────────────────────────────────────────────────

  describe('input validation', () => {
    it('blocks on empty sessionId', () => {
      const result = hydrateNew(minimalInput({ session: { sessionId: '' } }));
      expectBlocked(result, 'MISSING_SESSION_ID');
    });

    it('blocks on whitespace-only sessionId', () => {
      const result = hydrateNew(minimalInput({ session: { sessionId: '   ' } }));
      expectBlocked(result, 'MISSING_SESSION_ID');
    });

    it('blocks on empty worktree', () => {
      const result = hydrateNew(minimalInput({ session: { worktree: '' } }));
      expectBlocked(result, 'MISSING_WORKTREE');
    });

    it('blocks on whitespace-only worktree (trim branch)', () => {
      const result = hydrateNew(minimalInput({ session: { worktree: '   \t  ' } }));
      expectBlocked(result, 'MISSING_WORKTREE');
    });

    it('blocks on missing fingerprint', () => {
      const result = hydrateNew(minimalInput({ session: { fingerprint: '' } }));
      expectBlocked(result, 'INVALID_FINGERPRINT');
    });

    it('blocks on short fingerprint (regex anchor)', () => {
      const result = hydrateNew(minimalInput({ session: { fingerprint: 'a1b2c3' } }));
      expectBlocked(result, 'INVALID_FINGERPRINT');
    });

    it('blocks on uppercase fingerprint', () => {
      const result = hydrateNew(
        minimalInput({ session: { fingerprint: 'A1B2C3D4E5F6A1B2C3D4E5F6' } }),
      );
      expectBlocked(result, 'INVALID_FINGERPRINT');
    });

    it('blocks when fingerprint has correct chars but wrong length (25 chars)', () => {
      const result = hydrateNew(
        minimalInput({ session: { fingerprint: 'a1b2c3d4e5f6a1b2c3d4e5f6a' } }),
      );
      expectBlocked(result, 'INVALID_FINGERPRINT');
    });

    it('blocks when fingerprint has non-hex chars (regex char class)', () => {
      const result = hydrateNew(
        minimalInput({ session: { fingerprint: 'a1b2c3d4e5g6a1b2c3d4e5f6' } }),
      );
      expectBlocked(result, 'INVALID_FINGERPRINT');
    });

    it('accepts valid worktree with leading/trailing whitespace (trim passes)', () => {
      const result = hydrateNew(minimalInput({ session: { worktree: '  /tmp/repo  ' } }));
      expect(result.kind).toBe('ok');
    });
  });

  // ─── Idempotent Path ──────────────────────────────────────────────────

  describe('idempotent existing state', () => {
    it('returns existing state unchanged when state is not null', () => {
      const existing = makeState('TICKET');
      const result = executeHydrate(existing, minimalInput(), baseCtx);
      const state = expectOk(result);
      expect(state).toBe(existing);
    });

    it('explicit reclassification updates claim but preserves a blocked riskGate', () => {
      const existing = makeState('IMPLEMENTATION', {
        claimedTaskClass: 'TRIVIAL',
        riskGate: {
          status: 'blocked',
          code: 'RISK_CLASSIFICATION_MISMATCH',
          message: 'blocked',
          blockedAt: FIXED_TIME,
          lastDecisionId: 'RISK-1',
        },
      });
      const result = executeHydrate(
        existing,
        minimalInput({ session: { claimedTaskClass: 'HIGH-RISK' } }),
        baseCtx,
      );
      const state = expectOk(result);
      expect(state).not.toBe(existing);
      expect(state.claimedTaskClass).toBe('HIGH-RISK');
      expect(state.riskGate).toEqual({
        status: 'blocked',
        code: 'RISK_CLASSIFICATION_MISMATCH',
        message: 'blocked',
        blockedAt: FIXED_TIME,
        lastDecisionId: 'RISK-1',
      });
    });

    it('explicit reclassification never lowers an existing claim', () => {
      const existing = makeState('TICKET', { claimedTaskClass: 'STANDARD' });
      const result = executeHydrate(
        existing,
        minimalInput({ session: { claimedTaskClass: 'TRIVIAL' } }),
        baseCtx,
      );
      const state = expectOk(result);
      expect(state.claimedTaskClass).toBe('STANDARD');
    });

    it('an existing session without a claim accepts an explicit escalation', () => {
      const existing = makeState('TICKET');
      const result = executeHydrate(
        existing,
        minimalInput({ session: { claimedTaskClass: 'HIGH-RISK' } }),
        baseCtx,
      );
      const state = expectOk(result);
      expect(state.claimedTaskClass).toBe('HIGH-RISK');
    });
  });

  // ─── applyHydrateOverrides ────────────────────────────────────────────

  describe('applyHydrateOverrides', () => {
    it('applies review budget overrides when provided', () => {
      const result = hydrateNew(minimalInput({ policy: { reviewBudget: { plan: 5 } } }));
      const state = expectOk(result);
      expect(state.policySnapshot.reviewBudget.plan).toBe(5);
    });

    it('preserves the base plan budget when override is undefined', () => {
      const result = hydrateNew(minimalInput({ policy: {} }));
      const state = expectOk(result);
      expect(state.policySnapshot.reviewBudget.plan).toBe(baseCtx.policy!.reviewBudget.plan);
    });

    it('applies implementation review budget override when provided', () => {
      const result = hydrateNew(minimalInput({ policy: { reviewBudget: { implementation: 7 } } }));
      const state = expectOk(result);
      expect(state.policySnapshot.reviewBudget.implementation).toBe(7);
    });

    it('applies risk-classification policy overrides when provided', () => {
      const result = hydrateNew(
        minimalInput({
          policy: { enforceRiskClassification: true },
        }),
      );
      const state = expectOk(result);
      expect(state.policySnapshot.enforceRiskClassification).toBe(true);
    });

    it('stores claimedTaskClass as a claim on new sessions', () => {
      const result = hydrateNew(minimalInput({ session: { claimedTaskClass: 'STANDARD' } }));
      const state = expectOk(result);
      expect(state.claimedTaskClass).toBe('STANDARD');
    });

    it('preserves the base implementation budget when override is undefined', () => {
      const result = hydrateNew(minimalInput({ policy: {} }));
      const state = expectOk(result);
      expect(state.policySnapshot.reviewBudget.implementation).toBe(
        baseCtx.policy!.reviewBudget.implementation,
      );
    });

    it('applies identityProviderMode override', () => {
      const result = hydrateNew(minimalInput({ policy: { identityProviderMode: 'required' } }));
      const state = expectOk(result);
      expect(state.policySnapshot.identityProviderMode).toBe('required');
    });

    it('applies minimumActorAssuranceForApproval override', () => {
      const result = hydrateNew(
        minimalInput({ policy: { minimumActorAssuranceForApproval: 'idp_verified' } }),
      );
      const state = expectOk(result);
      expect(state.policySnapshot.minimumActorAssuranceForApproval).toBe('idp_verified');
    });

    it('applies identityProvider override', () => {
      const idpConfig = {
        issuer: 'https://idp.example.com',
        audience: ['my-app'],
        mode: 'jwks' as const,
        jwksPath: '/tmp/idp-jwks.json',
        cacheTtlSeconds: 300,
        claimMapping: { subjectClaim: 'sub', emailClaim: 'email', nameClaim: 'name' },
      };
      const result = hydrateNew(minimalInput({ policy: { identityProvider: idpConfig } }));
      const state = expectOk(result);
      expect(state.policySnapshot.identityProvider).toEqual(idpConfig);
    });

    it('preserves base identityProvider when override does not set it', () => {
      const idpConfig = {
        issuer: 'https://base-idp.example.com',
        audience: ['base-app'],
        mode: 'jwks' as const,
        jwksPath: '/tmp/base-idp-jwks.json',
        cacheTtlSeconds: 300,
        claimMapping: { subjectClaim: 'sub', emailClaim: 'email', nameClaim: 'name' },
      };
      const basePolicy = { ...getPolicyPreset('solo'), identityProvider: idpConfig };
      const result = applyHydrateOverrides(basePolicy, {});
      expect(result.identityProvider).toEqual(idpConfig);
    });
  });

  // ─── activeChecks Fallback ────────────────────────────────────────────

  describe('activeChecks resolution', () => {
    it('uses explicit activeChecks when provided', () => {
      const result = hydrateNew(minimalInput({ profile: { activeChecks: ['custom_check'] } }));
      const state = expectOk(result);
      expect(state.activeChecks).toEqual(['custom_check']);
    });

    it('uses profile activeChecks when no explicit checks given (now empty)', () => {
      // Profiles now have empty activeChecks — derived from verificationCandidates
      const result = hydrateNew(minimalInput({ profile: { profileId: 'baseline' } }));
      const state = expectOk(result);
      expect(state.activeChecks).toEqual([]);
    });

    it('falls back to empty checks when no profile or explicit checks', () => {
      const result = hydrateNew(minimalInput({ profile: {} }));
      const state = expectOk(result);
      // No verificationCandidates provided → empty activeChecks
      expect(state.activeChecks).toEqual([]);
    });

    it('slice() creates a copy — not a reference to profile array (isolation)', () => {
      const result = hydrateNew(minimalInput({ profile: { profileId: 'baseline' } }));
      const state = expectOk(result);
      // Mutating returned array should not affect the profile
      const checks = state.activeChecks;
      checks.push('extra');
      // Re-hydrate to verify isolation
      const result2 = hydrateNew(minimalInput({ profile: { profileId: 'baseline' } }));
      const state2 = expectOk(result2);
      expect(state2.activeChecks).not.toContain('extra');
    });

    it('registered custom profile contributes guidance but not its declared activeChecks', () => {
      defaultProfileRegistry.register({
        id: 'custom-profile-check-selection-test',
        name: 'Custom Profile',
        activeChecks: ['profile_declared_check'],
        instructions: 'Custom profile guidance.',
      });
      const candidates = [
        { kind: 'test', candidateId: 'vc_test', command: 'vitest run' },
        { kind: 'lint', candidateId: 'vc_lint', command: 'eslint .' },
      ];
      const result = hydrateNew(
        minimalInput({
          session: { verificationCandidates: candidates as never },
          profile: { profileId: 'custom-profile-check-selection-test' },
        }),
      );
      const state = expectOk(result);
      expect(state.activeProfile?.id).toBe('custom-profile-check-selection-test');
      expect(state.activeProfile?.ruleContent).toContain('Custom profile guidance.');
      expect(state.activeChecks).toEqual(['test', 'lint']);
      expect(state.activeChecks).not.toContain('profile_declared_check');
    });
  });

  // ─── Policy Snapshot Defaults ─────────────────────────────────────────

  describe('policy snapshot defaults', () => {
    it('policySource defaults to "default" when not provided', () => {
      const result = hydrateNew(minimalInput({ policy: {} }));
      const state = expectOk(result);
      expect((state.policySnapshot as Record<string, unknown>).source).toBe('default');
    });

    it('policySource uses provided value when given', () => {
      const result = hydrateNew(minimalInput({ policy: { policySource: 'central' } }));
      const state = expectOk(result);
      expect((state.policySnapshot as Record<string, unknown>).source).toBe('central');
    });

    it('requestedPolicyMode defaults to resolved policy mode when not provided', () => {
      const result = hydrateNew(minimalInput({ policy: { policyMode: 'team' } }));
      const state = expectOk(result);
      expect(state.policySnapshot.requestedMode).toBe('team');
    });

    it('requestedPolicyMode uses explicit value when provided', () => {
      const result = hydrateNew(
        minimalInput({ policy: { policyMode: 'team', requestedPolicyMode: 'regulated' } }),
      );
      const state = expectOk(result);
      expect(state.policySnapshot.requestedMode).toBe('regulated');
    });
  });

  // ─── Discovery Defaults ───────────────────────────────────────────────

  describe('discovery field defaults', () => {
    it('discoveryDigest defaults to null when not provided', () => {
      const result = hydrateNew(minimalInput());
      const state = expectOk(result);
      expect(state.discoveryDigest).toBeNull();
    });

    it('discoveryDigest uses provided value when given', () => {
      const result = hydrateNew(minimalInput({ session: { discoveryDigest: 'sha256:abc123' } }));
      const state = expectOk(result);
      expect(state.discoveryDigest).toBe('sha256:abc123');
    });

    it('detectedStack defaults to null when not provided', () => {
      const result = hydrateNew(minimalInput());
      const state = expectOk(result);
      expect(state.detectedStack).toBeNull();
    });

    it('detectedStack uses provided value', () => {
      const stack = { languages: ['typescript'], frameworks: ['vitest'] };
      const result = hydrateNew(minimalInput({ session: { detectedStack: stack as never } }));
      const state = expectOk(result);
      expect(state.detectedStack).toEqual(stack);
    });

    it('verificationCandidates defaults to empty array when not provided', () => {
      const result = hydrateNew(minimalInput());
      const state = expectOk(result);
      expect(state.verificationCandidates).toEqual([]);
    });

    it('verificationCandidates uses provided value', () => {
      const candidates = [{ path: 'test.ts', kind: 'unit' }];
      const result = hydrateNew(
        minimalInput({ session: { verificationCandidates: candidates as never } }),
      );
      const state = expectOk(result);
      expect(state.verificationCandidates).toEqual(candidates);
    });
  });

  // ─── Profile and Actor Fields ─────────────────────────────────────────

  describe('profile and actor fields', () => {
    it('initiatedBy defaults to sessionId when not provided', () => {
      const result = hydrateNew(minimalInput());
      const state = expectOk(result);
      expect(state.initiatedBy).toBe(FIXED_SESSION_UUID);
    });

    it('initiatedBy uses provided value when given', () => {
      const result = hydrateNew(minimalInput({ profile: { initiatedBy: 'actor-123' } }));
      const state = expectOk(result);
      expect(state.initiatedBy).toBe('actor-123');
    });

    it('initiatedByIdentity is NOT present when not provided (conditional spread)', () => {
      const result = hydrateNew(minimalInput());
      const state = expectOk(result);
      expect('initiatedByIdentity' in state).toBe(false);
    });

    it('initiatedByIdentity IS present when provided', () => {
      const result = hydrateNew(
        minimalInput({ profile: { initiatedByIdentity: DECISION_IDENTITY_INITIATOR } }),
      );
      const state = expectOk(result);
      expect((state as Record<string, unknown>).initiatedByIdentity).toEqual(
        DECISION_IDENTITY_INITIATOR,
      );
    });

    it('actorInfo is NOT present when not provided (conditional spread)', () => {
      const result = hydrateNew(minimalInput());
      const state = expectOk(result);
      expect('actorInfo' in state).toBe(false);
    });

    it('actorInfo IS present when provided', () => {
      const actorInfo = { actorId: 'user-1', source: 'env' as const };
      const result = hydrateNew(minimalInput({ profile: { actorInfo: actorInfo as never } }));
      const state = expectOk(result);
      expect((state as Record<string, unknown>).actorInfo).toEqual(actorInfo);
    });
  });

  // ─── activeProfile Resolution ─────────────────────────────────────────

  describe('activeProfile resolution', () => {
    it('activeProfile is not null when profile is resolved', () => {
      const result = hydrateNew(minimalInput({ profile: { profileId: 'baseline' } }));
      const state = expectOk(result);
      expect(state.activeProfile).not.toBeNull();
      expect(state.activeProfile?.id).toBe('baseline');
    });

    it('activeProfile has ruleContent from base instructions', () => {
      const result = hydrateNew(minimalInput({ profile: { profileId: 'baseline' } }));
      const state = expectOk(result);
      expect(state.activeProfile?.ruleContent).toBeDefined();
    });

    it('phaseRuleContent present when profile has phase instructions', () => {
      // baseline profile has phase instructions
      const result = hydrateNew(minimalInput({ profile: { profileId: 'baseline' } }));
      const state = expectOk(result);
      expect(
        (state.activeProfile as Record<string, unknown> | null)?.phaseRuleContent,
      ).toBeDefined();
    });
  });

  // ─── effectiveGateBehavior ────────────────────────────────────────────

  describe('effectiveGateBehavior', () => {
    it('defaults to auto_approve for solo (requireHumanGates=false)', () => {
      const result = hydrateNew(minimalInput({ policy: { policyMode: 'solo' } }));
      const state = expectOk(result);
      expect(state.policySnapshot.effectiveGateBehavior).toBe('auto_approve');
    });

    it('defaults to human_gated for team (requireHumanGates=true)', () => {
      const result = hydrateNew(minimalInput({ policy: { policyMode: 'team' } }));
      const state = expectOk(result);
      expect(state.policySnapshot.effectiveGateBehavior).toBe('human_gated');
    });

    it('uses explicit effectiveGateBehavior when provided', () => {
      const result = hydrateNew(
        minimalInput({ policy: { policyMode: 'solo', effectiveGateBehavior: 'human_gated' } }),
      );
      const state = expectOk(result);
      expect(state.policySnapshot.effectiveGateBehavior).toBe('human_gated');
    });
  });

  // ─── MUTATION KILL: applyHydrateOverrides conditional spread ────────────

  describe('MUTATION: override conditional spread preserves base when undefined', () => {
    it('identityProviderMode preserves base "optional" when override is undefined', () => {
      const result = hydrateNew(minimalInput({ policy: {} }));
      const state = expectOk(result);
      expect(state.policySnapshot.identityProviderMode).toBe('optional');
    });

    it('minimumActorAssuranceForApproval preserves base "best_effort" when undefined', () => {
      const result = hydrateNew(minimalInput({ policy: {} }));
      const state = expectOk(result);
      expect(state.policySnapshot.minimumActorAssuranceForApproval).toBe('best_effort');
    });

    it('enforceRiskClassification preserves base false when override is undefined', () => {
      const result = hydrateNew(minimalInput({ policy: {} }));
      const state = expectOk(result);
      expect(state.policySnapshot.enforceRiskClassification).toBe(false);
    });

    it('allowReducedCeremony preserves base false when undefined', () => {
      const result = hydrateNew(minimalInput({ policy: {} }));
      const state = expectOk(result);
      expect(state.policySnapshot.allowReducedCeremony).toBe(false);
    });

    it('allowReducedCeremony=true IS applied (kills ObjectLiteral mutant)', () => {
      const result = hydrateNew(minimalInput({ policy: { allowReducedCeremony: true } }));
      const state = expectOk(result);
      expect(state.policySnapshot.allowReducedCeremony).toBe(true);
    });
  });

  // ─── MUTATION KILL: activeChecks empty array boundary ──────────────────

  describe('MUTATION: activeChecks empty array vs undefined boundary', () => {
    it('explicit empty activeChecks [] falls through to deriveFromCandidates', () => {
      // With candidates provided, empty explicit array should use derived checks
      const candidates = [
        { kind: 'unit', path: '/test.ts', command: 'vitest run' },
        { kind: 'lint', path: '/src', command: 'eslint .' },
      ];
      const result = hydrateNew(
        minimalInput({
          session: { verificationCandidates: candidates as never },
          profile: { activeChecks: [] },
        }),
      );
      const state = expectOk(result);
      // Derived from candidates: unique kinds
      expect(state.activeChecks).toEqual(['unit', 'lint']);
    });

    it('explicit non-empty activeChecks takes priority over candidates', () => {
      const candidates = [{ kind: 'unit', path: '/test.ts', command: 'vitest run' }];
      const result = hydrateNew(
        minimalInput({
          session: { verificationCandidates: candidates as never },
          profile: { activeChecks: ['custom'] },
        }),
      );
      const state = expectOk(result);
      expect(state.activeChecks).toEqual(['custom']);
    });
  });

  // ─── MUTATION KILL: deriveActiveChecksFromCandidates ────────────────────

  describe('MUTATION: deriveActiveChecksFromCandidates', () => {
    it('non-empty candidates produce non-empty activeChecks', () => {
      const candidates = [
        { kind: 'unit', path: '/test.ts', command: 'vitest run' },
        { kind: 'e2e', path: '/e2e', command: 'playwright test' },
      ];
      const result = hydrateNew(
        minimalInput({
          session: { verificationCandidates: candidates as never },
          profile: {},
        }),
      );
      const state = expectOk(result);
      expect(state.activeChecks.length).toBeGreaterThan(0);
      expect(state.activeChecks).toContain('unit');
      expect(state.activeChecks).toContain('e2e');
    });

    it('undefined candidates produces empty activeChecks', () => {
      const result = hydrateNew(
        minimalInput({
          profile: {},
        }),
      );
      const state = expectOk(result);
      expect(state.activeChecks).toEqual([]);
    });

    it('empty candidates array produces empty activeChecks', () => {
      const result = hydrateNew(
        minimalInput({
          session: { verificationCandidates: [] },
          profile: {},
        }),
      );
      const state = expectOk(result);
      expect(state.activeChecks).toEqual([]);
    });

    it('duplicate kinds are deduplicated (Set behavior)', () => {
      const candidates = [
        { kind: 'unit', path: '/a.test.ts', command: 'vitest run a' },
        { kind: 'unit', path: '/b.test.ts', command: 'vitest run b' },
        { kind: 'lint', path: '/src', command: 'eslint .' },
      ];
      const result = hydrateNew(
        minimalInput({
          session: { verificationCandidates: candidates as never },
          profile: {},
        }),
      );
      const state = expectOk(result);
      expect(state.activeChecks).toEqual(['unit', 'lint']);
    });
  });

  // ─── discoverySummary Default ─────────────────────────────────────────

  describe('discoverySummary default', () => {
    it('discoverySummary defaults to null when not provided', () => {
      const result = hydrateNew(minimalInput());
      const state = expectOk(result);
      expect(state.discoverySummary).toBeNull();
    });

    it('discoverySummary uses provided value', () => {
      const summary = { fileCount: 10, totalLines: 1000 };
      const result = hydrateNew(minimalInput({ session: { discoverySummary: summary as never } }));
      const state = expectOk(result);
      expect(state.discoverySummary).toEqual(summary);
    });
  });
});

// ─── Terminal read-only contract (D6/#1034) ───────────────────────────────────

describe('terminal hydrate read-only contract (D6)', () => {
  it.each(['COMPLETE', 'ABORTED'] as const)('reloads %s read-only without a claim', (phase) => {
    const existing = makeState(phase);

    const result = executeHydrate(existing, minimalInput(), baseCtx);

    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.state).toBe(existing);
      expect(result.transitions).toEqual([]);
    }
  });

  it('allows an equal or lower claim that does not change the persisted value', () => {
    const existing = makeState('COMPLETE', { claimedTaskClass: 'STANDARD' });

    const result = executeHydrate(
      existing,
      minimalInput({ session: { claimedTaskClass: 'TRIVIAL' } }),
      baseCtx,
    );

    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') expect(result.state.claimedTaskClass).toBe('STANDARD');
  });

  it('denies a claim raise on a terminal session', () => {
    const existing = makeState('COMPLETE');

    const result = executeHydrate(
      existing,
      minimalInput({ session: { claimedTaskClass: 'HIGH-RISK' } }),
      baseCtx,
    );

    expect(result.kind).toBe('blocked');
    if (result.kind === 'blocked') expect(result.code).toBe('TERMINAL_STATE_MUTATION_DENIED');
  });
});

it('denies the terminal shortcut when the canonical command policy forbids hydrate', () => {
  const existing = makeState('COMPLETE');
  vi.mocked(isCommandAllowed).mockReturnValueOnce(false);

  const result = resolveTerminalHydrate(existing, undefined, baseCtx.policy);

  expect(result?.kind).toBe('blocked');
  if (result?.kind === 'blocked') expect(result.code).toBe('COMMAND_NOT_ALLOWED');
});
