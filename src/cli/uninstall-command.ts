/**
 * @module cli/uninstall-command
 * @description FlowGuard uninstall command implementation.
 */

import { existsSync } from 'node:fs';
import { lstat } from 'node:fs/promises';
import { readdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { globalConfigPath } from '../adapters/persistence.js';
import { getAdapterLogger } from '../logging/adapter-logger.js';
import { CliInstallError } from './errors.js';
import {
  computeMandatesDigest,
  resolveTarget,
  reviewerDefinitionForPlatform,
  safeRead,
  safeUnlink,
  sha256,
  toCliError,
} from './install-helpers.js';
import type {
  CliArgs,
  CliError,
  CliNotice,
  CliResult,
  FileOp,
  InstallPlatform,
} from './install-types.js';
import { FLOWGUARD_OWNED_FILES, FLOWGUARD_TARBALL_PATTERN } from './install-types.js';
import {
  ownershipManifestPath,
  assertNoObsoleteOpenCodeInstallation,
  readInstallOwnershipManifest,
  type InstallOwnershipManifest,
} from './install-ownership.js';
import { uninstallClaudeCodePlugin, uninstallCodexPlugin } from './platform-uninstall.js';
import {
  COMMANDS,
  MANDATES_FILENAME,
  PLUGIN_WRAPPER,
  PLUGIN_RELATIVE_PATH,
  TUI_PLUGIN_WRAPPER,
  TUI_PLUGIN_RELATIVE_PATH,
  GUI_PLUGIN_BUNDLE,
  GUI_PLUGIN_RELATIVE_PATH,
  extractManagedBody,
  extractManagedDigest,
  isManagedArtifact,
} from './templates.js';

function isFlowGuardVendorArtifact(entry: string): boolean {
  return FLOWGUARD_TARBALL_PATTERN.test(entry);
}

async function cleanupVendorDir(fullPath: string): Promise<FileOp[]> {
  const ops: FileOp[] = [];
  try {
    if (!existsSync(fullPath)) return [{ path: fullPath, action: 'not_found' }];
    const entries = await readdir(fullPath);
    let removedCount = 0;
    for (const entry of entries) {
      if (!isFlowGuardVendorArtifact(entry)) continue;
      await safeUnlink(join(fullPath, entry));
      removedCount++;
      ops.push({ path: join(fullPath, entry), action: 'removed' });
    }
    const remaining = await readdir(fullPath);
    if (remaining.length === 0) {
      await rm(fullPath, { recursive: true, force: true });
      ops.push({ path: fullPath, action: 'removed', reason: 'empty vendor directory' });
    } else if (removedCount === 0) {
      ops.push({ path: fullPath, action: 'skipped', reason: 'no FlowGuard tarballs in vendor' });
    }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return [{ path: fullPath, action: 'not_found' }];
    }
    throw error;
  }
  return ops;
}

async function mayRemoveMandate(fullPath: string, warnings: string[]): Promise<boolean> {
  const content = await safeRead(fullPath);
  if (content === null) return true;
  if (!isManagedArtifact(content)) {
    warnings.push(`${MANDATES_FILENAME} has no valid managed envelope — preserved`);
    return false;
  }

  const fileDigest = extractManagedDigest(content);
  const expectedDigest = computeMandatesDigest();
  const fileBody = extractManagedBody(content);
  const bodyModified = fileBody !== null && sha256(fileBody) !== expectedDigest;
  if ((fileDigest && fileDigest !== expectedDigest) || bodyModified) {
    warnings.push(
      `${MANDATES_FILENAME} is FlowGuard-owned but from a different canonical mandate revision`,
    );
  }
  return true;
}

function expectedOpenCodeFile(relPath: string): string | null {
  if (relPath === PLUGIN_RELATIVE_PATH) return PLUGIN_WRAPPER;
  if (relPath === TUI_PLUGIN_RELATIVE_PATH) return TUI_PLUGIN_WRAPPER;
  if (relPath === GUI_PLUGIN_RELATIVE_PATH) return GUI_PLUGIN_BUNDLE;
  const reviewer = reviewerDefinitionForPlatform('opencode');
  if (relPath === reviewer.relativePath) return reviewer.content;
  if (relPath.startsWith('commands/')) return COMMANDS[basename(relPath)] ?? null;
  return null;
}

async function removeExactManagedFile(
  fullPath: string,
  expectedContent: string,
  warnings: string[],
): Promise<FileOp> {
  try {
    const entry = await lstat(fullPath);
    if (entry.isSymbolicLink() || !entry.isFile()) {
      warnings.push(`${fullPath} is not a regular managed file — preserved`);
      return { path: fullPath, action: 'skipped', reason: 'ownership/type mismatch' };
    }
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      return { path: fullPath, action: 'not_found' };
    throw error;
  }
  const content = await safeRead(fullPath);
  if (content === null) return { path: fullPath, action: 'not_found' };
  if (content !== expectedContent) {
    warnings.push(`${fullPath} differs from the FlowGuard-managed template — preserved`);
    return { path: fullPath, action: 'skipped', reason: 'ownership/content mismatch' };
  }
  await safeUnlink(fullPath);
  return { path: fullPath, action: 'removed' };
}

async function removeManagedFiles(
  target: string,
  platform: InstallPlatform,
  ops: FileOp[],
  warnings: string[],
): Promise<void> {
  for (const relPath of FLOWGUARD_OWNED_FILES) {
    const fullPath = join(target, relPath);

    if (relPath === MANDATES_FILENAME) {
      if (!(await mayRemoveMandate(fullPath, warnings))) {
        ops.push({
          path: fullPath,
          action: 'skipped',
          reason: 'same-named file is not a cryptographically valid FlowGuard managed artifact',
        });
      } else {
        const removed = await safeUnlink(fullPath);
        ops.push({ path: fullPath, action: removed ? 'removed' : 'not_found' });
      }
      continue;
    }

    if (relPath === 'vendor') {
      ops.push(...(await cleanupVendorDir(fullPath)));
      continue;
    }

    if (platform !== 'opencode') continue;
    const expected = expectedOpenCodeFile(relPath);
    if (expected === null) {
      if (existsSync(fullPath)) {
        warnings.push(
          `${fullPath} has no provable OpenCode FlowGuard template ownership — preserved`,
        );
        ops.push({ path: fullPath, action: 'skipped', reason: 'ownership not proven' });
      }
      continue;
    }
    ops.push(await removeExactManagedFile(fullPath, expected, warnings));
  }
}

function isGeneratedPackageShell(parsed: Record<string, unknown>): boolean {
  const allowed = new Set(['name', 'version', 'private', 'dependencies']);
  return (
    parsed['name'] === '@flowguard/opencode-runtime' &&
    parsed['private'] === true &&
    Object.keys(parsed).every((key) => allowed.has(key))
  );
}

function restoreCoreDependency(
  deps: Record<string, string>,
  ownership: InstallOwnershipManifest['packageJson'],
  pkgPath: string,
  warnings: string[],
): void {
  const current = deps['@flowguard/core'];
  const previous = ownership.previousCoreDependency;
  if (current !== ownership.installedCoreDependency) {
    if (current !== previous) {
      warnings.push(
        `${pkgPath}: @flowguard/core changed after FlowGuard installation — preserving current value`,
      );
    }
    return;
  }
  if (previous === null) {
    delete deps['@flowguard/core'];
    return;
  }
  deps['@flowguard/core'] = previous;
}

function restorePackageDependencies(
  parsed: Record<string, unknown>,
  ownership: InstallOwnershipManifest['packageJson'],
  pkgPath: string,
  warnings: string[],
): void {
  const deps = { ...((parsed['dependencies'] ?? {}) as Record<string, string>) };
  restoreCoreDependency(deps, ownership, pkgPath, warnings);
  if (ownership.zodAdded === true && deps['zod'] === '^4.0.0') delete deps['zod'];
  if (Object.keys(deps).length === 0) delete parsed['dependencies'];
  else parsed['dependencies'] = deps;
}

async function cleanupPackageJson(
  target: string,
  ownership: InstallOwnershipManifest | null,
  warnings: string[],
): Promise<FileOp[]> {
  const pkgPath = join(target, 'package.json');
  const pkgContent = await safeRead(pkgPath);
  if (!pkgContent) return [];

  if (ownership === null) {
    warnings.push(
      `${pkgPath}: dependency ownership is not provable — preserving package.json byte-for-byte`,
    );
    return [
      { path: pkgPath, action: 'skipped', reason: 'ownership not proven; no mutation performed' },
    ];
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(pkgContent) as Record<string, unknown>;
  } catch {
    return [{ path: pkgPath, action: 'skipped', reason: 'malformed JSON' }];
  }
  const packageOwnership = ownership.packageJson;
  restorePackageDependencies(parsed, packageOwnership, pkgPath, warnings);

  const restoreAbsent =
    packageOwnership.created === true && isGeneratedPackageShell(parsed) && !parsed['dependencies'];
  if (restoreAbsent) {
    await safeUnlink(pkgPath);
    return [
      {
        path: pkgPath,
        action: 'removed',
        reason: 'installer-created package restored to absent pre-state',
      },
    ];
  }

  const updated = JSON.stringify(parsed, null, 2) + '\n';
  if (updated === pkgContent) {
    return [
      { path: pkgPath, action: 'skipped', reason: 'owned dependency state already restored' },
    ];
  }
  await writeFile(pkgPath, updated, 'utf-8');
  return [
    {
      path: pkgPath,
      action: 'merged',
      reason: 'restored installer-owned dependency changes from provenance',
    },
  ];
}

async function cleanupEmptyDependencyDirectory(
  target: string,
  packageOps: readonly FileOp[],
): Promise<FileOp[]> {
  const packageRestoredToAbsent = packageOps.some(
    (op) =>
      op.action === 'removed' &&
      op.reason === 'installer-created package restored to absent pre-state',
  );
  if (!packageRestoredToAbsent) return [];

  const modulesPath = join(target, 'node_modules');
  try {
    const stat = await lstat(modulesPath);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      return [
        {
          path: modulesPath,
          action: 'skipped',
          reason: 'dependency-tree ownership/type mismatch; preserved',
        },
      ];
    }
    // Package-declaration provenance does not establish ownership of mutable
    // dependency contents. rmdir atomically refuses any nonempty directory.
    await rmdir(modulesPath);
    return [
      {
        path: modulesPath,
        action: 'removed',
        reason: 'empty dependency directory after restoring installer-created package shell',
      },
    ];
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return [{ path: modulesPath, action: 'not_found' }];
    }
    if (
      error instanceof Error &&
      'code' in error &&
      (error.code === 'ENOTEMPTY' || error.code === 'EEXIST')
    ) {
      return [
        {
          path: modulesPath,
          action: 'skipped',
          reason:
            'nonempty dependency directory; exclusive content ownership not proven; preserved',
        },
      ];
    }
    throw error;
  }
}

async function cleanupOpencodeConfig(args: CliArgs, target: string): Promise<FileOp[]> {
  const installPlatform = args.installPlatform ?? 'opencode';
  if (installPlatform === 'opencode') return [];
  if (installPlatform === 'claude-code') return uninstallClaudeCodePlugin(target);
  return uninstallCodexPlugin(args.installScope);
}

async function cleanupEmptyCodexTarget(target: string): Promise<FileOp> {
  try {
    await rmdir(target);
    return { path: target, action: 'removed', reason: 'empty FlowGuard Codex target' };
  } catch (error) {
    if (error instanceof Error && 'code' in error) {
      if (error.code === 'ENOENT') return { path: target, action: 'not_found' };
      if (error.code === 'ENOTEMPTY' || error.code === 'EEXIST') {
        return {
          path: target,
          action: 'skipped',
          reason: 'Codex target contains preserved or non-FlowGuard content',
        };
      }
    }
    throw error;
  }
}

async function resolveUninstallOwnership(
  args: CliArgs,
  target: string,
): Promise<InstallOwnershipManifest | null> {
  const manifestPath = ownershipManifestPath(target);
  const ownership = await readInstallOwnershipManifest(target);
  if (ownership === null && existsSync(manifestPath)) {
    throw new CliInstallError(
      'OWNERSHIP_MANIFEST_INVALID',
      `${manifestPath} exists but is not a valid FlowGuard ownership manifest; refusing uninstall because ownership cannot be proven`,
    );
  }
  if (
    ownership &&
    (ownership.platform !== (args.installPlatform ?? 'opencode') ||
      ownership.scope !== args.installScope)
  ) {
    throw new CliInstallError(
      'OWNERSHIP_MANIFEST_SCOPE_MISMATCH',
      `${manifestPath} belongs to another host/scope; preserving installation and evidence.`,
    );
  }
  if ((args.installPlatform ?? 'opencode') === 'opencode') {
    await assertNoObsoleteOpenCodeInstallation(target, [
      target,
      ...(args.installScope === 'repo' ? [resolve('.')] : []),
    ]);
  }
  return ownership;
}

function runtimeConfigPath(
  args: CliArgs,
  target: string,
  installPlatform: InstallPlatform,
): string {
  if (installPlatform !== 'opencode') return join(target, 'flowguard.json');
  return args.installScope === 'global'
    ? globalConfigPath()
    : join(resolve('.'), '.opencode', 'flowguard.json');
}

async function cleanupRuntimeConfig(
  args: CliArgs,
  target: string,
  installPlatform: InstallPlatform,
  ownership: InstallOwnershipManifest | null,
  result: { readonly ops: FileOp[]; readonly warnings: string[] },
): Promise<void> {
  const cfgPath = runtimeConfigPath(args, target, installPlatform);
  // A same-named runtime config is user data unless a valid, scope-matched
  // installation manifest establishes that FlowGuard provisioned this scope.
  // Do not turn an orphaned/partial install into destructive config cleanup.
  if (ownership === null && existsSync(cfgPath)) {
    result.warnings.push(`${cfgPath}: configuration ownership is not proven — preserved`);
    result.ops.push({
      path: cfgPath,
      action: 'skipped',
      reason: 'configuration ownership not proven',
    });
    return;
  }
  const removedCfg = await safeUnlink(cfgPath);
  result.ops.push({ path: cfgPath, action: removedCfg ? 'removed' : 'not_found' });
}

function hostUnloadNotices(
  installPlatform: InstallPlatform,
  target: string,
  errors: readonly string[],
  ops: readonly FileOp[],
): CliNotice[] {
  const removedNativePlugin =
    installPlatform === 'opencode' &&
    errors.length === 0 &&
    ops.some((op) => op.path === join(target, PLUGIN_RELATIVE_PATH) && op.action === 'removed');
  if (!removedNativePlugin) return [];
  return [
    {
      kind: 'next',
      message:
        'Managed files were removed, but a running OpenCode service may still have the plugin loaded. After safely completing active work, reload that location or restart the service and verify FlowGuard is absent from the live plugin list. File removal alone is not proof of unload.',
    },
  ];
}

export async function uninstall(args: CliArgs): Promise<CliResult> {
  if (args.scopeSource !== 'cli') {
    const message =
      '--install-scope is required for uninstall: choose --install-scope repo (project-local) or --install-scope global deliberately.';
    return {
      target: '',
      ops: [],
      errors: [message],
      errorDetails: [{ code: 'INSTALL_SCOPE_REQUIRED', message }],
      warnings: [],
      notices: [],
    };
  }
  const installPlatform = args.installPlatform ?? 'opencode';
  const target = resolveTarget(args.installScope, installPlatform);
  const ops: FileOp[] = [];
  const errors: string[] = [];
  const errorDetails: CliError[] = [];
  const warnings: string[] = [];

  try {
    const manifestPath = ownershipManifestPath(target);
    const ownership = await resolveUninstallOwnership(args, target);
    await removeManagedFiles(target, installPlatform, ops, warnings);
    const packageOps = await cleanupPackageJson(target, ownership, warnings);
    ops.push(...packageOps);
    ops.push(...(await cleanupEmptyDependencyDirectory(target, packageOps)));
    ops.push(...(await cleanupOpencodeConfig(args, target)));

    await cleanupRuntimeConfig(args, target, installPlatform, ownership, { ops, warnings });

    const removedManifest = await safeUnlink(manifestPath);
    ops.push({ path: manifestPath, action: removedManifest ? 'removed' : 'not_found' });
    if (installPlatform === 'codex') ops.push(await cleanupEmptyCodexTarget(target));
  } catch (err) {
    getAdapterLogger().error('cli', 'uninstall command failed', {
      error: err instanceof Error ? err.message : String(err),
    });
    errors.push(err instanceof Error ? err.message : String(err));
    errorDetails.push(toCliError(err));
  }

  const notices = hostUnloadNotices(installPlatform, target, errors, ops);
  return { target, ops, errors, errorDetails, warnings, notices };
}
