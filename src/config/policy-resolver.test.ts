import { describe, expect, it, vi } from 'vitest';

import { FlowGuardConfigSchema } from './flowguard-config.js';
import { resolvePolicyForHydrate, resolvePolicyWithContext } from './policy-resolver.js';
import { buildHydratePolicyOptionsFromConfig } from './policy.js';
import { runWithAdapterLogger, runWithAdapterLoggerAsync } from '../logging/adapter-logger.js';

const digestFn = (text: string): string => `sha256:${text.length}`;
const centralPolicyPath = '/tmp/policies/central.json';

const identityProvider = {
  mode: 'jwks' as const,
  issuer: 'https://idp.example.com',
  audience: ['flowguard'],
  claimMapping: { subjectClaim: 'sub', emailClaim: 'email', nameClaim: 'name' },
  jwksPath: '/etc/flowguard/jwks.json',
  cacheTtlSeconds: 300,
};
const riskTriggerPaths = [{ trigger: 'state_integrity' as const, pattern: 'src/**' }];

const fullConfig = FlowGuardConfigSchema.parse({
  schemaVersion: 'v1',
  policy: {
    defaultMode: 'regulated',
    reviewBudget: { plan: 4, architecture: 5, implementation: 6 },
    maxIncoherentReviewerCaptureRetries: 2,
    maxReviewerAttempts: 3,
    minimumActorAssuranceForApproval: 'idp_verified',
    identityProvider,
    identityProviderMode: 'required',
    enforceRiskClassification: true,
    riskTriggerPaths,
    allowReducedCeremony: true,
    discoveryHealth: { enforcement: 'required', onDegraded: 'block', onDrift: 'warn' },
    validationEvidence: { enforcement: 'required', allowNoCommands: true },
  },
});

const falseyConfig = FlowGuardConfigSchema.parse({
  schemaVersion: 'v1',
  policy: {
    reviewBudget: {},
    maxIncoherentReviewerCaptureRetries: 0,
    maxReviewerAttempts: 0,
    enforceRiskClassification: false,
    allowReducedCeremony: false,
    riskTriggerPaths: [],
    discoveryHealth: {},
    validationEvidence: {},
  },
});

const minimalConfig = FlowGuardConfigSchema.parse({ schemaVersion: 'v1' });

describe('policy resolver configuration options', () => {
  it('maps every configured policy override into hydrate options', () => {
    const options = buildHydratePolicyOptionsFromConfig(fullConfig, {
      defaultMode: 'team',
      repoMode: 'regulated',
      explicitMode: 'team-ci',
      ciContext: true,
      centralPolicyPath,
      digestFn,
    });

    expect(options).toStrictEqual({
      explicitMode: 'team-ci',
      repoMode: 'regulated',
      defaultMode: 'team',
      ciContext: true,
      centralPolicyPath,
      digestFn,
      configReviewBudget: { plan: 4, architecture: 5, implementation: 6 },
      configMaxIncoherentReviewerCaptureRetries: 2,
      configMaxReviewerOutputRepairAttempts: 3,
      configRiskTriggerPaths: riskTriggerPaths,
      configMinimumActorAssuranceForApproval: 'idp_verified',
      configIdentityProvider: identityProvider,
      configIdentityProviderMode: 'required',
      configEnforceRiskClassification: true,
      configAllowReducedCeremony: true,
      configDiscoveryHealth: { enforcement: 'required', onDegraded: 'block', onDrift: 'warn' },
      configValidationEvidence: { enforcement: 'required', allowNoCommands: true },
    });
  });

  it('preserves explicit false, zero and empty values instead of dropping them', () => {
    const options = buildHydratePolicyOptionsFromConfig(falseyConfig, {
      defaultMode: 'team',
      ciContext: false,
      digestFn,
    });

    expect(options).toStrictEqual({
      defaultMode: 'team',
      ciContext: false,
      digestFn,
      configReviewBudget: {},
      configMaxIncoherentReviewerCaptureRetries: 0,
      configMaxReviewerOutputRepairAttempts: 0,
      configRiskTriggerPaths: [],
      configEnforceRiskClassification: false,
      configAllowReducedCeremony: false,
      configDiscoveryHealth: {},
      configValidationEvidence: {},
    });
    expect(Object.keys(options)).not.toContain('explicitMode');
    expect(Object.keys(options)).not.toContain('repoMode');
    expect(Object.keys(options)).not.toContain('centralPolicyPath');
    expect(Object.keys(options)).not.toContain('configIdentityProvider');
  });

  it('omits all optional config and source fields when nothing is configured', () => {
    const options = buildHydratePolicyOptionsFromConfig(minimalConfig, {
      defaultMode: 'team',
      ciContext: false,
      digestFn,
    });

    expect(options).toStrictEqual({ defaultMode: 'team', ciContext: false, digestFn });
    expect(Object.keys(options).sort()).toEqual(['ciContext', 'defaultMode', 'digestFn']);
  });

  it('feeds built options through hydrate resolution so overrides reach effective policy', async () => {
    const options = buildHydratePolicyOptionsFromConfig(fullConfig, {
      defaultMode: 'team',
      repoMode: 'regulated',
      ciContext: false,
      digestFn,
    });

    const result = await resolvePolicyForHydrate(options);

    expect(result.requestedMode).toBe('regulated');
    expect(result.requestedSource).toBe('repo');
    expect(result.effectiveMode).toBe('regulated');
    expect(result.policy.reviewBudget).toEqual({ plan: 4, architecture: 5, implementation: 6 });
    expect(result.policy.maxIncoherentReviewerCaptureRetries).toBe(2);
    expect(result.policy.maxReviewerAttempts).toBe(3);
    expect(result.policy.minimumActorAssuranceForApproval).toBe('idp_verified');
    expect(result.policy.identityProvider).toEqual(identityProvider);
    expect(result.policy.identityProviderMode).toBe('required');
    expect(result.policy.enforceRiskClassification).toBe(true);
    expect(result.policy.allowReducedCeremony).toBe(true);
    expect(result.policy.riskTriggerPaths).toEqual(riskTriggerPaths);
    expect(result.policy.discoveryHealth).toEqual({
      enforcement: 'required',
      onDegraded: 'block',
      onDrift: 'warn',
    });
    expect(result.policy.validationEvidence).toEqual({
      enforcement: 'required',
      allowNoCommands: true,
    });
  });
});

describe('policy resolver hydrate degradation', () => {
  it('threads team-ci degradation through hydrate resolution', async () => {
    const result = await resolvePolicyForHydrate({
      explicitMode: 'team-ci',
      defaultMode: 'team',
      ciContext: false,
      digestFn,
    });

    expect(result).toMatchObject({
      requestedMode: 'team-ci',
      effectiveMode: 'team',
      effectiveGateBehavior: 'human_gated',
      degradedReason: 'ci_context_missing',
    });
    expect(result.policy.mode).toBe('team');
  });

  it('omits degradedReason when the resolved policy is not degraded', async () => {
    const result = await resolvePolicyForHydrate({
      defaultMode: 'team',
      ciContext: true,
      digestFn,
    });

    expect(Object.hasOwn(result, 'degradedReason')).toBe(false);
    expect(result.effectiveMode).toBe('team');
  });
});

describe('policy resolver logging', () => {
  it('logs the runtime team-ci degradation with the canonical message', () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

    const result = runWithAdapterLogger(logger, () => resolvePolicyWithContext('team-ci', false));

    expect(result.effectiveMode).toBe('team');
    expect(result.degradedReason).toBe('ci_context_missing');
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      'policy',
      'team-ci mode degraded to team — no CI context detected',
    );
  });

  it('logs an uplift to the central minimum with its resolution context', async () => {
    const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const centralTeam = JSON.stringify({ schemaVersion: 'v1', minimumMode: 'team' });

    const result = await runWithAdapterLoggerAsync(logger, () =>
      resolvePolicyForHydrate({
        defaultMode: 'solo',
        ciContext: false,
        centralPolicyPath,
        digestFn,
        readFileFn: async () => centralTeam,
      }),
    );

    expect(result.effectiveMode).toBe('team');
    expect(result.effectiveSource).toBe('central');
    expect(result.resolutionReason).toBe('default_weaker_than_central');
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith('policy', 'Policy uplifted to central minimum', {
      requestedMode: 'solo',
      requestedSource: 'default',
      centralMinimum: 'team',
      resolutionReason: 'default_weaker_than_central',
    });
  });
});
