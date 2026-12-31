/**
 * @module cli/install-args
 * @description CLI argument parsing for the FlowGuard installer entrypoint.
 *
 * Split from install.ts following the file-size budget; parser behavior and
 * defaults are unchanged.
 *
 * @version v1
 */

import { HOST_IDS } from '../shared/hosts.js';
import { POLICY_MODES } from '../state/policy-mode.js';
import type { CliParseResult } from './parse-result.js';
import type {
  InstallScope,
  InstallPlatform,
  PolicyMode,
  CliAction,
  CliArgs,
  ScopeSource,
} from './install-types.js';

// ─── Argument Parsing ─────────────────────────────────────────────────────────

const VALID_POLICY_MODES: readonly PolicyMode[] = POLICY_MODES;
const VALID_SCOPES: readonly InstallScope[] = ['global', 'repo'] as const;
const VALID_PLATFORMS: readonly InstallPlatform[] = HOST_IDS;
const VALID_ACTIONS: readonly CliAction[] = [
  'install',
  'uninstall',
  'doctor',
  'run',
  'serve',
  'inspect',
  'debug-export',
] as const;

interface ParseState {
  installScope: InstallScope;
  scopeSource: ScopeSource;
  installPlatform: InstallPlatform;
  platformExplicit: boolean;
  policyMode: PolicyMode;
  policyModeExplicit: boolean;
  allowPolicyDowngrade: boolean;
  dryRun: boolean;
  strict: boolean;
  force: boolean;
  coreTarball: string | undefined;
  checksumsFile: string | undefined;
  allowUnverifiedTarball: boolean;
  restartHost: boolean | undefined;
  logMode: 'file' | 'console' | 'file+console' | undefined;
}

function initialParseState(): ParseState {
  return {
    installScope: 'global',
    scopeSource: 'default',
    installPlatform: 'opencode',
    platformExplicit: false,
    // Fail-closed default: a fresh install is human-gated (team) unless the
    // operator passes --policy-mode solo|team-ci for auto-approve behavior.
    policyMode: 'team',
    policyModeExplicit: false,
    allowPolicyDowngrade: false,
    dryRun: false,
    strict: false,
    force: false,
    coreTarball: undefined,
    checksumsFile: undefined,
    allowUnverifiedTarball: false,
    restartHost: undefined,
    logMode: undefined,
  };
}

function readNextValue(argv: string[], i: number): string | null {
  const next = argv[i + 1];
  return next ? next : null;
}

function isValidScope(value: string): value is InstallScope {
  return VALID_SCOPES.includes(value as InstallScope);
}
function isValidPlatform(value: string): value is InstallPlatform {
  return VALID_PLATFORMS.includes(value as InstallPlatform);
}
function isValidPolicyMode(value: string): value is PolicyMode {
  return VALID_POLICY_MODES.includes(value as PolicyMode);
}
function isValidLogMode(value: string): value is 'file' | 'console' | 'file+console' {
  return value === 'file' || value === 'console' || value === 'file+console';
}

function validateAndSetScope(st: ParseState, value: string): string | true {
  if (st.scopeSource === 'cli') return '--install-scope may only be specified once';
  if (!isValidScope(value)) return `Invalid install scope: ${value}`;
  st.installScope = value;
  st.scopeSource = 'cli';
  return true;
}

function validateAndSetPlatform(st: ParseState, value: string): string | true {
  if (st.platformExplicit) return '--platform/--host may only be specified once';
  if (!isValidPlatform(value)) return `Invalid platform: ${value}`;
  st.installPlatform = value;
  st.platformExplicit = true;
  return true;
}

function validateAndSetPolicyMode(st: ParseState, value: string): string | true {
  if (st.policyModeExplicit) return '--policy-mode may only be specified once';
  if (!isValidPolicyMode(value)) return `Invalid policy mode: ${value}`;
  st.policyMode = value;
  st.policyModeExplicit = true;
  return true;
}

function validateAndSetLogMode(st: ParseState, value: string): string | true {
  if (st.logMode !== undefined) return '--log-mode may only be specified once';
  if (!isValidLogMode(value)) return `Invalid log mode: ${value}`;
  st.logMode = value;
  return true;
}

function validateAndSetTarball(st: ParseState, value: string): true | string {
  if (st.coreTarball !== undefined) return '--core-tarball may only be specified once';
  st.coreTarball = value;
  return true;
}

function validateAndSetChecksums(st: ParseState, value: string): true | string {
  if (st.checksumsFile !== undefined) return '--checksums-file may only be specified once';
  st.checksumsFile = value;
  return true;
}

function handleValueFlag(st: ParseState, flag: string, value: string | null): string | true {
  if (value === null) return `${flag} requires a value`;

  switch (flag) {
    case '--install-scope':
      return validateAndSetScope(st, value);
    case '--platform':
    case '--host':
      return validateAndSetPlatform(st, value);
    case '--policy-mode':
      return validateAndSetPolicyMode(st, value);
    case '--core-tarball':
      return validateAndSetTarball(st, value);
    case '--checksums-file':
      return validateAndSetChecksums(st, value);
    case '--log-mode':
      return validateAndSetLogMode(st, value);
  }
  return `Unknown option: ${flag}`;
}

function parseOneArg(st: ParseState, arg: string, argv: string[], i: number): number | string {
  if (arg === '--help' || arg === '-h') return -2;

  const valueFlags = new Set([
    '--install-scope',
    '--platform',
    '--host',
    '--policy-mode',
    '--core-tarball',
    '--checksums-file',
    '--log-mode',
  ]);

  if (valueFlags.has(arg)) {
    const value = readNextValue(argv, i);
    const result = handleValueFlag(st, arg, value);
    if (result !== true) return result;
    return 2;
  }

  const booleanResult = parseBooleanFlag(st, arg);
  return booleanResult ?? -1;
}

const BOOLEAN_FLAG_SETTERS: Readonly<Record<string, (st: ParseState) => void>> = {
  '--force': (st) => {
    st.force = true;
  },
  '--allow-policy-downgrade': (st) => {
    st.allowPolicyDowngrade = true;
  },
  '--dry-run': (st) => {
    st.dryRun = true;
  },
  '--strict': (st) => {
    st.strict = true;
  },
  '--allow-unverified-tarball': (st) => {
    st.allowUnverifiedTarball = true;
  },
};

function parseBooleanFlag(st: ParseState, arg: string): number | string | null {
  const setter = BOOLEAN_FLAG_SETTERS[arg];
  if (setter) {
    setter(st);
    return 1;
  }
  if (arg === '--restart-host' || arg === '--no-restart-host') {
    const next = arg === '--restart-host';
    if (st.restartHost !== undefined && st.restartHost !== next) {
      return '--restart-host and --no-restart-host are mutually exclusive';
    }
    st.restartHost = next;
    return 1;
  }
  return null;
}

function buildArgs(action: CliAction, st: ParseState): CliArgs {
  return {
    action,
    installScope: st.installScope,
    scopeSource: st.scopeSource,
    installPlatform: st.installPlatform,
    policyMode: st.policyMode,
    policyModeExplicit: st.policyModeExplicit,
    allowPolicyDowngrade: st.allowPolicyDowngrade,
    dryRun: st.dryRun,
    ...(st.strict ? { strict: true } : {}),
    force: st.force,
    ...(st.coreTarball !== undefined ? { coreTarball: st.coreTarball } : {}),
    ...(st.checksumsFile !== undefined ? { checksumsFile: st.checksumsFile } : {}),
    allowUnverifiedTarball: st.allowUnverifiedTarball,
    ...(st.restartHost !== undefined ? { restartHost: st.restartHost } : {}),
    ...(st.logMode !== undefined ? { logMode: st.logMode } : {}),
  };
}

function makeDelegatedResult(action: string): CliParseResult<CliArgs> {
  return {
    kind: 'ok',
    value: {
      action: action as CliAction,
      installScope: 'global',
      scopeSource: 'default',
      installPlatform: 'opencode',
      policyMode: 'team',
      policyModeExplicit: false,
      allowPolicyDowngrade: false,
      dryRun: false,
      force: false,
    },
  };
}

function validateDryRunArgs(
  action: CliAction,
  st: ParseState,
): { error: string; hint?: string } | null {
  if (st.strict && action !== 'doctor') {
    return {
      error: '--strict is only supported for flowguard doctor',
      hint: 'Use --help for usage',
    };
  }
  if (!st.dryRun) return null;
  if (action !== 'install') {
    return {
      error: '--dry-run is only supported for flowguard install',
      hint: 'Use --help for usage',
    };
  }
  if (st.logMode === 'file' || st.logMode === 'file+console') {
    return {
      error: '--dry-run cannot use persistent file logging; use --log-mode console or omit it',
      hint: 'No files or logs were created.',
    };
  }
  return null;
}

function validateParsedArgs(
  action: CliAction,
  st: ParseState,
): { error: string; hint?: string } | null {
  if (st.checksumsFile && st.allowUnverifiedTarball) {
    return {
      error: '--checksums-file and --allow-unverified-tarball are mutually exclusive',
    };
  }
  if ((action === 'install' || action === 'uninstall') && st.scopeSource !== 'cli') {
    return {
      error:
        `--install-scope is required for ${action}: ` +
        'choose --install-scope repo (project-local) or --install-scope global deliberately',
      hint: 'No files or host configuration were changed.',
    };
  }
  if (st.allowPolicyDowngrade && !st.policyModeExplicit) {
    return {
      error: '--allow-policy-downgrade requires an explicit --policy-mode value',
      hint: 'Use --help for usage',
    };
  }
  return validateDryRunArgs(action, st);
}

function parseInstallArgs(action: CliAction, argv: string[]): CliParseResult<CliArgs> {
  const st = initialParseState();

  for (let i = 1; i < argv.length;) {
    const arg = argv[i];
    if (arg === undefined) return { kind: 'error', error: 'Unexpected empty argument' };
    const advance = parseOneArg(st, arg, argv, i);
    if (advance === -2) return { kind: 'help' };
    if (typeof advance === 'string')
      return { kind: 'error', error: advance, hint: 'Use --help for usage' };
    if (advance < 0)
      return { kind: 'error', error: `Unknown option: ${arg}`, hint: 'Use --help for usage' };
    i += advance;
  }

  const validation = validateParsedArgs(action, st);
  if (validation !== null) {
    return {
      kind: 'error',
      error: validation.error,
      ...(validation.hint ? { hint: validation.hint } : {}),
    };
  }
  return { kind: 'ok', value: buildArgs(action, st) };
}

/** Parse CLI arguments from process.argv. */
export function parseArgs(argv: string[]): CliParseResult<CliArgs> {
  const action = argv[0];
  if (action === '--help' || action === '-h') {
    return { kind: 'help' };
  }
  if (!action || !VALID_ACTIONS.includes(action as CliAction)) {
    return {
      kind: 'error',
      error: action ? `Unknown command: ${action}` : 'No command specified',
      hint: 'Use --help for usage',
    };
  }

  if (action === 'run' || action === 'serve' || action === 'inspect' || action === 'debug-export') {
    return makeDelegatedResult(action);
  }

  return parseInstallArgs(action as CliAction, argv);
}
