/**
 * @module cli/doctor-policy.test
 * @description Tests for the read-only configured/resolved/session policy projection.
 */

import { describe, it, expect } from 'vitest';
import { FlowGuardConfigSchema } from '../config/flowguard-config.js';
import { buildDoctorPolicyResolutionChecks } from './doctor-policy.js';
import { formatDoctor } from './install-output.js';

describe('doctor policy resolution checks', () => {
  it('distinguishes configured and resolved policy and reports missing session binding', async () => {
    const config = FlowGuardConfigSchema.parse({
      schemaVersion: 'v1',
      policy: { defaultMode: 'regulated' },
    });
    const checks = await buildDoctorPolicyResolutionChecks(config, '/tmp/flowguard.json', 'repo');
    const byCheck = new Map(checks.map((check) => [check.check, check]));
    expect(byCheck.get('policy-configured')?.detail).toContain('defaultMode=regulated');
    expect(byCheck.get('policy-resolved')?.detail).toContain('effective=regulated');
    expect(byCheck.get('policy-resolved')?.detail).toContain('source=repo');
    expect(byCheck.get('policy-session')?.detail).toContain('NOT_VERIFIED');

    const output = formatDoctor(checks, 'opencode');
    expect(output).toContain('Policy resolution:');
    expect(output).toContain('policy.configured');
    expect(output).toContain('policy.resolved');
    expect(output).toContain('policy.session');
    expect(output).toContain('3 policy resolution note(s)');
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
    } finally {
      if (previous === undefined) delete process.env.FLOWGUARD_POLICY_PATH;
      else process.env.FLOWGUARD_POLICY_PATH = previous;
    }
  });
});
