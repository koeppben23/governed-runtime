/**
 * @module documentation/__tests__/public-api-docs
 * @description Public API contract and extension-point documentation guards.
 *
 * @test-policy HAPPY, BAD, CORNER
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as flowguard from '../../index.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function read(relativePath: string): string {
  return readFileSync(join(REPO_ROOT, relativePath), 'utf-8').replace(/\r\n/g, '\n');
}

function packageSpecifiers(): string[] {
  const pkg = JSON.parse(read('package.json')) as { exports: Record<string, unknown> };
  return Object.keys(pkg.exports)
    .map((key) => (key === '.' ? '@flowguard/core' : `@flowguard/core/${key.replace(/^\.\//, '')}`))
    .sort();
}

describe('public API documentation contract', () => {
  it('lists every package.json export path in README and the public API JSDoc', () => {
    const expected = packageSpecifiers();
    const readme = read('README.md');
    const apiDocs = read('src/index.ts');
    const readmeEntries = [...readme.matchAll(/^\|\s*`(@flowguard\/core(?:\/[^`]+)?)`\s*\|/gm)]
      .map((match) => match[1])
      .sort();
    const jsdocEntries = [
      ...apiDocs.matchAll(/^\s*\*\s*\|\s*`(@flowguard\/core(?:\/[^`]+)?)`\s*\|/gm),
    ]
      .map((match) => match[1])
      .sort();

    expect(readmeEntries).toEqual(expected);
    expect(jsdocEntries).toEqual(expected);
  });

  it('keeps the public JSDoc quick start on real exported symbols', () => {
    const apiDocs = read('src/index.ts');
    expect(apiDocs).not.toContain('executeTicket');
    expect(apiDocs).toContain('getPolicyPreset');
    expect(apiDocs).toContain('FlowGuardPolicy');
  });

  it('exports every policy resolution API listed in README', () => {
    const readme = read('README.md');
    for (const name of [
      'getPolicyPreset',
      'resolvePolicyWithContext',
      'resolvePolicyFromSnapshot',
      'resolvePolicyForHydrate',
    ]) {
      expect(readme, name).toContain(`\`${name}(`);
      expect(
        (flowguard as unknown as Record<string, unknown>)[name],
        `${name} must be exported from @flowguard/core`,
      ).toBeDefined();
    }
  });

  it('documents the actual FlowGuardProfile profile contract', () => {
    const profiles = read('docs/profiles.md');
    expect(profiles).toContain('import type {');
    expect(profiles).toContain('FlowGuardProfile');
    expect(profiles).toContain('ProfileDetectionInput');
    expect(profiles).toContain('name:');
    expect(profiles).toContain('detect:');
    expect(profiles).not.toContain('ProfileDefinition');
    expect(profiles).not.toMatch(/\bdisplayName\s*:/);
    expect(profiles).not.toMatch(/\bsignals\s*:\s*\{/);
  });

  it('limits extension-point claims to public in-process APIs', () => {
    const deliveryScope = read('docs/delivery-scope.md');
    expect(deliveryScope).not.toContain('Register via config');
    expect(deliveryScope).toContain('Programmatic `defaultProfileRegistry`');
    expect(deliveryScope).toContain('Config-loaded custom reason/check plugins');
    expect(read('docs/admin-model.md')).toContain('Programmatic API only');
    const identity = read('PRODUCT_IDENTITY.md');
    expect(identity).not.toContain('register custom profiles, reason codes, and check executors');
    expect(identity).toContain('ProfileRegistry');
  });
});
