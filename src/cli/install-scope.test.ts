/**
 * @module cli/install-scope.test
 * @description Missing-scope fail-closed tests for install and uninstall.
 * @test-policy BAD, EDGE
 */

import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { install } from './install-command.js';
import { uninstall } from './uninstall-command.js';
import {
  createMockTarball,
  repoArgs,
  setupCliTestEnvironment,
  tmpDir,
} from './install-test-helpers.test.js';

setupCliTestEnvironment();

async function snapshotTree(root: string): Promise<string[]> {
  const entries: string[] = [];
  async function visit(current: string): Promise<void> {
    if (!existsSync(current)) return;
    const info = await stat(current);
    if (!info.isDirectory()) {
      entries.push(`${current}:${(await readFile(current)).toString('base64')}`);
      return;
    }
    const children = await readdir(current, { withFileTypes: true });
    for (const child of children.sort((a, b) => a.name.localeCompare(b.name))) {
      await visit(path.join(current, child.name));
    }
  }
  await visit(root);
  return entries;
}

describe('mandatory install scope', () => {
  it('rejects install without explicit scope before creating files or locks', async () => {
    const tarball = await createMockTarball();
    const before = await snapshotTree(tmpDir);
    const result = await install({
      ...repoArgs({ coreTarball: tarball }),
      scopeSource: 'default',
    });
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errorDetails?.[0]?.code).toBe('INSTALL_SCOPE_REQUIRED');
    expect(result.ops).toEqual([]);
    expect(await snapshotTree(tmpDir)).toEqual(before);
    expect(existsSync(path.join(tmpDir, '.install.lock'))).toBe(false);
  });

  it('rejects uninstall without explicit scope before creating files or locks', async () => {
    const before = await snapshotTree(tmpDir);
    const result = await uninstall({
      action: 'uninstall',
      installScope: 'global',
      scopeSource: 'default',
      installPlatform: 'opencode',
      policyMode: 'team',
      force: false,
    });
    expect(result.errors.length).toBeGreaterThan(0);
    expect(result.errorDetails?.[0]?.code).toBe('INSTALL_SCOPE_REQUIRED');
    expect(result.ops).toEqual([]);
    expect(await snapshotTree(tmpDir)).toEqual(before);
    expect(existsSync(path.join(tmpDir, '.install.lock'))).toBe(false);
  });
});
