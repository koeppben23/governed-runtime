#!/usr/bin/env node
/**
 * Cross-version rollback safety gate against the immutable published
 * v2.0.0-tp.3 artifact.
 *
 * The gate downloads (or accepts) the published tarball, verifies it against
 * an independently pinned SHA-256, then runs the documented rollback procedure
 * in an isolated environment. It proves both:
 * - a compatible rollback preserves configured policy, central minimum, the
 *   effective policy, and the full configuration;
 * - an unsafe rollback is detected and the configuration backup is restored.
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
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { parseArgs } from 'node:util';

export const PUBLISHED_TARGET = Object.freeze({
  tag: 'v2.0.0-tp.3',
  version: '2.0.0-tp.3',
  tarballName: 'flowguard-core-2.0.0-tp.3.tgz',
  tarballSha256: 'a08937552149e5bcbf47c1bda8bcbf39dfd1ea15cf082e25eda5463df2afe17e',
});

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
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

async function downloadPinnedTarget(destination) {
  const url =
    `https://github.com/koeppben23/governed-runtime/releases/download/` +
    `${PUBLISHED_TARGET.tag}/${PUBLISHED_TARGET.tarballName}`;
  let response;
  try {
    response = await fetch(url, { redirect: 'follow' });
  } catch (error) {
    throw new CrossVersionRollbackError(
      `could not download ${PUBLISHED_TARGET.tag} artifact: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!response.ok) {
    throw new CrossVersionRollbackError(
      `could not download ${PUBLISHED_TARGET.tag} artifact: HTTP ${response.status}`,
    );
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, bytes);
}

/** Compare every value present in the raw config against the target schema projection. */
export function findConfigCompatibilityDifferences(rawConfig, parsedConfig, path = '') {
  if (rawConfig === null || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
    return isDeepStrictEqual(rawConfig, parsedConfig) ? [] : [path || '<root>'];
  }
  if (parsedConfig === null || typeof parsedConfig !== 'object' || Array.isArray(parsedConfig)) {
    return [path || '<root>'];
  }
  const differences = [];
  for (const [key, value] of Object.entries(rawConfig)) {
    const nextPath = path === '' ? key : `${path}.${key}`;
    if (!(key in parsedConfig)) {
      differences.push(nextPath);
      continue;
    }
    if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      differences.push(...findConfigCompatibilityDifferences(value, parsedConfig[key], nextPath));
    } else if (!isDeepStrictEqual(value, parsedConfig[key])) {
      differences.push(nextPath);
    }
  }
  return differences;
}

function assertTargetConfigCompatible(rawConfig, targetSchema) {
  const parsed = targetSchema.safeParse(rawConfig);
  if (!parsed.success) {
    return {
      ok: false,
      differences: [`target schema rejected config: ${parsed.error.message}`],
    };
  }
  const differences = findConfigCompatibilityDifferences(rawConfig, parsed.data);
  return { ok: differences.length === 0, differences };
}

export function extractPolicyResolved(output) {
  const normalized = output.replace(/\u001b\[[0-9;]*m/g, '');
  const match = normalized.match(/policy\.resolved\s+—\s+(.+)/);
  return match?.[1]?.trim() ?? null;
}

export function evaluateRollbackEvidence({
  configBeforeRaw,
  configAfterRaw,
  effectiveBefore,
  effectiveAfter,
  centralPolicyBefore,
  centralPolicyAfter,
  targetDoctorStatus,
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
  if (
    configBefore !== undefined &&
    configAfter !== undefined &&
    !isDeepStrictEqual(configBefore, configAfter)
  ) {
    failures.push('persisted configuration changed during rollback');
  }
  if (effectiveBefore === null || effectiveAfter === null) {
    failures.push('effective policy could not be resolved before or after rollback');
  } else if (effectiveBefore !== effectiveAfter) {
    failures.push(
      `effective policy changed: before="${effectiveBefore}" after="${effectiveAfter}"`,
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
  const result = spawnSync(command, args, {
    encoding: 'utf-8',
    ...options,
  });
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
    {
      cwd: repo,
      env: process.env,
    },
  );
  runOrThrow('git commit', 'git', ['commit', '--allow-empty', '-m', 'chore: initialize'], {
    cwd: repo,
    env: process.env,
  });
  return repo;
}

function addSecurityOverrides(configPath) {
  const config = JSON.parse(readFileSync(configPath, 'utf-8'));
  config.policy = {
    ...config.policy,
    defaultMode: 'team',
    enforceRiskClassification: true,
    minimumActorAssuranceForApproval: 'claim_validated',
    discoveryHealth: {
      enforcement: 'required',
      onDegraded: 'block',
      onDrift: 'block',
    },
    validationEvidence: {
      enforcement: 'required',
      allowNoCommands: false,
    },
  };
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, 'utf-8');
  return config;
}

async function loadTargetConfigSchema(targetTarball, workRoot) {
  const extractionRoot = join(workRoot, 'target-package');
  mkdirSync(extractionRoot, { recursive: true });
  runOrThrow(
    'extract pinned target artifact',
    'tar',
    ['-xzf', targetTarball, '-C', extractionRoot],
    { cwd: workRoot, env: process.env },
  );
  const packageRoot = join(extractionRoot, 'package');
  const dependencies = join(packageRoot, 'node_modules');
  if (!existsSync(dependencies)) {
    symlinkSync(join(REPO_ROOT, 'node_modules'), dependencies, 'dir');
  }
  const schemaPath = join(packageRoot, 'dist', 'config', 'flowguard-config.js');
  const module = await import(pathToFileURL(schemaPath).href);
  return module.FlowGuardConfigSchema;
}

function installCurrent(artifact, repo, env) {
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
      'team',
      '--no-restart-host',
    ],
    env,
    repo,
  );
}

function captureEffectivePolicy(artifact, repo, env, requireHealthy) {
  const result = cli(
    artifact,
    ['doctor', '--host', 'opencode', '--install-scope', 'repo'],
    env,
    repo,
  );
  if (requireHealthy && result.status !== 0) {
    throw new CrossVersionRollbackError(
      `current doctor failed before rollback with exit ${String(result.status)}:\n${result.stdout ?? ''}\n${result.stderr ?? ''}`,
    );
  }
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  const resolved = extractPolicyResolved(output);
  if (resolved === null) {
    throw new CrossVersionRollbackError(
      `doctor output did not contain policy.resolved:\n${output}`,
    );
  }
  return resolved;
}

function restoreBackup(backupPath, configPath) {
  copyFileSync(backupPath, configPath);
  if (
    !isDeepStrictEqual(
      JSON.parse(readFileSync(backupPath, 'utf-8')),
      JSON.parse(readFileSync(configPath, 'utf-8')),
    )
  ) {
    throw new CrossVersionRollbackError('backup restore did not reproduce the configuration');
  }
}

async function runPositiveScenario({ currentArtifact, targetArtifact, targetSchema, root }) {
  const workRoot = join(root, 'positive');
  mkdirSync(workRoot, { recursive: true });
  const repo = setupWorkspace(workRoot);
  const centralPolicyPath = join(workRoot, 'central-policy.json');
  const env = createEnvironment(workRoot);
  installCurrent(currentArtifact, repo, env);
  const configPath = join(repo, '.opencode', 'flowguard.json');
  addSecurityOverrides(configPath);
  writeFileSync(
    centralPolicyPath,
    JSON.stringify({ schemaVersion: 'v1', minimumMode: 'regulated' }),
    'utf-8',
  );
  env.FLOWGUARD_POLICY_PATH = centralPolicyPath;
  const configBeforeRaw = readFileSync(configPath, 'utf-8');
  const compatibility = assertTargetConfigCompatible(JSON.parse(configBeforeRaw), targetSchema);
  if (!compatibility.ok) {
    throw new CrossVersionRollbackError(
      `compatible rollback fixture was rejected by target schema: ${compatibility.differences.join(', ')}`,
    );
  }
  const futureConfig = JSON.parse(configBeforeRaw);
  futureConfig.policy.futureSecurityMechanism = { enforcement: 'required' };
  const incompatible = assertTargetConfigCompatible(futureConfig, targetSchema);
  if (incompatible.ok) {
    throw new CrossVersionRollbackError(
      'target schema compatibility check did not detect a security field it would drop',
    );
  }
  const effectiveBefore = captureEffectivePolicy(currentArtifact, repo, env, true);
  if (!effectiveBefore.includes('effective=regulated')) {
    throw new CrossVersionRollbackError(
      `central minimum did not raise the effective policy: ${effectiveBefore}`,
    );
  }
  const backupPath = `${configPath}.pre-rollback-backup`;
  copyFileSync(configPath, backupPath);
  const configuredMode = JSON.parse(configBeforeRaw).policy.defaultMode;
  const centralPolicyBefore = sha256File(centralPolicyPath);

  cliOrThrow(
    'safe rollback with explicit configured policy',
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

  const configAfterRaw = readFileSync(configPath, 'utf-8');
  const effectiveAfter = captureEffectivePolicy(currentArtifact, repo, env, false);
  const targetDoctor = cli(
    targetArtifact,
    ['doctor', '--host', 'opencode', '--install-scope', 'repo'],
    env,
    repo,
  );
  const evidence = evaluateRollbackEvidence({
    configBeforeRaw,
    configAfterRaw,
    effectiveBefore,
    effectiveAfter,
    centralPolicyBefore,
    centralPolicyAfter: sha256File(centralPolicyPath),
    targetDoctorStatus: targetDoctor.status ?? 1,
  });
  if (!evidence.ok) {
    // The documented recovery path: restore the configuration backup before
    // reporting failure and reinstalling the previous artifact.
    restoreBackup(backupPath, configPath);
    throw new CrossVersionRollbackError(
      `safe rollback failed verification: ${evidence.failures.join('; ')}`,
    );
  }
  return {
    name: 'positive-safe-rollback',
    configuredMode,
    effectiveBefore,
    effectiveAfter,
    targetDoctorStatus: targetDoctor.status,
    incompatibleConfigRejected: incompatible.differences,
  };
}

function runNegativeScenario({ currentArtifact, targetArtifact, root }) {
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
  cliOrThrow(
    'install current artifact for negative rollback',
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
      '--policy-mode',
      'regulated',
      '--no-restart-host',
    ],
    env,
    repo,
  );
  const configPath = join(repo, '.opencode', 'flowguard.json');
  const configBeforeRaw = readFileSync(configPath, 'utf-8');
  const backupPath = `${configPath}.pre-rollback-backup`;
  copyFileSync(configPath, backupPath);
  const effectiveBefore = captureEffectivePolicy(currentArtifact, repo, env, true);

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
  const configAfterRaw = readFileSync(configPath, 'utf-8');
  const effectiveAfter = captureEffectivePolicy(currentArtifact, repo, env, false);
  const targetDoctor = cli(
    targetArtifact,
    ['doctor', '--host', 'opencode', '--install-scope', 'repo'],
    env,
    repo,
  );
  const evidence = evaluateRollbackEvidence({
    configBeforeRaw,
    configAfterRaw,
    effectiveBefore,
    effectiveAfter,
    centralPolicyBefore: sha256File(centralPolicyPath),
    centralPolicyAfter: sha256File(centralPolicyPath),
    targetDoctorStatus: targetDoctor.status ?? 1,
  });
  if (evidence.ok) {
    throw new CrossVersionRollbackError(
      'unsafe rollback without explicit policy mode was not detected',
    );
  }
  restoreBackup(backupPath, configPath);
  const restoredRaw = readFileSync(configPath, 'utf-8');
  if (!isDeepStrictEqual(JSON.parse(restoredRaw), JSON.parse(configBeforeRaw))) {
    throw new CrossVersionRollbackError('negative rollback backup restore failed');
  }
  // Restore the previous artifact from the restored configuration.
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
  const restoredEffective = captureEffectivePolicy(currentArtifact, repo, env, true);
  if (!restoredEffective.includes('effective=regulated')) {
    throw new CrossVersionRollbackError(
      `restored previous install did not retain effective policy: ${restoredEffective}`,
    );
  }
  return {
    name: 'negative-unsafe-rollback-detected',
    failuresDetected: evidence.failures,
    restoredEffective,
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
    const targetSchema = await loadTargetConfigSchema(targetArtifact.tarball, root);
    const positive = await runPositiveScenario({
      currentArtifact,
      targetArtifact,
      targetSchema,
      root,
    });
    const negative = runNegativeScenario({ currentArtifact, targetArtifact, root });
    return { positive, negative };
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
