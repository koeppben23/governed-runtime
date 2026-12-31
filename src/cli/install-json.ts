/** JSONC parsing and package dependency updates. Native plugin discovery does
 * not require writing the user's OpenCode configuration. */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parse as jsoncParse, type ParseError } from 'jsonc-parser';
import { ensureDir } from '../adapters/persistence.js';
import { FlowGuardConfigSchema } from '../config/flowguard-config.js';
import { getAdapterLogger } from '../logging/adapter-logger.js';
import { CliInstallError } from './errors.js';
import type { FileOp } from './install-types.js';
import { PACKAGE_JSON_TEMPLATE } from './templates.js';

export function parseJsonc<T = Record<string, unknown>>(content: string): T {
  const errors: ParseError[] = [];
  const result = jsoncParse(content, errors, { allowTrailingComma: true });
  const first = errors[0];
  if (first !== undefined) {
    throw new SyntaxError(`JSONC parse error at offset ${first.offset}: error code ${first.error}`);
  }
  return result as T;
}

/** Validate the exact FlowGuard file being merged, preserving tolerated keys. */
export function parseExistingFlowGuardConfig(
  raw: string,
  sourcePath: string,
): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new CliInstallError(
      'NON_OPENCODE_CONFIG_INVALID',
      `Existing FlowGuard config at ${sourcePath} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const validated = FlowGuardConfigSchema.safeParse(parsed);
  if (!validated.success) {
    const issue = validated.error.issues[0];
    const detail = issue
      ? `${issue.path.join('.') || '<root>'}: ${issue.message}`
      : 'unknown shape';
    throw new CliInstallError(
      'NON_OPENCODE_CONFIG_INVALID',
      `Existing FlowGuard config at ${sourcePath} is not a valid FlowGuard configuration (${detail}).`,
    );
  }
  return parsed as Record<string, unknown>;
}

async function safeRead(filePath: string): Promise<string | null> {
  try {
    return await readFile(filePath, 'utf-8');
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT')
      return null;
    throw err;
  }
}

export async function createMalformedJsonBackup(
  filePath: string,
  originalContent: string,
  now = new Date(),
): Promise<string> {
  const timestamp = now.toISOString().replace(/[-:.]/g, '');
  const backupPath = `${filePath}.flowguard-backup-${timestamp}`;
  await writeFile(backupPath, originalContent, { encoding: 'utf-8', flag: 'wx' });
  return backupPath;
}

export function vendorDependency(version: string): string {
  return `file:./vendor/flowguard-core-${version}.tgz`;
}

export type PackageJsonMutationPlan =
  | { readonly kind: 'write' }
  | { readonly kind: 'merge'; readonly parsed: Record<string, unknown> }
  | { readonly kind: 'replace-malformed'; readonly originalContent: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Shared planning authority for dry-run preview and actual package.json mutation. */
function planPackageJsonWrite(existing: string | null): PackageJsonMutationPlan {
  if (existing === null) return { kind: 'write' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(existing);
  } catch {
    return { kind: 'replace-malformed', originalContent: existing };
  }
  if (!isPlainObject(parsed)) {
    return { kind: 'replace-malformed', originalContent: existing };
  }
  if ('dependencies' in parsed && !isPlainObject(parsed['dependencies'])) {
    return { kind: 'replace-malformed', originalContent: existing };
  }
  return { kind: 'merge', parsed };
}

export async function planPackageJsonMutation(filePath: string): Promise<PackageJsonMutationPlan> {
  return planPackageJsonWrite(await safeRead(filePath));
}

export async function mergePackageJson(filePath: string, version: string): Promise<FileOp> {
  const plan = await planPackageJsonMutation(filePath);
  if (plan.kind === 'write') {
    await ensureDir(dirname(filePath));
    await writeFile(filePath, PACKAGE_JSON_TEMPLATE(version), 'utf-8');
    return { path: filePath, action: 'written' };
  }
  if (plan.kind === 'replace-malformed') {
    const backupPath = await createMalformedJsonBackup(filePath, plan.originalContent);
    getAdapterLogger().warn(
      'cli',
      'Package.json malformed or invalid, creating backup and overwriting',
      { filePath, backupPath },
    );
    await writeFile(filePath, PACKAGE_JSON_TEMPLATE(version), 'utf-8');
    return {
      path: filePath,
      action: 'written',
      reason: `existing package.json was malformed or invalid (backup: ${backupPath})`,
    };
  }
  const parsed = plan.parsed;
  const deps = (parsed['dependencies'] ?? {}) as Record<string, string>;
  deps['@flowguard/core'] = vendorDependency(version);
  if (!deps['zod']) deps['zod'] = '^4.0.0';
  parsed['dependencies'] = deps;
  await writeFile(filePath, JSON.stringify(parsed, null, 2) + '\n', 'utf-8');
  return { path: filePath, action: 'merged' };
}
