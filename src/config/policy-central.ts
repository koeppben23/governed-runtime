/**
 * @module config/policy-central
 * @description Central policy bundle loading, validation, and strength ordering.
 */

import { readFile as fsReadFile } from 'node:fs/promises';
import * as nodePath from 'node:path';
import { getAdapterLogger } from '../logging/adapter-logger.js';
import { compareActorAssurance } from '../shared/actor-assurance.js';
import type {
  CentralMinimumMode,
  CentralPolicyBundle,
  CentralPolicyEvidence,
  FlowGuardPolicy,
} from './policy-types.js';
import { getPolicyPreset } from './policy-presets.js';
import { PolicyConfigurationError } from './policy-errors.js';

function normalizeCentralMinimumMode(mode: unknown): CentralMinimumMode {
  if (mode === 'solo' || mode === 'team' || mode === 'regulated') {
    return mode;
  }
  throw new PolicyConfigurationError(
    'CENTRAL_POLICY_INVALID_MODE',
    `Central policy minimumMode must be one of: solo, team, regulated (received: ${String(mode)})`,
  );
}

function parseCentralPolicyBundle(raw: string): CentralPolicyBundle {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new PolicyConfigurationError(
      'CENTRAL_POLICY_INVALID_JSON',
      'Central policy file is not valid JSON',
    );
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new PolicyConfigurationError(
      'CENTRAL_POLICY_INVALID_SCHEMA',
      'Central policy must be a JSON object',
    );
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.schemaVersion !== 'v1') {
    throw new PolicyConfigurationError(
      'CENTRAL_POLICY_INVALID_SCHEMA',
      'Central policy schemaVersion must be "v1"',
    );
  }

  const minimumMode = normalizeCentralMinimumMode(obj.minimumMode);

  if (obj.version !== undefined && typeof obj.version !== 'string') {
    throw new PolicyConfigurationError(
      'CENTRAL_POLICY_INVALID_SCHEMA',
      'Central policy version must be a string when provided',
    );
  }

  if (obj.policyId !== undefined && typeof obj.policyId !== 'string') {
    throw new PolicyConfigurationError(
      'CENTRAL_POLICY_INVALID_SCHEMA',
      'Central policy policyId must be a string when provided',
    );
  }

  return {
    schemaVersion: 'v1',
    minimumMode,
    ...(typeof obj.policyId === 'string' ? { policyId: obj.policyId } : {}),
    ...(typeof obj.version === 'string' ? { version: obj.version } : {}),
  };
}

export type PolicyProtectionClassification = 'stronger' | 'equal' | 'weaker' | 'incomparable';

const ENFORCEMENT_STRENGTH: Readonly<Record<string, number>> = {
  off: 0,
  advisory: 1,
  required: 2,
};

const ACTION_STRENGTH: Readonly<Record<string, number>> = {
  allow: 0,
  warn: 1,
  block: 2,
};

const TIMESTAMP_MODE_STRENGTH: Readonly<Record<string, number>> = {
  local_only: 0,
  ntp_check: 1,
  tsa_critical: 2,
};

function boolStrength(enabled: boolean): number {
  return enabled ? 1 : 0;
}

function invertedBoolStrength(enabled: boolean): number {
  return enabled ? 0 : 1;
}

function lookupStrength(table: Readonly<Record<string, number>>, key: string): number {
  return table[key] ?? 0;
}

const PROTECTION_DIMENSIONS = [
  'human_gates',
  'self_approval',
  'actor_assurance',
  'identity_provider_mode',
  'risk_classification',
  'validation_evidence_enforcement',
  'validation_evidence_allow_no_commands',
  'discovery_health_enforcement',
  'discovery_health_on_degraded',
  'discovery_health_on_drift',
  'audit_chain_hash',
  'audit_emit_transitions',
  'audit_emit_tool_calls',
  'timestamp_assurance_enabled',
  'timestamp_assurance_mode',
  'timestamp_assurance_strict',
  'allow_reduced_ceremony',
] as const;

export type PolicyProtectionDimension = (typeof PROTECTION_DIMENSIONS)[number];

function protectionVector(policy: FlowGuardPolicy): Record<PolicyProtectionDimension, number> {
  const assurance = policy.audit.timestampAssurance;
  return {
    human_gates: boolStrength(policy.requireHumanGates),
    self_approval: invertedBoolStrength(policy.allowSelfApproval),
    actor_assurance: compareActorAssurance(policy.minimumActorAssuranceForApproval, 'best_effort'),
    identity_provider_mode: boolStrength(policy.identityProviderMode === 'required'),
    risk_classification: boolStrength(policy.enforceRiskClassification),
    validation_evidence_enforcement: lookupStrength(
      ENFORCEMENT_STRENGTH,
      policy.validationEvidence.enforcement,
    ),
    validation_evidence_allow_no_commands: invertedBoolStrength(
      policy.validationEvidence.allowNoCommands,
    ),
    discovery_health_enforcement: lookupStrength(
      ENFORCEMENT_STRENGTH,
      policy.discoveryHealth.enforcement,
    ),
    discovery_health_on_degraded: lookupStrength(
      ACTION_STRENGTH,
      policy.discoveryHealth.onDegraded,
    ),
    discovery_health_on_drift: lookupStrength(ACTION_STRENGTH, policy.discoveryHealth.onDrift),
    audit_chain_hash: boolStrength(policy.audit.enableChainHash),
    audit_emit_transitions: boolStrength(policy.audit.emitTransitions),
    audit_emit_tool_calls: boolStrength(policy.audit.emitToolCalls),
    timestamp_assurance_enabled: boolStrength(assurance.enabled),
    timestamp_assurance_mode: lookupStrength(TIMESTAMP_MODE_STRENGTH, assurance.mode),
    timestamp_assurance_strict: boolStrength(assurance.strict),
    allow_reduced_ceremony: invertedBoolStrength(policy.allowReducedCeremony),
  };
}

/**
 * Compare effective protection of two resolved policy objects.
 *
 * This is a partial order over canonical protection dimensions. A candidate
 * that improves one dimension while weakening another is intentionally
 * classified as `incomparable`; callers must treat that conservatively as a
 * potential downgrade. Mode names are not used.
 */
export function classifyPolicyProtectionChange(
  from: FlowGuardPolicy,
  to: FlowGuardPolicy,
): PolicyProtectionClassification {
  const before = protectionVector(from);
  const after = protectionVector(to);
  let stronger = false;
  let weaker = false;
  for (const dimension of PROTECTION_DIMENSIONS) {
    if (after[dimension] > before[dimension]) stronger = true;
    if (after[dimension] < before[dimension]) weaker = true;
  }
  if (stronger && weaker) return 'incomparable';
  if (stronger) return 'stronger';
  if (weaker) return 'weaker';
  return 'equal';
}

/**
 * Return the effective protection dimensions that fall below the canonical
 * preset for a central minimum mode. An empty list means the policy satisfies
 * every central requirement; there is no mode-name shortcut or implicit waiver.
 */
export function centralMinimumViolations(
  policy: FlowGuardPolicy,
  minimumMode: CentralMinimumMode,
): readonly PolicyProtectionDimension[] {
  const minimum = protectionVector(getPolicyPreset(minimumMode));
  const candidate = protectionVector(policy);
  return PROTECTION_DIMENSIONS.filter((dimension) => candidate[dimension] < minimum[dimension]);
}

function centralPathHint(absolutePath: string): string {
  return `basename:${nodePath.basename(absolutePath)}`;
}

export async function loadCentralPolicyEvidence(
  policyPath: string,
  digestFn: (text: string) => string,
  readFileFn: (path: string) => Promise<string> = async (path) => fsReadFile(path, 'utf8'),
): Promise<CentralPolicyEvidence> {
  if (!policyPath.trim()) {
    throw new PolicyConfigurationError(
      'CENTRAL_POLICY_PATH_EMPTY',
      'FLOWGUARD_POLICY_PATH is set but empty',
    );
  }

  const absolutePath = nodePath.resolve(policyPath);
  let raw: string;
  try {
    raw = await readFileFn(absolutePath);
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
    const message = err instanceof Error ? err.message : String(err);
    getAdapterLogger().error('policy', 'Central policy file cannot be read', {
      absolutePath,
      code: code || 'unknown',
      error: message,
    });
    throw new PolicyConfigurationError(
      code === 'ENOENT' ? 'CENTRAL_POLICY_MISSING' : 'CENTRAL_POLICY_UNREADABLE',
      `Central policy file cannot be read at ${absolutePath}: ${message}`,
    );
  }

  const bundle = parseCentralPolicyBundle(raw);
  return {
    minimumMode: bundle.minimumMode,
    digest: digestFn(raw),
    ...(bundle.version ? { version: bundle.version } : {}),
    pathHint: centralPathHint(absolutePath),
  };
}

/** Validate an existing session mode against optional central minimum (P29). */
export async function validateExistingPolicyAgainstCentral(opts: {
  existingPolicy: FlowGuardPolicy;
  centralPolicyPath?: string;
  digestFn: (text: string) => string;
  readFileFn?: (path: string) => Promise<string>;
}): Promise<CentralPolicyEvidence | undefined> {
  if (opts.centralPolicyPath === undefined) {
    return undefined;
  }

  const centralEvidence = await loadCentralPolicyEvidence(
    opts.centralPolicyPath,
    opts.digestFn,
    opts.readFileFn,
  );
  const violations = centralMinimumViolations(opts.existingPolicy, centralEvidence.minimumMode);

  if (violations.length > 0) {
    throw new PolicyConfigurationError(
      'EXISTING_POLICY_WEAKER_THAN_CENTRAL',
      `Existing session policy '${opts.existingPolicy.mode}' is weaker than central minimum '${centralEvidence.minimumMode}' ` +
        `(${violations.join(', ')})`,
    );
  }

  return centralEvidence;
}
