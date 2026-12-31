import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatPolicyEvidenceLine, performRollbackPreflight } from './rollback-preflight.js';
import { parseInspectArgs } from './inspect-command.js';
import { REGULATED_POLICY, TEAM_POLICY } from '../config/policy.js';
import { withTestEnv } from '../integration/test-helpers.js';

const TARBALL_NAME = 'flowguard-core-1.0.0.tgz';
const cleanups: Array<() => void> = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function sha256(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

function createTargetArtifact(options: { weakerPolicy?: boolean } = {}): {
  root: string;
  tarball: string;
  checksums: string;
} {
  const root = mkdtempSync(join(tmpdir(), 'fg-rollback-preflight-'));
  const packageRoot = join(root, 'package');
  mkdirSync(join(packageRoot, 'dist', 'config'), { recursive: true });
  mkdirSync(join(packageRoot, 'dist', 'integration', 'tools', 'hydrate'), { recursive: true });
  writeFileSync(
    join(packageRoot, 'package.json'),
    JSON.stringify({ name: '@flowguard/core', version: '1.0.0' }),
  );
  writeFileSync(
    join(packageRoot, 'dist', 'config', 'flowguard-config.js'),
    [
      '// Synthetic target schema that silently drops unknown fields, proving',
      '// the preflight detects configuration loss even without a strict parser.',
      'export const FlowGuardConfigSchema = {',
      '  safeParse(raw) {',
      '    if (!raw || typeof raw !== "object" || raw.schemaVersion !== "v1") {',
      '      return { success: false, error: { message: "invalid schemaVersion" } };',
      '    }',
      '    const policy = raw.policy && typeof raw.policy === "object" ? raw.policy : {};',
      '    const modes = ["solo", "team", "team-ci", "regulated"];',
      '    if (policy.defaultMode !== undefined && !modes.includes(policy.defaultMode)) {',
      '      return { success: false, error: { message: "invalid defaultMode" } };',
      '    }',
      '    const data = { schemaVersion: "v1", policy: policy.defaultMode === undefined ? {} : { defaultMode: policy.defaultMode } };',
      '    if (typeof policy.enforceRiskClassification === "boolean") {',
      '      data.policy.enforceRiskClassification = policy.enforceRiskClassification;',
      '    }',
      '    return { success: true, data };',
      '  },',
      '};',
      '',
    ].join('\n'),
  );
  writeFileSync(
    join(packageRoot, 'dist', 'integration', 'tools', 'hydrate', 'hydrate-policy.js'),
    [
      'import fs from "node:fs";',
      'const strength = { solo: 1, team: 2, "team-ci": 2, regulated: 3 };',
      'export async function resolveNewPolicyResolution(config) {',
      '  const requested = config.policy.defaultMode ?? "team";',
      '  let effective = requested;',
      '  let source = config.policy.defaultMode ? "repo" : "default";',
      '  let resolutionReason;',
      '  let centralEvidence;',
      '  const centralPath = process.env.FLOWGUARD_POLICY_PATH;',
      '  if (centralPath) {',
      '    const central = JSON.parse(fs.readFileSync(centralPath, "utf8"));',
      '    centralEvidence = { minimumMode: central.minimumMode };',
      '    if (strength[requested] < strength[central.minimumMode]) {',
      '      effective = central.minimumMode;',
      '      source = "central";',
      '      resolutionReason = "repo_weaker_than_central";',
      '    }',
      '  }',
      '  const policies = ' +
        JSON.stringify({ team: TEAM_POLICY, regulated: REGULATED_POLICY }) +
        ';',
      '  const policyMode = ' + (options.weakerPolicy ? '"team"' : 'effective') + ';',
      '  return {',
      '    requestedMode: requested,',
      '    effectiveMode: effective,',
      '    effectiveSource: source,',
      '    effectiveGateBehavior: "human_gated",',
      '    resolutionReason,',
      '    centralEvidence,',
      '    policy: policyMode === "regulated" ? JSON.parse(JSON.stringify(policies.regulated)) : JSON.parse(JSON.stringify(policies.team)),',
      '  };',
      '}',
      '',
    ].join('\n'),
  );
  const tarball = join(root, TARBALL_NAME);
  execFileSync('tar', ['-czf', tarball, '-C', root, 'package'], { stdio: 'pipe' });
  rmSync(packageRoot, { recursive: true, force: true });
  const checksums = join(root, 'checksums.sha256');
  writeFileSync(checksums, `${sha256(readFileSync(tarball))}  ${TARBALL_NAME}\n`);
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  return { root, tarball, checksums };
}

function createRepo(config: Record<string, unknown>): string {
  const repo = mkdtempSync(join(tmpdir(), 'fg-rollback-preflight-repo-'));
  mkdirSync(join(repo, '.opencode'), { recursive: true });
  writeFileSync(join(repo, '.opencode', 'flowguard.json'), `${JSON.stringify(config, null, 2)}\n`);
  cleanups.push(() => rmSync(repo, { recursive: true, force: true }));
  return repo;
}

function withCwd<T>(directory: string, fn: () => Promise<T>): Promise<T> {
  const previous = process.cwd();
  process.chdir(directory);
  return fn().finally(() => process.chdir(previous));
}

describe('rollback preflight CLI arguments', () => {
  it('requires explicit host, scope, and target tarball', () => {
    expect(parseInspectArgs(['--rollback-preflight'])).toEqual({
      ok: false,
      error: '--rollback-preflight requires --host',
    });
    expect(parseInspectArgs(['--rollback-preflight', '--host', 'opencode'])).toEqual({
      ok: false,
      error: '--rollback-preflight requires --install-scope',
    });
    expect(
      parseInspectArgs(['--rollback-preflight', '--host', 'opencode', '--install-scope', 'repo']),
    ).toEqual({ ok: false, error: '--rollback-preflight requires --target-tarball' });
  });

  it('accepts the documented rollback preflight flags and rejects mixing modes', () => {
    const parsed = parseInspectArgs([
      '--rollback-preflight',
      '--host',
      'codex',
      '--install-scope',
      'global',
      '--target-tarball',
      './flowguard-core-1.0.0.tgz',
      '--checksums-file',
      './checksums.sha256',
      '--json',
    ]);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.args.rollbackPreflight).toBe(true);
      expect(parsed.args.host).toBe('codex');
      expect(parsed.args.installScope).toBe('global');
      expect(parsed.args.targetTarball).toBe('./flowguard-core-1.0.0.tgz');
      expect(parsed.args.checksumsFile).toBe('./checksums.sha256');
    }
    expect(parseInspectArgs(['--rollback-preflight', '--session', 'sid'])).toEqual({
      ok: false,
      error: '--rollback-preflight cannot be combined with session, upgrade, or ISO modes',
    });
    expect(parseInspectArgs(['--host', 'opencode'])).toEqual({
      ok: false,
      error:
        '--host, --install-scope, --target-tarball, and --checksums-file require --rollback-preflight',
    });
  });
});

describe('rollback preflight', () => {
  it('verifies artifact-bound checksum, schema compatibility, and target-runtime policy', async () => {
    const artifact = createTargetArtifact();
    const repo = createRepo({
      schemaVersion: 'v1',
      policy: { defaultMode: 'regulated', enforceRiskClassification: true },
    });
    const result = await withCwd(repo, () =>
      performRollbackPreflight({
        host: 'opencode',
        scope: 'repo',
        targetTarball: artifact.tarball,
        checksumsFile: artifact.checksums,
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.targetVersion).toBe('1.0.0');
      expect(result.currentPolicy.effective).toBe('regulated');
      expect(result.targetPolicy.effective).toBe('regulated');
      expect(result.protectionClassification).toBe('equal');
      expect(formatPolicyEvidenceLine('target', result.targetPolicy)).toContain(
        'effective=regulated',
      );
    }
  });

  it('resolves effective policy with the target runtime central uplift', async () => {
    const artifact = createTargetArtifact();
    const repo = createRepo({ schemaVersion: 'v1', policy: {} });
    const central = join(artifact.root, 'central-policy.json');
    writeFileSync(central, JSON.stringify({ schemaVersion: 'v1', minimumMode: 'regulated' }));
    const restore = withTestEnv({ FLOWGUARD_POLICY_PATH: central });
    try {
      const result = await withCwd(repo, () =>
        performRollbackPreflight({
          host: 'opencode',
          scope: 'repo',
          targetTarball: artifact.tarball,
          checksumsFile: artifact.checksums,
        }),
      );
      expect(result.ok).toBe(true);
      if (result.ok) {
        expect(result.targetPolicy.requested).toBe('team');
        expect(result.targetPolicy.effective).toBe('regulated');
        expect(result.targetPolicy.source).toBe('central');
        expect(result.targetPolicy.centralMinimum).toBe('regulated');
      }
    } finally {
      restore();
    }
  });

  it('rejects a config with the entire policy section missing before any rollback mutation', async () => {
    const artifact = createTargetArtifact();
    const repo = createRepo({ schemaVersion: 'v1' });
    const configPath = join(repo, '.opencode', 'flowguard.json');
    const before = readFileSync(configPath, 'utf-8');
    const result = await withCwd(repo, () =>
      performRollbackPreflight({
        host: 'opencode',
        scope: 'repo',
        targetTarball: artifact.tarball,
        checksumsFile: artifact.checksums,
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.code).toBe('CURRENT_CONFIG_INVALID');
      expect(result.reason).toContain('requires an explicit policy section');
    }
    expect(readFileSync(configPath, 'utf-8')).toBe(before);
  });

  it('fails bound checksum verification for a manifest entry for another file', async () => {
    const artifact = createTargetArtifact();
    const repo = createRepo({ schemaVersion: 'v1', policy: { defaultMode: 'regulated' } });
    writeFileSync(artifact.checksums, `${'a'.repeat(64)}  another-file.tgz\n`);
    const result = await withCwd(repo, () =>
      performRollbackPreflight({
        host: 'opencode',
        scope: 'repo',
        targetTarball: artifact.tarball,
        checksumsFile: artifact.checksums,
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('TARBALL_NOT_FOUND');
  });

  it('fails bound checksum verification for a malformed manifest line', async () => {
    const artifact = createTargetArtifact();
    const repo = createRepo({ schemaVersion: 'v1', policy: { defaultMode: 'regulated' } });
    writeFileSync(artifact.checksums, `not-a-checksum-line\n`);
    const result = await withCwd(repo, () =>
      performRollbackPreflight({
        host: 'opencode',
        scope: 'repo',
        targetTarball: artifact.tarball,
        checksumsFile: artifact.checksums,
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('TARBALL_INTEGRITY_FAILED');
  });

  it('rejects configuration fields the target schema would drop', async () => {
    const artifact = createTargetArtifact();
    const repo = createRepo({
      schemaVersion: 'v1',
      policy: { defaultMode: 'regulated', reviewBudget: { plan: 2 } },
    });
    // Current config is intentionally malformed for the target schema; preflight
    // must fail closed before any mutation.
    const result = await withCwd(repo, () =>
      performRollbackPreflight({
        host: 'opencode',
        scope: 'repo',
        targetTarball: artifact.tarball,
        checksumsFile: artifact.checksums,
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('CONFIG_INCOMPATIBLE');
  });

  it('blocks a target runtime whose effective protection is weaker than current', async () => {
    const artifact = createTargetArtifact({ weakerPolicy: true });
    const repo = createRepo({
      schemaVersion: 'v1',
      policy: { defaultMode: 'regulated', enforceRiskClassification: true },
    });
    const result = await withCwd(repo, () =>
      performRollbackPreflight({
        host: 'opencode',
        scope: 'repo',
        targetTarball: artifact.tarball,
        checksumsFile: artifact.checksums,
      }),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe('POLICY_PROTECTION_REGRESSION');
  });
});
