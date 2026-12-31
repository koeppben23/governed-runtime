/**
 * @module cli/install-types
 * @description Types, constants, and version helpers for the FlowGuard CLI installer.
 *
 * @version v1
 */

import {
  COMMANDS,
  MANDATES_FILENAME,
  REVIEWER_AGENT_FILENAME,
  PLUGIN_RELATIVE_PATH,
  TUI_PLUGIN_RELATIVE_PATH,
  GUI_PLUGIN_RELATIVE_PATH,
} from './templates.js';

export type { PolicyMode } from '../config/policy-types.js';
import type { PolicyMode } from '../config/policy-types.js';
import type { HostId } from '../shared/hosts.js';
export { PACKAGE_VERSION, resolvePackageRoot } from '../shared/package-version.js';

export type InstallScope = 'global' | 'repo';
export type InstallPlatform = HostId;
export type CliAction =
  'install' | 'uninstall' | 'doctor' | 'run' | 'serve' | 'inspect' | 'debug-export';
export type ScopeSource = 'default' | 'cli';

export interface CliArgs {
  action: CliAction;
  installScope: InstallScope;
  scopeSource?: ScopeSource;
  installPlatform?: InstallPlatform;
  policyMode: PolicyMode;
  force: boolean;
  /** True only when the caller explicitly supplied --policy-mode. */
  policyModeExplicit?: boolean;
  /** Explicit authorization for an evidenced policy-protection downgrade. */
  allowPolicyDowngrade?: boolean;
  /** Zero-side-effect installer preview; never touches the target or host. */
  dryRun?: boolean;
  /** Doctor CI mode: treat warning checks as failures while preserving the status contract. */
  strict?: boolean;
  coreTarball?: string;
  checksumsFile?: string;
  allowUnverifiedTarball?: boolean;
  restartHost?: boolean;
  logMode?: 'file' | 'console' | 'file+console';
}

export interface FileOp {
  path: string;
  action: 'written' | 'skipped' | 'merged' | 'removed' | 'not_found' | 'planned';
  reason?: string;
}

export interface CliError {
  code?: CliErrorCode;
  message: string;
  recoveryContext?: {
    path?: string;
    target?: string;
    host?: InstallPlatform;
    scope?: InstallScope;
  };
}

export interface CliNotice {
  kind: 'next' | 'status';
  message: string;
}

export interface CliResult {
  target: string;
  ops: FileOp[];
  errors: string[];
  errorDetails?: CliError[];
  warnings: string[];
  notices?: CliNotice[];
}

export interface InstallContext {
  installPlatform: InstallPlatform;
  target: string;
  ops: FileOp[];
  errors: string[];
  errorDetails: CliError[];
  warnings: string[];
  notices: CliNotice[];
  args: CliArgs;
}

export interface ArtifactDetection {
  found: boolean;
  artifacts: string[];
}

export type DoctorStatus =
  'ok' | 'missing' | 'modified' | 'unmanaged' | 'version_mismatch' | 'error' | 'warn' | 'info';

export type DoctorCheckCategory = 'installation' | 'operational';

/**
 * Readiness level a doctor check contributes evidence to. The levels are
 * intentionally separate: installed files never prove configuration, native
 * host load, or operational readiness.
 */
export type DoctorReadinessStage = 'installed' | 'configured' | 'native-load' | 'operational';

export interface DoctorCheck {
  file: string;
  status: DoctorStatus;
  detail?: string;
  check?: string;
  /**
   * Criterion group. Omitted means installation/configuration (fail-closed
   * default). Operational checks describe runtime, trust, or session readiness
   * that cannot be proven by installed files; their warnings stay visible and
   * honest as NOT_VERIFIED without failing the strict installation gate.
   */
  category?: DoctorCheckCategory;
  /**
   * Explicit readiness level for the doctor summary. Omitted checks default to
   * installation evidence; operational checks inherit their category.
   */
  readiness?: DoctorReadinessStage;
  /**
   * Additional readiness levels affected by the same finding. A missing
   * required plugin file, for example, makes both installation incomplete and
   * native load blocked without creating a second check or authority.
   */
  alsoAffects?: readonly DoctorReadinessStage[];
}

export const SHIPPED_EXECUTABLE_CHECK = 'shipped-executable';
export const BUILD_INFO_CHECK = 'build-info';

/** Canonical non-PATH CLI invocation model for user-facing recovery guidance. */
export const FLOWGUARD_TARBALL_PLACEHOLDER = '<flowguard-core-tarball>';
export const CLI_INVOCATION_PREFIX = `npx --package ${FLOWGUARD_TARBALL_PLACEHOLDER} flowguard`;

export const FLOWGUARD_OWNED_FILES = [
  MANDATES_FILENAME,
  PLUGIN_RELATIVE_PATH,
  TUI_PLUGIN_RELATIVE_PATH,
  GUI_PLUGIN_RELATIVE_PATH,
  `agents/${REVIEWER_AGENT_FILENAME}`,
  `subagents/${REVIEWER_AGENT_FILENAME}`,
  ...Object.keys(COMMANDS).map((name) => `commands/${name}`),
  'vendor',
] as const;

export const FLOWGUARD_TARBALL_PATTERN =
  /^flowguard-core-(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\.tgz$/;

export const FLOWGUARD_INSTRUCTION_ENTRIES: readonly string[] = [
  MANDATES_FILENAME,
  `.opencode/${MANDATES_FILENAME}`,
];

export function hasNonFlowGuardInstructions(instructions: string[]): boolean {
  return instructions.some((i) => !FLOWGUARD_INSTRUCTION_ENTRIES.includes(i));
}

export const FLOWGUARD_REVIEWER_MODEL_ENV = 'FLOWGUARD_REVIEWER_MODEL';
export const VALID_MODEL_ID_PATTERN = /^[A-Za-z0-9._/@:-]+$/;
export const FLOWGUARD_REVIEWER_EFFORT_ENV = 'FLOWGUARD_REVIEWER_EFFORT';
export const VALID_EFFORT_PATTERN = /^[a-z]+$/;
export const REVIEWER_EFFORT_VALUES = ['none', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type ReviewerEffort = (typeof REVIEWER_EFFORT_VALUES)[number];
export const OPENCODE_CONFIG_FILENAMES = ['opencode.jsonc', 'opencode.json'] as const;

export type InstallErrorCode =
  | 'TARBALL_CHECKSUMS_UNREADABLE'
  | 'TARBALL_DUPLICATE_ENTRY'
  | 'TARBALL_NOT_FOUND'
  | 'TARBALL_SHA256_MISMATCH'
  | 'TARBALL_NAME_INVALID'
  | 'TARBALL_VERSION_MISMATCH'
  | 'TARBALL_INTEGRITY_FAILED'
  | 'MISSING_CORE_TARBALL'
  | 'INSTALL_SCOPE_REQUIRED'
  | 'POLICY_DOWNGRADE_REQUIRES_AUTHORIZATION'
  | 'POLICY_BELOW_CENTRAL_MINIMUM'
  | 'POLICY_CONFIGURATION_INVALID'
  | 'CONFIG_INCOMPATIBLE_FLAGS'
  | 'ALREADY_INSTALLED'
  | 'MANAGED_ARTIFACT_CONFLICT'
  | 'TRANSACTION_RECOVERY_REQUIRED'
  | 'PARTIAL_INSTALL_CONFLICT'
  | 'OPENCODE_FRESH_INSTALL_REQUIRED'
  | 'OPENCODE_CONFIG_INVALID'
  | 'INSTALL_OWNERSHIP_UNAVAILABLE'
  | 'DEPENDENCY_INSTALL_FAILED'
  | 'INSTALL_LOCK_CONFLICT'
  | 'HOST_SERVICE_RECORD_INVALID'
  | 'HOST_SERVICE_UNSAFE_URL'
  | 'HOST_SERVICE_STALE'
  | 'HOST_RESTART_REQUIRED'
  | 'HOST_RESTART_FAILED'
  | 'HOST_PLUGIN_MISMATCH'
  | 'HOST_COMMAND_MISSING'
  | 'HOST_VERIFICATION_UNAVAILABLE'
  | 'REVIEWER_CONFIG_REJECTED'
  | 'REVIEWER_CONFIG_INVALID'
  | 'REVIEWER_TUNING_UNSUPPORTED';

/**
 * Internal installer classification codes carried by {@link CliInstallError}.
 * They are closed-union typed so a failure can never acquire an ad-hoc code.
 */
export type CliInstallErrorCode =
  | 'CODEX_MARKETPLACE_CORRUPTED'
  | 'CODEX_MARKETPLACE_LOCKED'
  | 'CODEX_MARKETPLACE_LOCK_OWNERSHIP_CHANGED'
  | 'DEPENDENCY_CORE_MISSING'
  | 'DEPENDENCY_INSTALL_FAILED'
  | 'INSTALL_LOCK_CONFLICT'
  | 'NON_OPENCODE_ARTIFACT_EXISTS'
  | 'NON_OPENCODE_CONFIG_EXISTS'
  | 'NON_OPENCODE_CONFIG_INVALID'
  | 'OWNERSHIP_MANIFEST_INVALID'
  | 'OWNERSHIP_MANIFEST_SCOPE_MISMATCH'
  | 'PACKAGE_MANAGER_UNAVAILABLE'
  | 'PRE_STATE_ENTRY_MISSING'
  | 'ROLLBACK_DIRECTORY_NOT_EMPTY'
  | 'ROLLBACK_REMOVE_SYMLINK'
  | 'ROLLBACK_REMOVE_TYPE_CHANGED'
  | 'ROLLBACK_RESTORE_SYMLINK'
  | 'ROLLBACK_RESTORE_TYPE_CHANGED'
  | 'ROLLBACK_SNAPSHOT_SYMLINK'
  | 'ROLLBACK_TARGET_TYPE_MISMATCH'
  | 'ROLLBACK_TARGET_TYPE_UNSUPPORTED'
  | 'ROLLBACK_TREE_SYMLINK'
  | 'ROLLBACK_TYPE_CONFLICT'
  | 'TRANSACTION_CLEANUP_INCOMPLETE'
  | 'TRANSACTION_CONFIG_TARGET_SYMLINK'
  | 'TRANSACTION_ISOLATED_REPLACEMENT_MISSING'
  | 'TRANSACTION_ISOLATION_AMBIGUOUS'
  | 'TRANSACTION_JOURNAL_FILENAME_MISMATCH'
  | 'TRANSACTION_JOURNAL_INCONSISTENT'
  | 'TRANSACTION_JOURNAL_LOAD_FAILED'
  | 'TRANSACTION_MULTIPLE_JOURNALS'
  | 'TRANSACTION_ORPHANED_ARTIFACTS'
  | 'TRANSACTION_PATH_OUTSIDE_TARGET'
  | 'TRANSACTION_PATH_TYPE_MISMATCH'
  | 'TRANSACTION_PATH_UNOWNED'
  | 'TRANSACTION_PHASE_INVALID'
  | 'TRANSACTION_RECOVERY_PHASE_UNSUPPORTED'
  | 'TRANSACTION_RESTORE_AMBIGUOUS'
  | 'TRANSACTION_RESTORE_VERIFICATION_FAILED'
  | 'TRANSACTION_SAVE_OLD_AMBIGUOUS'
  | 'TRANSACTION_STAGING_CORE_MISSING'
  | 'TRANSACTION_STAGING_NODE_MODULES_MISSING'
  | 'TRANSACTION_STAGING_NOT_DIRECTORY'
  | 'TRANSACTION_STAGING_SYMLINK'
  | 'TRANSACTION_SYMLINK_NOT_ALLOWED';

/** Every typed CLI error code, from both installer error classes. */
export type CliErrorCode = InstallErrorCode | CliInstallErrorCode;
