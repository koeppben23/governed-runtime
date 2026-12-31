#!/usr/bin/env node
/**
 * Cross-version rollback safety gate against the immutable published
 * v2.0.0-tp.3 artifact.
 *
 * The gate downloads (or accepts) the published tarball, verifies it against
 * an independently pinned SHA-256, then executes the documented rollback
 * workflow in an isolated environment through the current CLI's read-only
 * rollback preflight and the older installer. It proves:
 * - configured regulated policy survives the rollback;
 * - an implicit default is safely uplifted by a central minimum and the target
 *   rollback materializes that exact effective mode without weakening it;
 * - incompatible configurations are rejected before mutation;
 * - an unsafe rollback without explicit policy is detected, the backup is
 *   validated before restore, and the previous artifact is reinstalled.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { parseArgs } from 'node:util';

export const PUBLISHED_TARGET = Object.freeze({
  tag: 'v2.0.0-tp.3',
  version: '2.0.0-tp.3',
  tarballName: 'flowguard-core-2.0.0-tp.3.tgz',
  tarballSha256: 'a08937552149e5bcbf47c1bda8bcbf39dfd1ea15cf082e25eda5463df2afe17e',
});

const npxCommand = process.platform === 'win32' ? 'npx.cmd' : 'npx';

export class CrossVersionRollbackError extends Error {
  constructor(message) {
    super(message);
    this.name = 'CrossVersionRollbackError';
    this.code = 'CROSS_VERSION_ROLLBACK_FAILED';
  }
}

function sha256File(filePath) {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex');
}

export function verifyPinnedTargetTarball(filePath) {
  if (!existsSync(filePath)) {
    throw new CrossVersionRollbackError(`target tarball does not exist: ${filePath}`);
  }
  const actual = sha256File(filePath);
  if (actual !== PUBLISHED_TARGET.tarballSha256) {
    throw new CrossVersionRollbackError(
      `target tarball hash mismatch: expected ${PUBLISHED_TARGET.tarballSha256}, got ${actual}`,
    );
  }
  return actual;
}

async function ensureTargetTarball({ targetTarball, cacheDir, downloadDir }) {
  if (targetTarball !== undefined) {
    verifyPinnedTargetTarball(targetTarball);
    return resolve(targetTarball);
  }
  if (cacheDir !== undefined) {
    const cached = join(cacheDir, PUBLISHED_TARGET.tarballName);
    if (existsSync(cached)) {
      verifyPinnedTargetTarball(cached);
      return cached;
    }
    mkdirSync(cacheDir, { recursive: true });
    const temporary = join(cacheDir, `.${PUBLISHED_TARGET.tarballName}.download`);
    await downloadPinnedTarget(temporary);
    verifyPinnedTargetTarball(temporary);
    renameSync(temporary, cached);
    return cached;
  }
  const destination = join(downloadDir, PUBLISHED_TARGET.tarballName);
  await downloadPinnedTarget(destination);
  verifyPinnedTargetTarball(destination);
  return destination;
}

function downloadPinnedTarget(destination) {
  const url =
    `https://github.com/koeppben23/governed-runtime/releases/download/` +
    `${PUBLISHED_TARGET.tag}/${PUBLISHED_TARGET.tarballName}`;
  mkdirSync(dirname(destination), { recursive: true });
  const result = spawnSync(
    'curl',
    ['--fail', '--silent', '--show-error', '--location', '--output', destination, url],
    { encoding: 'utf-8' },
  );
  if (result.error) {
    throw new CrossVersionRollbackError(
      `could not download ${PUBLISHED_TARGET.tag} artifact: ${result.error.message}`,
    );
  }
  if (result.status !== 0) {
    throw new CrossVersionRollbackError(
      `could not download ${PUBLISHED_TARGET.tag} artifact: curl exited ${String(result.status)} ${result.stderr ?? ''}`.trim(),
    );
  }
}

/** Parse the target-runtime policy line emitted by `inspect --rollback-preflight`. */
export function parseTargetPolicyEvidence(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object' && !Array.isArray(value)) {
    const record = value;
    if (
      typeof record.requested !== 'string' ||
      typeof record.effective !== 'string' ||
      typeof record.source !== 'string' ||
      typeof record.gate !== 'string'
    ) {
      return null;
    }
    return {
      requested: record.requested,
      effective: record.effective,
      source: record.source,
      gate: record.gate,
      degradedReason: typeof record.degradedReason === 'string' ? record.degradedReason : null,
      resolutionReason:
        typeof record.resolutionReason === 'string' ? record.resolutionReason : null,
      centralMinimum: typeof record.centralMinimum === 'string' ? record.centralMinimum : null,
    };
  }
  if (typeof value !== 'string') return null;
  const normalized = value.replace(/\u001b\[[0-9;]*m/g, '');
  const line = normalized
    .split(/\r?\n/)
    .map((candidate) => candidate.trim())
    .find((candidate) => candidate.startsWith('policy.target — '));
  if (line === undefined) return null;
  const fields = new Map();
  for (const token of line.slice('policy.target — '.length).split(/\s+/)) {
    const separator = token.indexOf('=');
    if (separator <= 0) return null;
    fields.set(token.slice(0, separator), token.slice(separator + 1));
  }
  const required = ['requested', 'effective', 'source', 'gate'];
  if (required.some((key) => !fields.has(key))) return null;
  return {
    requested: fields.get('requested'),
    effective: fields.get('effective'),
    source: fields.get('source'),
    gate: fields.get('gate'),
    degradedReason: fields.get('degradedReason') ?? null,
    resolutionReason: fields.get('resolutionReason') ?? null,
    centralMinimum: fields.get('centralMinimum') ?? null,
  };
}

export function evaluateRollbackEvidence({
  configBeforeRaw,
  configAfterRaw,
  currentPolicy,
  targetPolicyBefore,
  targetPolicyAfter,
  protectionClassificationBefore,
  centralPolicyBefore,
  centralPolicyAfter,
  targetDoctorStatus,
  allowImplicitDefaultModeMaterialization = false,
}) {
  const failures = [];
  let configBefore;
  let configAfter;
  try {
    configBefore = JSON.parse(configBeforeRaw);
    configAfter = JSON.parse(configAfterRaw);
  } catch (error) {
    failures.push(
      `configuration is not readable after rollback: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const normalizedCurrent = parseTargetPolicyEvidence(currentPolicy);
  const normalizedBefore = parseTargetPolicyEvidence(targetPolicyBefore);
  const normalizedAfter = parseTargetPolicyEvidence(targetPolicyAfter);
  let implicitMaterialization = false;
  if (
    configBefore !== undefined &&
    configAfter !== undefined &&
    !isDeepStrictEqual(configBefore, configAfter)
  ) {
    const isRecord = (value) =>
      value !== null && typeof value === 'object' && !Array.isArray(value);
    if (
      allowImplicitDefaultModeMaterialization &&
      isRecord(configBefore) &&
      isRecord(configAfter) &&
      isRecord(configBefore.policy) &&
      isRecord(configAfter.policy) &&
      configBefore.policy.defaultMode === undefined &&
      typeof configAfter.policy.defaultMode === 'string' &&
      normalizedBefore !== null &&
      configAfter.policy.defaultMode === normalizedBefore.effective
    ) {
      const afterWithoutMode = JSON.parse(JSON.stringify(configAfter));
      delete afterWithoutMode.policy.defaultMode;
      implicitMaterialization = isDeepStrictEqual(afterWithoutMode, configBefore);
    }
    if (!implicitMaterialization) {
      failures.push('persisted configuration changed during rollback');
    }
  }
  if (normalizedCurrent === null) {
    failures.push('current runtime effective security baseline could not be resolved');
  }
  if (normalizedBefore === null || normalizedAfter === null) {
    failures.push('target runtime effective policy could not be resolved before or after rollback');
  } else if (implicitMaterialization) {
    const preservedProtectedPolicy =
      normalizedBefore.effective === normalizedAfter.effective &&
      normalizedBefore.gate === normalizedAfter.gate &&
      normalizedBefore.centralMinimum === normalizedAfter.centralMinimum &&
      normalizedAfter.requested === normalizedAfter.effective &&
      normalizedAfter.source === 'repo' &&
      normalizedAfter.resolutionReason === null;
    if (!preservedProtectedPolicy) {
      failures.push(
        `target runtime effective policy changed during implicit materialization: before=${JSON.stringify(normalizedBefore)} after=${JSON.stringify(normalizedAfter)}`,
      );
    }
  } else if (!isDeepStrictEqual(normalizedBefore, normalizedAfter)) {
    failures.push(
      `target runtime effective policy changed: before=${JSON.stringify(normalizedBefore)} after=${JSON.stringify(normalizedAfter)}`,
    );
  }
  if (protectionClassificationBefore !== 'equal' && protectionClassificationBefore !== 'stronger') {
    failures.push(
      `target runtime protection is ${String(protectionClassificationBefore)} relative to the current runtime baseline`,
    );
  }
  if (centralPolicyBefore !== centralPolicyAfter) {
    failures.push('central policy evidence changed during rollback');
  }
  if (targetDoctorStatus !== 0) {
    failures.push(`rolled-back artifact doctor exited ${String(targetDoctorStatus)}`);
  }
  return { ok: failures.length === 0, failures };
}

function run(command, args, options) {
  const result = spawnSync(command, args, { encoding: 'utf-8', ...options });
  if (result.error) {
    throw new CrossVersionRollbackError(`${command} could not start: ${result.error.message}`);
  }
  return result;
}

function runOrThrow(label, command, args, options) {
  const result = run(command, args, options);
  if (result.status !== 0) {
    throw new CrossVersionRollbackError(
      `${label} failed with exit ${String(result.status)}:\n${result.stdout ?? ''}\n${result.stderr ?? ''}`,
    );
  }
  return result;
}

function artifactName(tarballPath) {
  const match = basename(tarballPath).match(/^flowguard-core-(.+)\.tgz$/);
  if (!match?.[1]) {
    throw new CrossVersionRollbackError(`invalid artifact filename: ${basename(tarballPath)}`);
  }
  return { version: match[1], name: basename(tarballPath) };
}

function prepareArtifact(tarballPath, targetDirectory) {
  mkdirSync(targetDirectory, { recursive: true });
  const destination = join(targetDirectory, basename(tarballPath));
  copyFileSync(tarballPath, destination);
  const hash = sha256File(destination);
  writeFileSync(
    join(targetDirectory, 'checksums.sha256'),
    `${hash}  ${basename(destination)}\n`,
    'utf-8',
  );
  return {
    tarball: destination,
    checksums: join(targetDirectory, 'checksums.sha256'),
    ...artifactName(destination),
  };
}

function createEnvironment(workRoot, centralPolicyPath) {
  const home = join(workRoot, 'home');
  mkdirSync(join(home, '.config', 'opencode'), { recursive: true });
  const env = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: join(home, '.config'),
    XDG_STATE_HOME: join(home, '.state'),
    npm_config_cache: join(workRoot, '..', 'npm-cache'),
    npm_config_update_notifier: 'false',
    npm_config_fetch_retries: '5',
    npm_config_fetch_retry_mintimeout: '1000',
    npm_config_fetch_retry_maxtimeout: '20000',
    npm_config_fetch_timeout: '60000',
    FLOWGUARD_INSTALL_LOCK_PATH: join(workRoot, 'install.lock'),
    FLOWGUARD_OPENCODE_SERVICE_RECORD: join(workRoot, 'no-service.json'),
    NO_COLOR: '1',
  };
  delete env.FLOWGUARD_POLICY_PATH;
  if (centralPolicyPath !== undefined) env.FLOWGUARD_POLICY_PATH = centralPolicyPath;
  return env;
}

function cli(artifact, argv, env, cwd) {
  return run(npxCommand, ['--yes', '--package', artifact.tarball, 'flowguard', ...argv], {
    cwd,
    env,
  });
}

function cliOrThrow(label, artifact, argv, env, cwd) {
  const result = cli(artifact, argv, env, cwd);
  if (result.status !== 0) {
    throw new CrossVersionRollbackError(
      `${label} failed with exit ${String(result.status)}:\n${result.stdout ?? ''}\n${result.stderr ?? ''}`,
    );
  }
  return result;
}

function setupWorkspace(workRoot) {
  const repo = join(workRoot, 'repo');
  mkdirSync(repo, { recursive: true });
  runOrThrow('git init', 'git', ['init', '-q'], { cwd: repo, env: process.env });
  runOrThrow('git config user.name', 'git', ['config', 'user.name', 'FlowGuard Test'], {
    cwd: repo,
    env: process.env,
  });
  runOrThrow(
    'git config user.email',
    'git',
    ['config', 'user.email', 'flowguard@example.invalid'],
    { cwd: repo, env: process.env },
  );
  runOrThrow('git commit', 'git', ['commit', '--allow-empty', '-m', 'chore: initialize'], {
    cwd: repo,
    env: process.env,
  });
  return repo;
}

function applySecurityOverrides(configPath) {
  const config = JSON.parse(readFileSync(configPath, 'utf-8'));
  config.policy = {
    ...config.policy,
    enforceRiskClassification: true,
    minimumActorAssuranceForApproval: 'claim_validated',
    discoveryHealth: { enforcement: 'required', onDegraded: 'block', onDrift: 'block' },
    validationEvidence: { enforcement: 'required', allowNoCommands: false },
  };
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf-8');
}

function installCurrent(artifact, repo, env, policyMode) {
  cliOrThrow(
    'install current artifact',
    artifact,
    [
      'install',
      '--host',
      'opencode',
      '--install-scope',
      'repo',
      '--core-tarball',
      artifact.tarball,
      '--checksums-file',
      artifact.checksums,
      '--policy-mode',
      policyMode,
      '--no-restart-host',
    ],
    env,
    repo,
  );
}

function runPreflight(currentArtifact, targetArtifact, repo, env, expectOk = true) {
  const result = cli(
    currentArtifact,
    [
      'inspect',
      '--rollback-preflight',
      '--host',
      'opencode',
      '--install-scope',
      'repo',
      '--target-tarball',
      targetArtifact.tarball,
      '--checksums-file',
      targetArtifact.checksums,
      '--json',
    ],
    env,
    repo,
  );
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  let parsed;
  try {
    parsed = JSON.parse(result.stdout ?? '');
  } catch {
    const error = new CrossVersionRollbackError(
      `rollback preflight did not emit JSON (exit ${String(result.status)}):\n${output}`,
    );
    if (expectOk) throw error;
    return { ok: false, failures: [error.message] };
  }
  if (expectOk) {
    if (result.status !== 0 || parsed.ok !== true) {
      throw new CrossVersionRollbackError(
        `rollback preflight failed (exit ${String(result.status)}): ${JSON.stringify(parsed)}`,
      );
    }
    return parsed;
  }
  return parsed;
}

function restoreBackupValidated(backupPath, backupHashPath, configPath, expectedHash) {
  const backupActual = sha256File(backupPath);
  const recorded = readFileSync(backupHashPath, 'utf-8').trim().split(/\s+/)[0] ?? '';
  if (backupActual !== recorded || backupActual !== expectedHash) {
    throw new CrossVersionRollbackError(
      'backup validation failed before restore; active configuration left untouched',
    );
  }
  const temporary = `${configPath}.restore.${process.pid}`;
  copyFileSync(backupPath, temporary);
  if (sha256File(temporary) !== expectedHash) {
    rmSync(temporary, { force: true });
    throw new CrossVersionRollbackError('restored temporary configuration verification failed');
  }
  renameSync(temporary, configPath);
  if (sha256File(configPath) !== expectedHash) {
    throw new CrossVersionRollbackError('restored configuration hash verification failed');
  }
}

function verifyRollbackInstallAndEvidence({
  currentArtifact,
  targetArtifact,
  repo,
  env,
  backupPath,
  backupHashPath,
  configPath,
  configBeforeRaw,
  currentPolicy,
  targetPolicyBefore,
  protectionClassificationBefore,
  centralPolicyBefore,
  restoreOnFailure = true,
  allowImplicitDefaultModeMaterialization = false,
}) {
  const configAfterRaw = readFileSync(configPath, 'utf-8');
  let targetPolicyAfter = null;
  try {
    targetPolicyAfter = runPreflight(currentArtifact, targetArtifact, repo, env, true).targetPolicy;
  } catch (error) {
    targetPolicyAfter = null;
    if (!restoreOnFailure) throw error;
  }
  const targetDoctor = cli(
    targetArtifact,
    ['doctor', '--host', 'opencode', '--install-scope', 'repo'],
    env,
    repo,
  );
  const evidence = evaluateRollbackEvidence({
    configBeforeRaw,
    configAfterRaw,
    currentPolicy,
    targetPolicyBefore,
    targetPolicyAfter,
    protectionClassificationBefore,
    centralPolicyBefore,
    centralPolicyAfter:
      env.FLOWGUARD_POLICY_PATH === undefined ? 'unset' : sha256File(env.FLOWGUARD_POLICY_PATH),
    targetDoctorStatus: targetDoctor.status ?? 1,
    allowImplicitDefaultModeMaterialization,
  });
  if (!evidence.ok && restoreOnFailure) {
    restoreBackupValidated(backupPath, backupHashPath, configPath, sha256File(backupPath));
  }
  return { evidence, targetPolicyAfter, targetDoctorStatus: targetDoctor.status, configAfterRaw };
}

function writeBackup(configPath) {
  const configBeforeRaw = readFileSync(configPath, 'utf-8');
  const backupPath = `${configPath}.pre-rollback-backup`;
  const backupHashPath = `${backupPath}.sha256`;
  copyFileSync(configPath, backupPath);
  writeFileSync(backupHashPath, `${sha256File(backupPath)}  ${backupPath}\n`, 'utf-8');
  return { configBeforeRaw, backupPath, backupHashPath, backupHash: sha256File(backupPath) };
}

function runRollbackInstall(targetArtifact, repo, env, configuredMode) {
  cliOrThrow(
    'rollback with explicit configured policy',
    targetArtifact,
    [
      'install',
      '--host',
      'opencode',
      '--install-scope',
      'repo',
      '--core-tarball',
      targetArtifact.tarball,
      '--checksums-file',
      targetArtifact.checksums,
      '--policy-mode',
      configuredMode,
      '--force',
      '--no-restart-host',
    ],
    env,
    repo,
  );
}

async function runPositiveConfiguredRegulatedScenario({ currentArtifact, targetArtifact, root }) {
  const workRoot = join(root, 'positive-regulated');
  mkdirSync(workRoot, { recursive: true });
  const repo = setupWorkspace(workRoot);
  const env = createEnvironment(workRoot);
  installCurrent(currentArtifact, repo, env, 'regulated');
  const configPath = join(repo, '.opencode', 'flowguard.json');
  applySecurityOverrides(configPath);
  const { configBeforeRaw, backupPath, backupHashPath } = writeBackup(configPath);
  const configuredMode = JSON.parse(configBeforeRaw).policy.defaultMode;
  if (configuredMode !== 'regulated') {
    throw new CrossVersionRollbackError('positive fixture did not persist regulated policy');
  }
  const before = runPreflight(currentArtifact, targetArtifact, repo, env);
  if (
    before.currentPolicy.effective !== 'regulated' ||
    before.targetPolicy.requested !== 'regulated' ||
    before.targetPolicy.effective !== 'regulated' ||
    before.targetPolicy.source !== 'repo' ||
    (before.protectionClassification !== 'equal' && before.protectionClassification !== 'stronger')
  ) {
    throw new CrossVersionRollbackError(
      `configured regulated policy did not resolve as regulated: ${JSON.stringify(before)}`,
    );
  }
  runRollbackInstall(targetArtifact, repo, env, configuredMode);
  const result = verifyRollbackInstallAndEvidence({
    currentArtifact,
    targetArtifact,
    repo,
    env,
    backupPath,
    backupHashPath,
    configPath,
    configBeforeRaw,
    currentPolicy: before.currentPolicy,
    targetPolicyBefore: before.targetPolicy,
    protectionClassificationBefore: before.protectionClassification,
    centralPolicyBefore: 'unset',
  });
  if (!result.evidence.ok) {
    throw new CrossVersionRollbackError(
      `positive regulated rollback failed verification: ${result.evidence.failures.join('; ')}`,
    );
  }
  return {
    name: 'positive-configured-regulated',
    configuredMode,
    currentPolicy: before.currentPolicy,
    targetPolicyBefore: before.targetPolicy,
    targetPolicyAfter: result.targetPolicyAfter,
    protectionClassification: before.protectionClassification,
    targetDoctorStatus: result.targetDoctorStatus,
  };
}

async function runPositiveCentralUpliftScenario({ currentArtifact, targetArtifact, root }) {
  const workRoot = join(root, 'positive-central');
  mkdirSync(workRoot, { recursive: true });
  const repo = setupWorkspace(workRoot);
  const env = createEnvironment(workRoot);
  installCurrent(currentArtifact, repo, env, 'team');
  const configPath = join(repo, '.opencode', 'flowguard.json');
  applySecurityOverrides(configPath);
  const configWithoutMode = JSON.parse(readFileSync(configPath, 'utf-8'));
  delete configWithoutMode.policy.defaultMode;
  writeFileSync(configPath, `${JSON.stringify(configWithoutMode, null, 2)}\n`, 'utf-8');
  const centralPolicyPath = join(workRoot, 'central-policy.json');
  writeFileSync(
    centralPolicyPath,
    JSON.stringify({ schemaVersion: 'v1', minimumMode: 'regulated' }),
    'utf-8',
  );
  env.FLOWGUARD_POLICY_PATH = centralPolicyPath;
  const { configBeforeRaw, backupPath, backupHashPath } = writeBackup(configPath);
  const centralPolicyBefore = sha256File(centralPolicyPath);
  const before = runPreflight(currentArtifact, targetArtifact, repo, env);
  if (
    before.targetPolicy.requested !== 'team' ||
    before.targetPolicy.effective !== 'regulated' ||
    before.targetPolicy.source !== 'central' ||
    before.targetPolicy.centralMinimum !== 'regulated' ||
    (before.protectionClassification !== 'equal' && before.protectionClassification !== 'stronger')
  ) {
    throw new CrossVersionRollbackError(
      `central minimum did not resolve as expected: ${JSON.stringify(before)}`,
    );
  }
  const rollbackMode = before.targetPolicy.effective;
  runRollbackInstall(targetArtifact, repo, env, rollbackMode);
  const result = verifyRollbackInstallAndEvidence({
    currentArtifact,
    targetArtifact,
    repo,
    env,
    backupPath,
    backupHashPath,
    configPath,
    configBeforeRaw,
    currentPolicy: before.currentPolicy,
    targetPolicyBefore: before.targetPolicy,
    protectionClassificationBefore: before.protectionClassification,
    centralPolicyBefore,
    allowImplicitDefaultModeMaterialization: true,
  });
  if (!result.evidence.ok) {
    throw new CrossVersionRollbackError(
      `central implicit-default uplift rollback failed verification: ${result.evidence.failures.join('; ')}`,
    );
  }
  return {
    name: 'positive-implicit-default-central-uplift',
    configuredMode: 'implicit-default',
    materializedMode: rollbackMode,
    currentPolicy: before.currentPolicy,
    targetPolicyBefore: before.targetPolicy,
    targetPolicyAfter: result.targetPolicyAfter,
    protectionClassification: before.protectionClassification,
    targetDoctorStatus: result.targetDoctorStatus,
  };
}

function runNegativeMissingPolicySectionScenario({ currentArtifact, targetArtifact, root }) {
  const workRoot = join(root, 'negative-missing-policy-section');
  mkdirSync(workRoot, { recursive: true });
  const repo = setupWorkspace(workRoot);
  const env = createEnvironment(workRoot);
  installCurrent(currentArtifact, repo, env, 'team');
  const configPath = join(repo, '.opencode', 'flowguard.json');
  const configWithoutPolicy = `${JSON.stringify({ schemaVersion: 'v1' }, null, 2)}\n`;
  writeFileSync(configPath, configWithoutPolicy, 'utf-8');
  const before = runPreflight(currentArtifact, targetArtifact, repo, env, false);
  if (
    before.ok === true ||
    before.code !== 'CURRENT_CONFIG_INVALID' ||
    !String(before.reason ?? '').includes('explicit policy section')
  ) {
    throw new CrossVersionRollbackError(
      `missing policy section was not rejected explicitly: ${JSON.stringify(before)}`,
    );
  }
  if (readFileSync(configPath, 'utf-8') !== configWithoutPolicy) {
    throw new CrossVersionRollbackError(
      'missing-policy preflight changed the persisted configuration',
    );
  }
  return {
    name: 'negative-missing-policy-section-preflight',
    code: before.code,
    reason: before.reason,
  };
}

function runNegativeCentralPolicyMutationScenario({ currentArtifact, targetArtifact, root }) {
  const workRoot = join(root, 'negative-central-policy');
  mkdirSync(workRoot, { recursive: true });
  const repo = setupWorkspace(workRoot);
  const env = createEnvironment(workRoot);
  installCurrent(currentArtifact, repo, env, 'team');
  const configPath = join(repo, '.opencode', 'flowguard.json');
  applySecurityOverrides(configPath);
  const configWithoutMode = JSON.parse(readFileSync(configPath, 'utf-8'));
  delete configWithoutMode.policy.defaultMode;
  writeFileSync(configPath, `${JSON.stringify(configWithoutMode, null, 2)}\n`, 'utf-8');
  const centralPolicyPath = join(workRoot, 'central-policy.json');
  writeFileSync(
    centralPolicyPath,
    JSON.stringify({ schemaVersion: 'v1', minimumMode: 'regulated' }),
    'utf-8',
  );
  env.FLOWGUARD_POLICY_PATH = centralPolicyPath;
  const { configBeforeRaw, backupPath, backupHashPath } = writeBackup(configPath);
  const centralPolicyBefore = sha256File(centralPolicyPath);
  const before = runPreflight(currentArtifact, targetArtifact, repo, env);
  runRollbackInstall(targetArtifact, repo, env, before.targetPolicy.effective);
  // Simulate a central policy change during the rollback window without
  // changing policy semantics, so only digest verification can detect it.
  writeFileSync(
    centralPolicyPath,
    JSON.stringify({ schemaVersion: 'v1', minimumMode: 'regulated' }, null, 2),
    'utf-8',
  );
  const result = verifyRollbackInstallAndEvidence({
    currentArtifact,
    targetArtifact,
    repo,
    env,
    backupPath,
    backupHashPath,
    configPath,
    configBeforeRaw,
    currentPolicy: before.currentPolicy,
    targetPolicyBefore: before.targetPolicy,
    protectionClassificationBefore: before.protectionClassification,
    centralPolicyBefore,
    restoreOnFailure: false,
    allowImplicitDefaultModeMaterialization: true,
  });
  if (
    result.evidence.ok ||
    !result.evidence.failures.includes('central policy evidence changed during rollback')
  ) {
    throw new CrossVersionRollbackError(
      `central policy change during rollback was not detected: ${JSON.stringify(result.evidence)}`,
    );
  }
  return {
    name: 'negative-central-policy-change',
    failures: result.evidence.failures,
  };
}

function runNegativeScenarios({ currentArtifact, targetArtifact, root }) {
  const workRoot = join(root, 'negative');
  mkdirSync(workRoot, { recursive: true });
  const repo = setupWorkspace(workRoot);
  const centralPolicyPath = join(workRoot, 'central-policy.json');
  writeFileSync(
    centralPolicyPath,
    JSON.stringify({ schemaVersion: 'v1', minimumMode: 'team' }),
    'utf-8',
  );
  const env = createEnvironment(workRoot, centralPolicyPath);
  installCurrent(currentArtifact, repo, env, 'regulated');
  const configPath = join(repo, '.opencode', 'flowguard.json');
  const { configBeforeRaw, backupPath, backupHashPath, backupHash } = writeBackup(configPath);
  const before = runPreflight(currentArtifact, targetArtifact, repo, env);
  const centralPolicyBefore = sha256File(centralPolicyPath);

  // Deliberately unsafe: omit --policy-mode, reproducing the published
  // installer default-to-team downgrade.
  cliOrThrow(
    'unsafe rollback without explicit policy mode',
    targetArtifact,
    [
      'install',
      '--host',
      'opencode',
      '--install-scope',
      'repo',
      '--core-tarball',
      targetArtifact.tarball,
      '--checksums-file',
      targetArtifact.checksums,
      '--force',
      '--no-restart-host',
    ],
    env,
    repo,
  );
  const unsafeConfigAfterRaw = readFileSync(configPath, 'utf-8');
  const unsafePolicy = runPreflight(currentArtifact, targetArtifact, repo, env, false);
  const targetDoctor = cli(
    targetArtifact,
    ['doctor', '--host', 'opencode', '--install-scope', 'repo'],
    env,
    repo,
  );
  const evidence = evaluateRollbackEvidence({
    configBeforeRaw,
    configAfterRaw: unsafeConfigAfterRaw,
    currentPolicy: before.currentPolicy,
    targetPolicyBefore: before.targetPolicy,
    targetPolicyAfter: unsafePolicy.ok ? unsafePolicy.targetPolicy : null,
    protectionClassificationBefore: before.protectionClassification,
    centralPolicyBefore,
    centralPolicyAfter: sha256File(centralPolicyPath),
    targetDoctorStatus: targetDoctor.status ?? 1,
  });
  if (evidence.ok) {
    throw new CrossVersionRollbackError(
      'unsafe rollback without explicit policy mode was not detected',
    );
  }
  restoreBackupValidated(backupPath, backupHashPath, configPath, backupHash);
  if (
    !isDeepStrictEqual(JSON.parse(readFileSync(configPath, 'utf-8')), JSON.parse(configBeforeRaw))
  ) {
    throw new CrossVersionRollbackError('negative rollback backup restore failed');
  }
  cliOrThrow(
    'reinstall previous artifact after backup restore',
    currentArtifact,
    [
      'install',
      '--host',
      'opencode',
      '--install-scope',
      'repo',
      '--core-tarball',
      currentArtifact.tarball,
      '--checksums-file',
      currentArtifact.checksums,
      '--force',
      '--no-restart-host',
    ],
    env,
    repo,
  );
  const restored = runPreflight(currentArtifact, targetArtifact, repo, env);
  if (
    restored.currentPolicy.effective !== 'regulated' ||
    restored.targetPolicy.effective !== 'regulated'
  ) {
    throw new CrossVersionRollbackError(
      `restored previous install did not retain effective policy: ${JSON.stringify(restored)}`,
    );
  }

  // The documented preflight must reject a configuration containing a field
  // the target artifact schema does not support, before any mutation.
  const incompatibleRepo = setupWorkspace(join(workRoot, 'incompatible'));
  const incompatibleConfig = JSON.parse(configBeforeRaw);
  incompatibleConfig.policy.futureSecurityMechanism = { enforcement: 'required' };
  mkdirSync(join(incompatibleRepo, '.opencode'), { recursive: true });
  writeFileSync(
    join(incompatibleRepo, '.opencode', 'flowguard.json'),
    `${JSON.stringify(incompatibleConfig, null, 2)}\n`,
    'utf-8',
  );
  const incompatible = runPreflight(currentArtifact, targetArtifact, incompatibleRepo, env, false);
  if (incompatible.ok === true) {
    throw new CrossVersionRollbackError(
      'rollback preflight accepted a configuration incompatible with the target artifact',
    );
  }
  return {
    name: 'negative-unsafe-and-incompatible',
    unsafeFailures: evidence.failures,
    restoredCurrentPolicy: restored.currentPolicy,
    restoredTargetPolicy: restored.targetPolicy,
    incompatiblePreflight: { code: incompatible.code, reason: incompatible.reason },
  };
}

async function runCrossVersionRollbackSmoke(options) {
  if (!options.currentTarball) {
    throw new CrossVersionRollbackError('--current-tarball is required');
  }
  const currentTarball = resolve(options.currentTarball);
  if (!existsSync(currentTarball)) {
    throw new CrossVersionRollbackError(`current tarball does not exist: ${currentTarball}`);
  }
  const root = mkdtempSync(join(tmpdir(), 'flowguard-cross-version-rollback-'));
  try {
    const targetTarball = await ensureTargetTarball({
      ...(options.targetTarball !== undefined ? { targetTarball: options.targetTarball } : {}),
      ...(options.cacheDir !== undefined ? { cacheDir: options.cacheDir } : {}),
      downloadDir: join(root, 'download'),
    });
    const currentArtifact = prepareArtifact(currentTarball, join(root, 'artifacts', 'current'));
    const targetArtifact = prepareArtifact(targetTarball, join(root, 'artifacts', 'target'));
    if (targetArtifact.version !== PUBLISHED_TARGET.version) {
      throw new CrossVersionRollbackError(
        `target artifact version ${targetArtifact.version} does not match pinned ${PUBLISHED_TARGET.version}`,
      );
    }
    const positiveRegulated = await runPositiveConfiguredRegulatedScenario({
      currentArtifact,
      targetArtifact,
      root,
    });
    const positiveCentral = await runPositiveCentralUpliftScenario({
      currentArtifact,
      targetArtifact,
      root,
    });
    const negativeMissingPolicy = runNegativeMissingPolicySectionScenario({
      currentArtifact,
      targetArtifact,
      root,
    });
    const negative = runNegativeScenarios({ currentArtifact, targetArtifact, root });
    const negativeCentralPolicy = runNegativeCentralPolicyMutationScenario({
      currentArtifact,
      targetArtifact,
      root,
    });
    return {
      positiveRegulated,
      positiveCentral,
      negativeMissingPolicy,
      negative,
      negativeCentralPolicy,
    };
  } finally {
    if (options.keep !== true) rmSync(root, { recursive: true, force: true });
  }
}

function main() {
  const { values } = parseArgs({
    options: {
      'current-tarball': { type: 'string' },
      'target-tarball': { type: 'string' },
      'cache-dir': { type: 'string' },
      keep: { type: 'boolean', default: false },
    },
    allowPositionals: false,
  });
  try {
    const result = runCrossVersionRollbackSmoke({
      ...(values['current-tarball'] !== undefined
        ? { currentTarball: values['current-tarball'] }
        : {}),
      ...(values['target-tarball'] !== undefined
        ? { targetTarball: values['target-tarball'] }
        : {}),
      ...(values['cache-dir'] !== undefined ? { cacheDir: values['cache-dir'] } : {}),
      keep: values.keep === true,
    });
    result
      .then((report) => {
        console.log('Cross-version rollback smoke passed.');
        console.log(JSON.stringify(report, null, 2));
      })
      .catch((error) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exitCode = 1;
      });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
