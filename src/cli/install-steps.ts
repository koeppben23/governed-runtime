/**
 * @module cli/install-steps
 * @description Decomposed install steps for the FlowGuard install command.
 *
 * Each function performs a single responsibility within the install lifecycle:
 * validation, snapshot, artifact writing, config merging, dependency install.
 *
 * @version v1
 */

import { existsSync } from 'node:fs';
import { copyFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { globalConfigPath } from '../adapters/persistence.js';
import { getAdapterLogger } from '../logging/adapter-logger.js';
import {
  claudeCodePluginSnapshotPaths,
  installClaudeCodePlugin,
  writeClaudeCodePluginInstallHint,
} from './claude-code-plugin-install.js';
import {
  codexInstallStatus,
  codexPluginSnapshotPaths,
  installCodexPlugin,
  resolveCodexMarketplacePath,
  resolveCodexPluginRoot,
} from './codex-plugin-install.js';
import { InstallError, pushError } from './install-helpers.js';
import {
  computeMandatesDigest,
  reviewerDefinitionForPlatform,
  resolveTarget,
  writeIfAbsent,
} from './install-helpers.js';
import { verifyTarballChecksum } from './install-helpers-integrity.js';
import { snapshotForRollback } from './install-helpers-rollback.js';
import {
  buildInstallCommand,
  recoveryContextFromArgs,
  runningInstallerSourceNote,
  usesRunningInstallerPlaceholder,
} from './install-recovery-command.js';
import {
  FLOWGUARD_TARBALL_PATTERN,
  PACKAGE_VERSION,
  type CliArgs,
  type InstallContext,
  type InstallErrorCode,
  type InstallPlatform,
} from './install-types.js';
import { findPreState, type SnapshotResult } from './install-config.js';
import type { RollbackEntry } from './install-helpers-rollback.js';
import type { InstallMutationSink } from './install-mutation-types.js';
import {
  assertManagedMandatesOwnership,
  assertNativeOpenCodeInstallTarget,
} from './install-ownership.js';
import { ensureDirTracked, MutationJournal } from './install-transaction.js';
import {
  COMMANDS,
  MANDATES_FILENAME,
  PLUGIN_WRAPPER,
  PLUGIN_RELATIVE_PATH,
  TUI_PLUGIN_WRAPPER,
  TUI_PLUGIN_RELATIVE_PATH,
  GUI_PLUGIN_BUNDLE,
  GUI_PLUGIN_RELATIVE_PATH,
  buildMandatesContent,
} from './templates.js';

// ─── Install context ─────────────────────────────────────────────────────────

export function initInstallContext(args: CliArgs): InstallContext {
  const installPlatform = args.installPlatform ?? 'opencode';
  const target = resolveTarget(args.installScope, installPlatform);
  return {
    installPlatform,
    target,
    ops: [],
    errors: [],
    errorDetails: [],
    warnings: [],
    notices: [],
    args,
  };
}

// ─── Step: Tarball validation ────────────────────────────────────────────────

export type TarballIntegrityStatus = 'verified' | 'unverified' | 'skipped';

export interface ValidatedTarball {
  valid: true;
  path: string;
  name: string;
  version: string;
  /** Truthful outcome of this invocation's tarball integrity handling. */
  integrity: TarballIntegrityStatus;
}

function failTarball(ctx: InstallContext, code: InstallErrorCode, msg: string): null {
  pushError(ctx.errors, ctx.errorDetails, new InstallError(code, msg));
  return null;
}

function missingCoreTarballMessage(ctx: InstallContext): string {
  const context = recoveryContextFromArgs(ctx.args);
  const command = buildInstallCommand(context);
  const sourceNote = usesRunningInstallerPlaceholder(context)
    ? `\n${runningInstallerSourceNote()}`
    : '';
  return (
    `ERROR: --core-tarball is required.\n` +
    (command !== null ? `Usage: ${command}\n` : '') +
    `Provide the matching flowguard-core-${PACKAGE_VERSION()}.tgz artifact.` +
    sourceNote
  );
}

export async function validateTarball(ctx: InstallContext): Promise<ValidatedTarball | null> {
  const { args } = ctx;

  if (!args.coreTarball) {
    return failTarball(ctx, 'MISSING_CORE_TARBALL', missingCoreTarballMessage(ctx));
  }

  const tarballPath = resolve(args.coreTarball);

  if (!existsSync(tarballPath)) {
    return failTarball(ctx, 'TARBALL_NOT_FOUND', `ERROR: Core tarball not found: ${tarballPath}`);
  }

  const tarballName = basename(tarballPath);
  const versionMatch = tarballName.match(FLOWGUARD_TARBALL_PATTERN);
  if (!versionMatch) {
    return failTarball(
      ctx,
      'TARBALL_NAME_INVALID',
      'ERROR: Tarball filename must match flowguard-core-{version}.tgz\n' +
        `  Found: ${tarballName}`,
    );
  }
  const tarballVersion = versionMatch[1];

  if (tarballVersion !== PACKAGE_VERSION()) {
    return failTarball(
      ctx,
      'TARBALL_VERSION_MISMATCH',
      `ERROR: Version mismatch.\n` +
        `  Tarball: ${tarballVersion}\n` +
        `  Installer: ${PACKAGE_VERSION()}\n` +
        `  Please use the correct tarball version.`,
    );
  }

  const integrity = await handleTarballIntegrity(ctx, tarballPath);
  if (integrity === null) return null;

  return {
    valid: true,
    path: tarballPath,
    name: tarballName,
    version: tarballVersion,
    integrity,
  };
}

async function handleTarballIntegrity(
  ctx: InstallContext,
  tarballPath: string,
): Promise<TarballIntegrityStatus | null> {
  const { args } = ctx;
  if (args.checksumsFile && args.allowUnverifiedTarball) {
    return failTarball(
      ctx,
      'CONFIG_INCOMPATIBLE_FLAGS',
      'ERROR: --checksums-file cannot be combined with --allow-unverified-tarball. ' +
        'Choose verified installation or the explicit unverified opt-out.',
    );
  }

  if (args.allowUnverifiedTarball) {
    ctx.warnings.push(
      'Tarball integrity verification explicitly skipped via --allow-unverified-tarball. ' +
        'This supply-chain opt-out is not recommended.',
    );
    getAdapterLogger().warn('cli', 'tarball verification explicitly skipped', {
      tarballPath,
      reason: 'explicit_opt_out',
    });
    return 'skipped';
  }

  const checksumsPath = args.checksumsFile ?? join(dirname(tarballPath), 'checksums.sha256');
  try {
    await verifyTarballChecksum(tarballPath, checksumsPath);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    getAdapterLogger().error('cli', 'tarball verification failed', { tarballPath, reason });
    const code = err instanceof InstallError ? err.code : 'TARBALL_INTEGRITY_FAILED';
    failTarball(ctx, code, `ERROR: Tarball integrity check failed: ${reason}`);
    return null;
  }
  return 'verified';
}

// ─── Step: Rollback snapshot ─────────────────────────────────────────────────

async function buildDirectorySnapshots(
  target: string,
  configTargetDir: string,
  installPlatform: InstallPlatform,
): Promise<RollbackEntry[]> {
  const entries: RollbackEntry[] = [];

  entries.push(await snapshotForRollback(target, 'directory'));

  if (configTargetDir !== target) {
    entries.push(await snapshotForRollback(configTargetDir, 'directory'));
  }

  if (installPlatform !== 'claude-code' && installPlatform !== 'codex') {
    entries.push(await snapshotForRollback(join(target, 'vendor'), 'directory'));
    entries.push(await snapshotForRollback(join(target, 'agents'), 'directory'));
    entries.push(await snapshotForRollback(join(target, 'commands'), 'directory'));
    entries.push(await snapshotForRollback(join(target, 'plugins'), 'directory'));
    entries.push(await snapshotForRollback(join(target, 'plugins', 'flowguard'), 'directory'));
  } else {
    entries.push(await snapshotForRollback(join(target, 'vendor'), 'directory'));
    if (installPlatform === 'claude-code') {
      entries.push(await snapshotForRollback(join(target, 'flowguard-plugin'), 'directory'));
    }
  }

  entries.push(await snapshotForRollback(join(configTargetDir, 'node_modules'), 'directory'));
  return entries;
}

export function resolveConfigTargetDir(ctx: InstallContext): string {
  const { target, installPlatform, args } = ctx;
  return installPlatform === 'opencode'
    ? args.installScope === 'global'
      ? dirname(globalConfigPath())
      : join(resolve('.'), '.opencode')
    : target;
}

export async function buildRollbackSnapshot(
  ctx: InstallContext,
  tarballName: string,
): Promise<SnapshotResult> {
  const { target, installPlatform, args } = ctx;
  const vendorPath = join(target, 'vendor');
  const vendorTarballPath = join(vendorPath, tarballName);
  const mandatesPath = join(target, MANDATES_FILENAME);

  const configTargetDir = resolveConfigTargetDir(ctx);
  const pkgPath = join(target, 'package.json');
  const cfgPath = join(configTargetDir, 'flowguard.json');
  const reviewerDefinition = reviewerDefinitionForPlatform(installPlatform);
  const reviewerPath = join(target, reviewerDefinition.relativePath);

  const mutationJournal = new MutationJournal();
  const dirEntries = await buildDirectorySnapshots(target, configTargetDir, installPlatform);

  const preStateEntries: RollbackEntry[] = [
    ...dirEntries,
    await snapshotForRollback(pkgPath, 'file'),
    await snapshotForRollback(cfgPath, 'file'),
    await snapshotForRollback(mandatesPath, 'file'),
    await snapshotForRollback(vendorTarballPath, 'file'),
    ...(installPlatform === 'claude-code'
      ? await Promise.all(
          claudeCodePluginSnapshotPaths(target).map(
            async (p) => await snapshotForRollback(p, 'file'),
          ),
        )
      : installPlatform === 'codex'
        ? await Promise.all(
            codexPluginSnapshotPaths(args.installScope).map(
              async (p) => await snapshotForRollback(p, 'file'),
            ),
          )
        : [
            await snapshotForRollback(join(target, PLUGIN_RELATIVE_PATH), 'file'),
            await snapshotForRollback(join(target, TUI_PLUGIN_RELATIVE_PATH), 'file'),
            await snapshotForRollback(join(target, GUI_PLUGIN_RELATIVE_PATH), 'file'),
            await snapshotForRollback(reviewerPath, 'file'),
            ...(await Promise.all(
              Object.keys(COMMANDS).map(
                async (name) => await snapshotForRollback(join(target, 'commands', name), 'file'),
              ),
            )),
          ]),
  ];

  return {
    preStateEntries,
    vendorTarballPath,
    mandatesPath,
    configTargetDir,
    pkgPath,
    cfgPath,
    reviewerPath,
    mutationJournal,
  };
}

// ─── Step: Prepare artifacts (native OpenCode entrypoint is published later) ──

function createInstallMutationSink(
  journal: MutationJournal,
  preStateEntries: RollbackEntry[],
): InstallMutationSink {
  return {
    ensureDir: async (path) => await ensureDirTracked(path, journal),
    recordFile: (path) => {
      journal.record(findPreState(preStateEntries, path));
    },
  };
}

async function writeClaudeCodeArtifacts(
  ctx: InstallContext,
  snapshot: SnapshotResult,
): Promise<void> {
  const journal = snapshot.mutationJournal;
  await ensureDirTracked(join(ctx.target, 'flowguard-plugin'), journal);
  const mutations = createInstallMutationSink(journal, snapshot.preStateEntries);
  ctx.ops.push(
    ...(await installClaudeCodePlugin(ctx.target, PACKAGE_VERSION(), ctx.args.force, mutations)),
  );
  const hintOp = await writeClaudeCodePluginInstallHint(ctx.target);
  ctx.ops.push(hintOp);
  if (hintOp.action !== 'skipped')
    journal.record(findPreState(snapshot.preStateEntries, hintOp.path));
}

async function writeCodexArtifacts(ctx: InstallContext, snapshot: SnapshotResult): Promise<void> {
  const journal = snapshot.mutationJournal;
  await ensureDirTracked(resolveCodexPluginRoot(ctx.args.installScope), journal);
  const mutations = createInstallMutationSink(journal, snapshot.preStateEntries);
  ctx.ops.push(
    ...(await installCodexPlugin(
      ctx.args.installScope,
      PACKAGE_VERSION(),
      ctx.args.force,
      mutations,
    )),
  );
}

async function writeOpencodeArtifacts(
  ctx: InstallContext,
  snapshot: SnapshotResult,
): Promise<void> {
  const { target, args } = ctx;
  const journal = snapshot.mutationJournal;
  const reviewerDefinition = reviewerDefinitionForPlatform(ctx.installPlatform);
  const reviewerPath = join(target, reviewerDefinition.relativePath);

  for (const [name, content] of Object.entries(COMMANDS)) {
    const cmdOp = await writeIfAbsent(join(target, 'commands', name), content, args.force);
    ctx.ops.push(cmdOp);
    if (cmdOp.action !== 'skipped') {
      journal.record(findPreState(snapshot.preStateEntries, join(target, 'commands', name)));
    }
  }

  const revOp = await writeIfAbsent(reviewerPath, reviewerDefinition.content, args.force);
  ctx.ops.push(revOp);
  if (revOp.action !== 'skipped')
    journal.record(findPreState(snapshot.preStateEntries, reviewerPath));
}

/** The watched entrypoint must never precede its installed dependency tree.
 * A running host can retain an unresolved package import even across /reload. */
export async function publishOpencodePlugin(
  ctx: InstallContext,
  snapshot: SnapshotResult,
): Promise<void> {
  const journal = snapshot.mutationJournal;
  await ensureDirTracked(join(ctx.target, 'plugins', 'flowguard'), journal);
  const pluginPath = join(ctx.target, PLUGIN_RELATIVE_PATH);
  const op = await writeIfAbsent(pluginPath, PLUGIN_WRAPPER, ctx.args.force);
  ctx.ops.push(op);
  if (op.action !== 'skipped') journal.record(findPreState(snapshot.preStateEntries, pluginPath));

  const tuiPath = join(ctx.target, TUI_PLUGIN_RELATIVE_PATH);
  const tuiOp = await writeIfAbsent(tuiPath, TUI_PLUGIN_WRAPPER, ctx.args.force);
  ctx.ops.push(tuiOp);
  if (tuiOp.action !== 'skipped') journal.record(findPreState(snapshot.preStateEntries, tuiPath));

  const guiPath = join(ctx.target, GUI_PLUGIN_RELATIVE_PATH);
  const guiOp = await writeIfAbsent(guiPath, GUI_PLUGIN_BUNDLE, ctx.args.force);
  ctx.ops.push(guiOp);
  if (guiOp.action !== 'skipped') journal.record(findPreState(snapshot.preStateEntries, guiPath));
}

export async function writeArtifacts(
  ctx: InstallContext,
  tarball: ValidatedTarball,
  snapshot: SnapshotResult,
): Promise<void> {
  const { target, installPlatform } = ctx;
  const journal = snapshot.mutationJournal;

  // Re-check immediately before the first mutation to close the TOCTOU window.
  // This is the same ownership authority used by the install preflight.
  await assertManagedMandatesOwnership(snapshot.mandatesPath);
  if (installPlatform === 'opencode') {
    await assertNativeOpenCodeInstallTarget(target, [
      target,
      ...(ctx.args.installScope === 'repo' ? [resolve('.')] : []),
    ]);
  }

  if (installPlatform !== 'claude-code' && installPlatform !== 'codex') {
    await ensureDirTracked(join(target, 'plugins'), journal);
    await ensureDirTracked(join(target, 'commands'), journal);
    await ensureDirTracked(join(target, 'agents'), journal);
  }

  await ensureDirTracked(dirname(snapshot.vendorTarballPath), journal);
  await copyFile(tarball.path, snapshot.vendorTarballPath);
  journal.record(findPreState(snapshot.preStateEntries, snapshot.vendorTarballPath));
  ctx.ops.push({ path: snapshot.vendorTarballPath, action: 'written' });

  const digest = computeMandatesDigest();
  const mandatesContent = buildMandatesContent(PACKAGE_VERSION(), digest);
  await ensureDirTracked(dirname(snapshot.mandatesPath), journal);
  await writeFile(snapshot.mandatesPath, mandatesContent, 'utf-8');
  journal.record(findPreState(snapshot.preStateEntries, snapshot.mandatesPath));
  ctx.ops.push({ path: snapshot.mandatesPath, action: 'written' });

  if (installPlatform === 'claude-code') {
    await writeClaudeCodeArtifacts(ctx, snapshot);
  } else if (installPlatform === 'codex') {
    await writeCodexArtifacts(ctx, snapshot);
  } else {
    await writeOpencodeArtifacts(ctx, snapshot);
  }
}

// ─── Step: Write config files (package.json, opencode.json, flowguard.json) ──

// ─── Step: Post-install notices ──────────────────────────────────────────────

export function emitPostInstallWarnings(ctx: InstallContext): void {
  const { installPlatform, target, args } = ctx;

  if (installPlatform === 'claude-code') {
    ctx.notices.push({
      kind: 'next',
      message: `Load FlowGuard in Claude Code with: claude --plugin-dir ${join(target, 'flowguard-plugin')}`,
    });
  } else if (installPlatform === 'codex') {
    const codexStatus = codexInstallStatus(args.installScope);
    const marketplacePath = resolveCodexMarketplacePath(args.installScope);
    if (codexStatus === 'MARKETPLACE_UNREADABLE' || codexStatus === 'MARKETPLACE_MALFORMED') {
      ctx.warnings.push(
        `Codex marketplace registration could not be verified: ${codexStatus} at ${marketplacePath}. Inspect the file before relying on activation.`,
      );
    } else {
      ctx.notices.push({
        kind: 'status',
        message: `Codex marketplace registration: ${codexStatus} at ${marketplacePath}`,
      });
    }
    ctx.warnings.push('Codex native plugin load: NOT_VERIFIED_NATIVE_LOAD');
    ctx.warnings.push(
      'Codex plugin hooks require [features].plugin_hooks = true and /hooks trust review before enforcement is verified.',
    );
  } else {
    ctx.notices.push({
      kind: 'next',
      message:
        'OpenCode V2 watches plugin changes; the install CLI verifies the running host after installation.' +
        ' Installation does not activate governance. Operator UI and reviewer assurance remain NOT_VERIFIED.',
    });
  }
}
