/**
 * @module cli/doctor-policy.test
 * @description Tests for the read-only configured/resolved/session policy projection.
 */

import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { FlowGuardConfigSchema } from '../config/flowguard-config.js';
import { writeState } from '../adapters/persistence.js';
import { initWorkspace, writeSessionPointer } from '../adapters/workspace/init.js';
import { makePolicySnapshot, makeState, FIXED_TIME } from '../fixtures.js';
import { buildDoctorPolicyResolutionChecks } from './doctor-policy.js';
import { formatDoctor } from './install-output.js';
import { setupCliTestEnvironment, tmpDir } from './install-test-helpers.test.js';

setupCliTestEnvironment();

describe('doctor policy resolution checks', () => {
  it('distinguishes configured and resolved policy and reports missing session binding', async () => {
    const config = FlowGuardConfigSchema.parse({
      schemaVersion: 'v1',
      policy: { defaultMode: 'regulated' },
    });
    const checks = await buildDoctorPolicyResolutionChecks(config, '/tmp/flowguard.json', 'repo');
    const byCheck = new Map(checks.map((check) => [check.check, check]));
    expect(byCheck.get('policy-configured')?.detail).toContain('defaultMode=regulated');
    expect(byCheck.get('policy-configured')?.detail).toContain('configScope=repo');
    expect(byCheck.get('policy-configured')?.detail).toContain('file=/tmp/flowguard.json');
    expect(byCheck.get('policy-resolved')?.detail).toContain('effective=regulated');
    expect(byCheck.get('policy-resolved')?.detail).toContain('resolutionSource=repo');
    expect(byCheck.get('policy-resolved')?.detail).toContain('configScope=repo');
    expect(byCheck.get('policy-resolved')?.detail).toContain('file=/tmp/flowguard.json');
    expect(byCheck.get('policy-session')?.detail).toContain('NOT_VERIFIED');

    const output = formatDoctor(checks, 'opencode');
    expect(output).toContain('Policy resolution:');
    expect(output).toContain('policy.configured');
    expect(output).toContain('policy.resolved');
    expect(output).toContain('policy.session');
    expect(output).toContain('3 policy resolution note(s)');
  });

  it('separates the global config file source from the canonical resolution source', async () => {
    const config = FlowGuardConfigSchema.parse({
      schemaVersion: 'v1',
      policy: { defaultMode: 'regulated' },
    });
    const globalFile = '/tmp/home/.config/opencode/flowguard.json';
    const checks = await buildDoctorPolicyResolutionChecks(config, globalFile, 'global');
    const configured = checks.find((check) => check.check === 'policy-configured')?.detail ?? '';
    const resolved = checks.find((check) => check.check === 'policy-resolved')?.detail ?? '';
    expect(configured).toContain('defaultMode=regulated');
    expect(configured).toContain('configScope=global');
    expect(configured).toContain(`file=${globalFile}`);
    expect(resolved).toContain('requested=regulated');
    expect(resolved).toContain('effective=regulated');
    expect(resolved).toContain('resolutionSource=repo');
    expect(resolved).toContain('configScope=global');
    expect(resolved).toContain(`file=${globalFile}`);
    expect(resolved).not.toContain('.opencode/flowguard.json');
    expect(resolved).not.toMatch(/(^|\s)source=/);
  });

  it('reports a configured weaker repo policy as a central-minimum error', async () => {
    const directory = await fs.mkdtemp(path.join(tmpDir, 'central-policy-'));
    const centralPath = path.join(directory, 'central-policy.json');
    await fs.writeFile(
      centralPath,
      JSON.stringify({ schemaVersion: 'v1', minimumMode: 'regulated' }),
      'utf-8',
    );
    const previous = process.env.FLOWGUARD_POLICY_PATH;
    process.env.FLOWGUARD_POLICY_PATH = centralPath;
    try {
      const config = FlowGuardConfigSchema.parse({
        schemaVersion: 'v1',
        policy: { defaultMode: 'team' },
      });
      const cfgPath = '/repo/.opencode/flowguard.json';
      const checks = await buildDoctorPolicyResolutionChecks(config, cfgPath, 'repo');
      const configured = checks.find((check) => check.check === 'policy-configured')?.detail ?? '';
      const resolved = checks.find((check) => check.check === 'policy-resolved')?.detail ?? '';
      expect(configured).toContain('defaultMode=team');
      expect(configured).toContain('configScope=repo');
      expect(configured).toContain(`file=${cfgPath}`);
      expect(resolved).toContain('POLICY_BELOW_CENTRAL_MINIMUM');
      expect(resolved).toContain("Configured policy mode 'team'");
    } finally {
      if (previous === undefined) delete process.env.FLOWGUARD_POLICY_PATH;
      else process.env.FLOWGUARD_POLICY_PATH = previous;
      await fs.rm(directory, { recursive: true, force: true });
    }
  });

  it('reports central uplift for the implicit default with file and resolution sources distinct', async () => {
    const directory = await fs.mkdtemp(path.join(tmpDir, 'central-default-'));
    const centralPath = path.join(directory, 'central-policy.json');
    await fs.writeFile(
      centralPath,
      JSON.stringify({ schemaVersion: 'v1', minimumMode: 'regulated' }),
      'utf-8',
    );
    const previous = process.env.FLOWGUARD_POLICY_PATH;
    process.env.FLOWGUARD_POLICY_PATH = centralPath;
    try {
      const config = FlowGuardConfigSchema.parse({ schemaVersion: 'v1' });
      const cfgPath = '/repo/.opencode/flowguard.json';
      const checks = await buildDoctorPolicyResolutionChecks(config, cfgPath, 'repo');
      const resolved = checks.find((check) => check.check === 'policy-resolved');
      expect(resolved?.status).toBe('info');
      expect(resolved?.detail).toContain('requested=team');
      expect(resolved?.detail).toContain('effective=regulated');
      expect(resolved?.detail).toContain('resolutionSource=central');
      expect(resolved?.detail).toContain('resolutionReason=default_weaker_than_central');
      expect(resolved?.detail).toContain('centralMinimum=regulated');
      expect(resolved?.detail).toContain(
        'configured default was below the central minimum, so the central minimum is effective',
      );
      const configured = checks.find((check) => check.check === 'policy-configured');
      expect(configured?.detail).toContain('implicit runtime default: team');
      expect(configured?.detail).toContain('no explicit defaultMode configured');
    } finally {
      if (previous === undefined) delete process.env.FLOWGUARD_POLICY_PATH;
      else process.env.FLOWGUARD_POLICY_PATH = previous;
      await fs.rm(directory, { recursive: true, force: true });
    }
  });

  it('reports a central-minimum resolution error as an error check', async () => {
    const previous = process.env.FLOWGUARD_POLICY_PATH;
    process.env.FLOWGUARD_POLICY_PATH = '/tmp/does-not-exist-central-policy.json';
    try {
      const config = FlowGuardConfigSchema.parse({ schemaVersion: 'v1' });
      const checks = await buildDoctorPolicyResolutionChecks(config, '/tmp/flowguard.json', 'repo');
      const resolved = checks.find((check) => check.check === 'policy-resolved');
      expect(resolved?.status).toBe('error');
      expect(resolved?.detail).toContain('CENTRAL_POLICY_MISSING');
      expect(resolved?.detail).toContain(
        'Next: correct the configuration or central policy authority',
      );
    } finally {
      if (previous === undefined) delete process.env.FLOWGUARD_POLICY_PATH;
      else process.env.FLOWGUARD_POLICY_PATH = previous;
    }
  });

  it('resolves the canonical global session pointer and workspace metadata', async () => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(tmpDir, 'session-root-')));
    execFileSync('git', ['init', '-q'], { cwd: root });
    const sessionId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    const workspace = await initWorkspace(root, sessionId);
    await writeState(
      workspace.sessionDir,
      makeState('READY', {
        id: sessionId,
        flowguardSessionId: sessionId,
        binding: {
          hostSessionId: sessionId,
          worktree: root,
          fingerprint: workspace.fingerprint,
          resolvedAt: FIXED_TIME,
        },
        policySnapshot: makePolicySnapshot({
          mode: 'regulated',
          requestedMode: 'regulated',
          effectiveGateBehavior: 'human_gated',
        }),
      }),
    );
    await writeSessionPointer(workspace.fingerprint, sessionId, workspace.sessionDir);

    const config = FlowGuardConfigSchema.parse({
      schemaVersion: 'v1',
      policy: { defaultMode: 'regulated' },
    });
    const globalChecks = await buildDoctorPolicyResolutionChecks(
      config,
      '/tmp/flowguard.json',
      'global',
    );
    expect(globalChecks.find((check) => check.check === 'policy-session')?.detail).toContain(
      'session-effective mode=regulated',
    );

    const previousCwd = process.cwd();
    process.chdir(root);
    try {
      const repoChecks = await buildDoctorPolicyResolutionChecks(
        config,
        '/tmp/flowguard.json',
        'repo',
      );
      expect(repoChecks.find((check) => check.check === 'policy-session')?.detail).toContain(
        'session-effective mode=regulated',
      );
    } finally {
      process.chdir(previousCwd);
    }

    const otherWorkspaceChecks = await buildDoctorPolicyResolutionChecks(
      config,
      '/tmp/flowguard.json',
      'repo',
    );
    expect(
      otherWorkspaceChecks.find((check) => check.check === 'policy-session')?.detail,
    ).toContain('another workspace');
  });
});
