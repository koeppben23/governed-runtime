/**
 * @module cli/rollback-preflight
 * @description Read-only rollback preflight: verifies the target artifact
 * against its checksum manifest, checks the current configuration against the
 * target artifact's own schema, and resolves the effective policy with the
 * target artifact's own runtime policy resolver.
 *
 * Never mutates the installation or the active configuration.
 *
 * @version v1
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { globalConfigPath } from '../adapters/persistence.js';
import { FlowGuardConfigSchema } from '../config/flowguard-config.js';
import {
  buildHydratePolicyOptionsFromConfig,
  classifyPolicyProtectionChange,
  detectCiContext,
  resolvePolicyForHydrate,
  type FlowGuardPolicy,
} from '../config/policy.js';
import { hashFile, hashText } from '../shared/hashing.js';
import { InstallError } from './install-recovery.js';
import { resolveTarget } from './install-helpers.js';
import { verifyTarballChecksum } from './install-helpers-integrity.js';
import {
  FLOWGUARD_TARBALL_PATTERN,
  type InstallPlatform,
  type InstallScope,
} from './install-types.js';

export interface RollbackPreflightOptions {
  readonly host: InstallPlatform;
  readonly scope: InstallScope;
  readonly targetTarball: string;
  readonly checksumsFile?: string;
}

export interface PolicyEvidence {
  readonly requested: string;
  readonly effective: string;
  readonly source: string;
  readonly gate: string;
  readonly degradedReason: string | null;
  readonly resolutionReason: string | null;
  readonly centralMinimum: string | null;
}

export type RollbackPreflightResult =
  | {
      readonly ok: true;
      readonly targetTarball: string;
      readonly targetVersion: string;
      readonly targetSha256: string;
      readonly configPath: string;
      readonly currentPolicy: PolicyEvidence;
      readonly targetPolicy: PolicyEvidence;
      readonly protectionClassification: 'equal' | 'stronger';
    }
  | {
      readonly ok: false;
      readonly targetTarball: string;
      readonly configPath: string;
      readonly code: string;
      readonly reason: string;
      readonly failures: readonly string[];
    };

function rollbackConfigPath(host: InstallPlatform, scope: InstallScope): string {
  if (host === 'opencode') {
    return scope === 'global'
      ? globalConfigPath()
      : join(resolve('.'), '.opencode', 'flowguard.json');
  }
  return join(resolveTarget(scope, host), 'flowguard.json');
}

function dependencyNodeModulesRoot(): string {
  const require = createRequire(import.meta.url);
  const zodPackage = require.resolve('zod/package.json');
  return dirname(dirname(zodPackage));
}

const CHILD_POLICY_SCRIPT = `
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const [packageRoot, configPath] = process.argv.slice(1);
const emit = (value) => process.stdout.write("__ROLLBACK_PREFLIGHT__" + JSON.stringify(value) + "\\n");
const differences = (raw, parsed, prefix = "") => {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return JSON.stringify(raw) === JSON.stringify(parsed) ? [] : [prefix || "<root>"];
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return [prefix || "<root>"];
  }
  const result = [];
  for (const [key, value] of Object.entries(raw)) {
    const next = prefix ? prefix + "." + key : key;
    if (!(key in parsed)) {
      result.push(next);
    } else if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      result.push(...differences(value, parsed[key], next));
    } else if (JSON.stringify(value) !== JSON.stringify(parsed[key])) {
      result.push(next);
    }
  }
  return result;
};

try {
  const raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const schemaModule = await import(
    pathToFileURL(path.join(packageRoot, "dist", "config", "flowguard-config.js")).href
  );
  const parsed = schemaModule.FlowGuardConfigSchema.safeParse(raw);
  if (!parsed.success) {
    emit({
      ok: false,
      code: "CONFIG_INCOMPATIBLE",
      reason: "target artifact rejects the current configuration schema",
    });
  } else {
    const dropped = differences(raw, parsed.data);
    if (dropped.length > 0) {
      emit({
        ok: false,
        code: "CONFIG_INCOMPATIBLE",
        reason: "target artifact would drop or change configured fields: " + dropped.join(", "),
      });
    } else {
      const hydratePath = path.join(
        packageRoot,
        "dist",
        "integration",
        "tools",
        "hydrate",
        "hydrate-policy.js",
      );
      if (!fs.existsSync(hydratePath)) {
        emit({
          ok: false,
          code: "TARGET_POLICY_RESOLVER_UNAVAILABLE",
          reason: "target artifact does not expose its runtime policy resolver",
        });
      } else {
        const hydrate = await import(pathToFileURL(hydratePath).href);
        const resolution = await hydrate.resolveNewPolicyResolution(parsed.data, {});
        emit({
          ok: true,
          evidence: {
            requested: resolution.requestedMode,
            effective: resolution.effectiveMode,
            source: resolution.effectiveSource,
            gate: resolution.effectiveGateBehavior,
            degradedReason: resolution.degradedReason ?? null,
            resolutionReason: resolution.resolutionReason ?? null,
            centralMinimum: resolution.centralEvidence?.minimumMode ?? null,
          },
          policy: resolution.policy,
        });
      }
    }
  }
} catch (error) {
  emit({
    ok: false,
    code: "TARGET_RUNTIME_UNAVAILABLE",
    reason: error instanceof Error ? error.message : String(error),
  });
}
`;

interface ParsedChildPolicyResult {
  readonly ok: boolean;
  readonly evidence?: PolicyEvidence;
  readonly policy?: FlowGuardPolicy;
  readonly code?: string;
  readonly reason?: string;
}

function parseChildPolicyResult(stdout: string): ParsedChildPolicyResult {
  const markerLine = stdout
    .split('\n')
    .reverse()
    .find((line) => line.startsWith('__ROLLBACK_PREFLIGHT__'));
  if (markerLine === undefined) {
    return { ok: false, code: 'TARGET_RUNTIME_UNAVAILABLE', reason: 'no runtime evidence emitted' };
  }
  try {
    const parsed = JSON.parse(markerLine.slice('__ROLLBACK_PREFLIGHT__'.length)) as {
      readonly ok?: unknown;
      readonly evidence?: PolicyEvidence;
      readonly policy?: unknown;
      readonly code?: unknown;
      readonly reason?: unknown;
    };
    const policy = parsed.policy as FlowGuardPolicy | undefined;
    if (
      parsed.ok === true &&
      parsed.evidence !== undefined &&
      policy !== undefined &&
      typeof policy === 'object' &&
      policy !== null &&
      typeof policy.mode === 'string'
    ) {
      return { ok: true, evidence: parsed.evidence, policy };
    }
    return {
      ok: false,
      code: typeof parsed.code === 'string' ? parsed.code : 'TARGET_RUNTIME_UNAVAILABLE',
      reason: typeof parsed.reason === 'string' ? parsed.reason : 'runtime evidence unavailable',
    };
  } catch {
    return {
      ok: false,
      code: 'TARGET_RUNTIME_UNAVAILABLE',
      reason: 'runtime evidence was not valid JSON',
    };
  }
}

function failed(
  targetTarball: string,
  configPath: string,
  code: string,
  reason: string,
  failures: readonly string[] = [reason],
): RollbackPreflightResult {
  return { ok: false, targetTarball, configPath, code, reason, failures };
}

function policyEvidenceFromResolution(resolution: {
  readonly requestedMode: string;
  readonly effectiveMode: string;
  readonly effectiveSource: string;
  readonly effectiveGateBehavior: string;
  readonly degradedReason?: string;
  readonly resolutionReason?: string;
  readonly centralEvidence?: { readonly minimumMode: string };
}): PolicyEvidence {
  return {
    requested: resolution.requestedMode,
    effective: resolution.effectiveMode,
    source: resolution.effectiveSource,
    gate: resolution.effectiveGateBehavior,
    degradedReason: resolution.degradedReason ?? null,
    resolutionReason: resolution.resolutionReason ?? null,
    centralMinimum: resolution.centralEvidence?.minimumMode ?? null,
  };
}

export function formatPolicyEvidenceLine(
  role: 'current' | 'target',
  policy: PolicyEvidence,
): string {
  const parts = [
    `requested=${policy.requested}`,
    `effective=${policy.effective}`,
    `source=${policy.source}`,
    `gate=${policy.gate}`,
  ];
  if (policy.degradedReason !== null) parts.push(`degradedReason=${policy.degradedReason}`);
  if (policy.resolutionReason !== null) parts.push(`resolutionReason=${policy.resolutionReason}`);
  if (policy.centralMinimum !== null) parts.push(`centralMinimum=${policy.centralMinimum}`);
  return `policy.${role} — ${parts.join(' ')}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function hasExplicitPolicySection(raw: unknown): boolean {
  return (
    isRecord(raw) && Object.prototype.hasOwnProperty.call(raw, 'policy') && isRecord(raw['policy'])
  );
}

async function resolveCurrentRuntimePolicy(
  configPath: string,
): Promise<
  | { readonly ok: true; readonly evidence: PolicyEvidence; readonly policy: FlowGuardPolicy }
  | { readonly ok: false; readonly code: string; readonly reason: string }
> {
  let parsedConfig;
  try {
    const raw = JSON.parse(readFileSync(configPath, 'utf-8'));
    if (!hasExplicitPolicySection(raw)) {
      return {
        ok: false,
        code: 'CURRENT_CONFIG_INVALID',
        reason:
          'rollback requires an explicit policy section; a configuration with the policy section omitted is not supported for rollback',
      };
    }
    const parsed = FlowGuardConfigSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        ok: false,
        code: 'CURRENT_CONFIG_INVALID',
        reason: 'current configuration is invalid under the running artifact schema',
      };
    }
    parsedConfig = parsed.data;
  } catch (error) {
    return {
      ok: false,
      code: 'CURRENT_CONFIG_INVALID',
      reason: `current configuration unreadable: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  try {
    const centralPolicyPath = process.env['FLOWGUARD_POLICY_PATH'];
    const resolved = await resolvePolicyForHydrate(
      buildHydratePolicyOptionsFromConfig(parsedConfig, {
        defaultMode: 'team',
        ...(parsedConfig.policy.defaultMode !== undefined
          ? { repoMode: parsedConfig.policy.defaultMode }
          : {}),
        ciContext: detectCiContext(),
        ...(centralPolicyPath !== undefined ? { centralPolicyPath } : {}),
        digestFn: hashText,
      }),
    );
    return {
      ok: true,
      evidence: policyEvidenceFromResolution(resolved),
      policy: resolved.policy,
    };
  } catch (error) {
    return {
      ok: false,
      code: 'CURRENT_POLICY_UNAVAILABLE',
      reason: `current runtime policy could not be resolved: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
}

interface VerifiedArtifact {
  readonly targetVersion: string;
  readonly targetSha256: string;
}

async function verifyPreflightArtifact(
  targetTarball: string,
  configPath: string,
  checksumsFile: string,
): Promise<
  | { readonly ok: true; readonly artifact: VerifiedArtifact }
  | { readonly ok: false; readonly result: RollbackPreflightResult }
> {
  if (!existsSync(targetTarball)) {
    return {
      ok: false,
      result: failed(targetTarball, configPath, 'TARBALL_NOT_FOUND', 'target tarball not found'),
    };
  }
  const nameMatch = basename(targetTarball).match(FLOWGUARD_TARBALL_PATTERN);
  if (!nameMatch?.[1]) {
    return {
      ok: false,
      result: failed(
        targetTarball,
        configPath,
        'TARBALL_NAME_INVALID',
        'target tarball name does not match flowguard-core-{version}.tgz',
      ),
    };
  }
  try {
    await verifyTarballChecksum(targetTarball, checksumsFile);
  } catch (error) {
    const code = error instanceof InstallError ? error.code : 'TARBALL_INTEGRITY_FAILED';
    const reason = error instanceof Error ? error.message : String(error);
    return { ok: false, result: failed(targetTarball, configPath, code, reason) };
  }
  let targetSha256: string;
  try {
    targetSha256 = await hashFile(targetTarball);
  } catch (error) {
    return {
      ok: false,
      result: failed(
        targetTarball,
        configPath,
        'TARBALL_INTEGRITY_FAILED',
        error instanceof Error ? error.message : String(error),
      ),
    };
  }
  return { ok: true, artifact: { targetVersion: nameMatch[1], targetSha256 } };
}

function extractTargetPackage(
  targetTarball: string,
  configPath: string,
  extractionRoot: string,
  targetVersion: string,
):
  | { readonly ok: true; readonly packageRoot: string }
  | { readonly ok: false; readonly result: RollbackPreflightResult } {
  try {
    execFileSync('tar', ['-xzf', targetTarball, '-C', extractionRoot], { stdio: 'pipe' });
  } catch (error) {
    return {
      ok: false,
      result: failed(
        targetTarball,
        configPath,
        'TARGET_EXTRACTION_FAILED',
        `cannot extract target artifact: ${error instanceof Error ? error.message : String(error)}`,
      ),
    };
  }
  const packageRoot = join(extractionRoot, 'package');
  const packageJsonPath = join(packageRoot, 'package.json');
  if (!existsSync(packageJsonPath)) {
    return {
      ok: false,
      result: failed(
        targetTarball,
        configPath,
        'TARGET_EXTRACTION_FAILED',
        'target artifact has no package/package.json',
      ),
    };
  }
  let packageVersion: unknown;
  try {
    packageVersion = (JSON.parse(readFileSync(packageJsonPath, 'utf-8')) as { version?: unknown })
      .version;
  } catch (error) {
    return {
      ok: false,
      result: failed(
        targetTarball,
        configPath,
        'TARGET_EXTRACTION_FAILED',
        `target package.json unreadable: ${error instanceof Error ? error.message : String(error)}`,
      ),
    };
  }
  if (packageVersion !== targetVersion) {
    return {
      ok: false,
      result: failed(
        targetTarball,
        configPath,
        'TARBALL_VERSION_MISMATCH',
        `target package version ${String(packageVersion)} does not match tarball version ${targetVersion}`,
      ),
    };
  }
  return { ok: true, packageRoot };
}

function ensureTargetRuntimeDependencies(
  targetTarball: string,
  configPath: string,
  packageRoot: string,
): RollbackPreflightResult | null {
  const targetNodeModules = join(packageRoot, 'node_modules');
  if (existsSync(targetNodeModules)) return null;
  try {
    symlinkSync(
      dependencyNodeModulesRoot(),
      targetNodeModules,
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    return null;
  } catch (error) {
    return failed(
      targetTarball,
      configPath,
      'TARGET_RUNTIME_UNAVAILABLE',
      `cannot provide runtime dependencies for target artifact: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function runTargetRuntimeChild(
  targetTarball: string,
  configPath: string,
  packageRoot: string,
):
  | { readonly ok: true; readonly evidence: PolicyEvidence; readonly policy: FlowGuardPolicy }
  | { readonly ok: false; readonly result: RollbackPreflightResult } {
  const child = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', CHILD_POLICY_SCRIPT, packageRoot, configPath],
    { encoding: 'utf-8', env: process.env },
  );
  if (child.error || child.status !== 0) {
    return {
      ok: false,
      result: failed(
        targetTarball,
        configPath,
        'TARGET_RUNTIME_UNAVAILABLE',
        `target runtime preflight failed: ${child.error?.message ?? child.stderr ?? `exit ${String(child.status)}`}`,
      ),
    };
  }
  const parsed = parseChildPolicyResult(child.stdout ?? '');
  if (!parsed.ok || parsed.evidence === undefined || parsed.policy === undefined) {
    return {
      ok: false,
      result: failed(
        targetTarball,
        configPath,
        parsed.code ?? 'TARGET_RUNTIME_UNAVAILABLE',
        parsed.reason ?? 'target runtime evidence unavailable',
      ),
    };
  }
  return { ok: true, evidence: parsed.evidence, policy: parsed.policy };
}

function evaluateTargetRuntime(
  targetTarball: string,
  configPath: string,
  extractionRoot: string,
  targetVersion: string,
):
  | { readonly ok: true; readonly evidence: PolicyEvidence; readonly policy: FlowGuardPolicy }
  | { readonly ok: false; readonly result: RollbackPreflightResult } {
  const extracted = extractTargetPackage(targetTarball, configPath, extractionRoot, targetVersion);
  if (!extracted.ok) return { ok: false, result: extracted.result };
  const dependencyFailure = ensureTargetRuntimeDependencies(
    targetTarball,
    configPath,
    extracted.packageRoot,
  );
  if (dependencyFailure !== null) return { ok: false, result: dependencyFailure };
  return runTargetRuntimeChild(targetTarball, configPath, extracted.packageRoot);
}

function comparePolicyProtection(
  targetTarball: string,
  configPath: string,
  currentPolicy: FlowGuardPolicy,
  targetPolicy: FlowGuardPolicy,
):
  | { readonly ok: true; readonly classification: 'equal' | 'stronger' }
  | { readonly ok: false; readonly result: RollbackPreflightResult } {
  let classification: ReturnType<typeof classifyPolicyProtectionChange>;
  try {
    classification = classifyPolicyProtectionChange(currentPolicy, targetPolicy);
  } catch (error) {
    return {
      ok: false,
      result: failed(
        targetTarball,
        configPath,
        'POLICY_PROTECTION_UNVERIFIED',
        `protection comparison failed: ${error instanceof Error ? error.message : String(error)}`,
      ),
    };
  }
  if (classification === 'weaker' || classification === 'incomparable') {
    return {
      ok: false,
      result: failed(
        targetTarball,
        configPath,
        'POLICY_PROTECTION_REGRESSION',
        `target runtime protection is ${classification} relative to the current runtime; rollback blocked`,
      ),
    };
  }
  return { ok: true, classification };
}

export async function performRollbackPreflight(
  options: RollbackPreflightOptions,
): Promise<RollbackPreflightResult> {
  const targetTarball = resolve(options.targetTarball);
  const configPath = rollbackConfigPath(options.host, options.scope);
  const checksumsFile = resolve(
    options.checksumsFile ?? join(dirname(targetTarball), 'checksums.sha256'),
  );
  if (!existsSync(configPath)) {
    return failed(
      targetTarball,
      configPath,
      'ROLLBACK_CONFIG_MISSING',
      `active configuration not found at ${configPath}`,
    );
  }
  const current = await resolveCurrentRuntimePolicy(configPath);
  if (!current.ok) return failed(targetTarball, configPath, current.code, current.reason);
  const verified = await verifyPreflightArtifact(targetTarball, configPath, checksumsFile);
  if (!verified.ok) return verified.result;
  const extractionRoot = mkdtempSync(join(tmpdir(), 'flowguard-rollback-preflight-'));
  try {
    const runtime = evaluateTargetRuntime(
      targetTarball,
      configPath,
      extractionRoot,
      verified.artifact.targetVersion,
    );
    if (!runtime.ok) return runtime.result;
    const comparison = comparePolicyProtection(
      targetTarball,
      configPath,
      current.policy,
      runtime.policy,
    );
    if (!comparison.ok) return comparison.result;
    return {
      ok: true,
      targetTarball,
      targetVersion: verified.artifact.targetVersion,
      targetSha256: verified.artifact.targetSha256,
      configPath,
      currentPolicy: current.evidence,
      targetPolicy: runtime.evidence,
      protectionClassification: comparison.classification,
    };
  } finally {
    rmSync(extractionRoot, { recursive: true, force: true });
  }
}
