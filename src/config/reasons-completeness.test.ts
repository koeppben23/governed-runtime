/**
 * @module config/reasons-completeness.test
 * @description Build-time guard: every code-string referenced as a `code:`
 * literal in non-test source files MUST be registered in SEED_REASONS.
 *
 * Prevents F1-class regressions where a new error path emits a code that
 * has no recovery steps. Runtime formatting marks unregistered codes visibly,
 * but production code should not rely on that fallback for governance paths.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { defaultReasonRegistry } from './reasons.js';

const SRC_ROOT = join(process.cwd(), 'src');
const CODE_LITERAL_PATTERN = /code:\s*['"]([A-Z][A-Z0-9_]+)['"]/g;
// Reason codes are also emitted positionally via helper calls such as
// `formatBlocked('CODE')` / `strictBlockedOutput('CODE')`. These are NOT
// `code:` object properties, so the property pattern above misses them. Guard
// them explicitly to prevent unregistered-code regressions on those paths.
const BLOCK_HELPER_PATTERN = /(?:formatBlocked|strictBlockedOutput)\(\s*['"]([A-Z][A-Z0-9_]+)['"]/g;
// ProofGraph enforcement mapping (audit/proofgraph/reason-code-mapping.ts)
// emits registry codes as OBJECT-MAP VALUES and switch RETURNS — e.g.
// `evidence_missing: 'PROOFGRAPH_ASSERTION_EVIDENCE_MISSING'` or
// `return 'PROOFGRAPH_AGGREGATE_SCOPE_UNATTESTED'`. These are neither `code:`
// properties nor formatBlocked('CODE') calls, so both patterns above miss
// them. Scan mapping-value literals explicitly so the F1 guard also covers
// ProofGraph enforcement outputs (gate and status consume this mapping).
const MAPPING_CODE_PATTERN = /['"]([A-Z][A-Z0-9_]+)['"]/g;
const PROOFGRAPH_MAPPING_FILE = 'reason-code-mapping.ts';

/**
 * Typed governance boundary error-code unions. Every code of these unions can
 * reach `formatError()` at a tool boundary and must therefore have a catalog
 * entry; internal/transport/library error classes are intentionally out of
 * scope (they must not be merged into the governance taxonomy).
 */
const BOUNDARY_ERROR_UNIONS: readonly {
  readonly file: string;
  readonly unions: readonly string[];
}[] = [
  { file: 'adapters/workspace/types.ts', unions: ['WorkspaceErrorCode'] },
  { file: 'adapters/persistence-core.ts', unions: ['PersistenceErrorCode'] },
  { file: 'config/policy-errors.ts', unions: ['PolicyConfigurationErrorCode'] },
  { file: 'adapters/actor.ts', unions: ['ActorClaimErrorCode', 'ActorIdentityErrorCode'] },
  { file: 'adapters/binding.ts', unions: ['BindingErrorCode'] },
  { file: 'adapters/git-command.ts', unions: ['GitErrorCode'] },
  {
    file: 'adapters/workspace/evidence-artifact-core.ts',
    unions: ['EvidenceArtifactErrorCode'],
  },
];

/** Extract the string literals of one `export type <name> = ...;` union. */
function collectErrorCodeUnionLiterals(content: string, unionName: string): string[] {
  const match = content.match(new RegExp(`export type ${unionName}\\s*=([\\s\\S]*?);`));
  const body = match?.[1];
  if (body === undefined) return [];
  return [...body.matchAll(/'([A-Z][A-Z0-9_]+)'/g)].map((entry) => entry[1] ?? '');
}

// These codes are NOT registry codes — they are CRITICAL/error severities,
// audit event codes, or external library codes. Excluded explicitly.
const EXCLUDED_CODES: ReadonlySet<string> = new Set([
  'CRITICAL',
  'REVIEW_FAILED',
  'STATUS_ACTION_PROJECTION_MISSING_METADATA',
  'STATUS_DECISION_PROJECTION_EMPTY',
  'WHY_DECISION_PROJECTION_EMPTY',
  'WHY_ACTION_PROJECTION_EMPTY',
  'WHY_TERMINAL_PROJECTION_EMPTY',
  'FINISH_TERMINAL_PROJECTION_EMPTY',
  'RAIL_DECISION_PROJECTION_EMPTY',
  'RAIL_TERMINAL_PROJECTION_EMPTY',
  // CLI error codes — not reason registry codes
  'TARBALL_CHECKSUMS_UNREADABLE',
  'TARBALL_DUPLICATE_ENTRY',
  'TARBALL_NOT_FOUND',
  'TARBALL_SHA256_MISMATCH',
  'TARBALL_NAME_INVALID',
  'TARBALL_VERSION_MISMATCH',
  'TARBALL_INTEGRITY_FAILED',
  'CONFIG_INCOMPATIBLE',
  'CURRENT_CONFIG_INVALID',
  'CURRENT_POLICY_UNAVAILABLE',
  'POLICY_PROTECTION_REGRESSION',
  'POLICY_PROTECTION_UNVERIFIED',
  'TARGET_POLICY_RESOLVER_UNAVAILABLE',
  'TARGET_RUNTIME_UNAVAILABLE',
  'MISSING_CORE_TARBALL',
  'CONFIG_INCOMPATIBLE_FLAGS',
  'ALREADY_INSTALLED',
  'DEPENDENCY_INSTALL_FAILED',
  'INSTALL_LOCK_CONFLICT',
  'INSTALL_SCOPE_REQUIRED',
  'TRANSACTION_RECOVERY_REQUIRED',
  'POLICY_DOWNGRADE_REQUIRES_AUTHORIZATION',
  'POLICY_BELOW_CENTRAL_MINIMUM',
  'POLICY_CONFIGURATION_INVALID',
  'REVIEWER_CONFIG_REJECTED',
  'REVIEWER_CONFIG_INVALID',
  'REVIEWER_TUNING_UNSUPPORTED',

  // Pass-state registry code derived by reason-code-mapping.ts for PROVEN
  // claims (ClaimEnforcementState.registryCode). Never a blocking reason:
  // blockingStateFor('PROVEN') is null, so this code can never surface as a
  // blocked recovery path. Excluded from the registration guard deliberately.
  'PROOFGRAPH_EVIDENCE_PROVEN',
  // ISO/IEC 27001:2022 report finding code (`Iso27001FindingCode` vocabulary in
  // `src/audit/iso27001/selectors.ts`). Report findings are read-only projection
  // diagnostics, never runtime blocked-reason codes and never formatted through
  // the reason registry; they are deliberately kept out of SEED_REASONS.
  'APPLICABILITY_ASSERTION_UNVERIFIED',
]);

/**
 * Walks the source tree and collects every `code: 'FOO_BAR'` literal.
 *
 * Implementation note: uses `readdirSync(..., { withFileTypes: true })` to
 * obtain dirent kind in a single syscall, and reads file contents directly
 * (no separate existence check). This avoids the TOCTOU pattern flagged by
 * CodeQL `js/file-system-race` — there is no "check then use" window because
 * we never check before reading; we either succeed or surface the I/O error.
 *
 * Build-time only (vitest), no untrusted input, but the safer pattern is
 * trivial to apply and removes a static-analysis false-positive.
 */
function collectCodeLiterals(dir: string, acc: Set<string>): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      // Skip __tests__/ trees: non-.test.ts helpers there (e.g. probe
      // harnesses) carry diagnostic-only outcome codes, not governance
      // reason codes, and must not be held to registry completeness.
      if (entry.name === '__tests__') continue;
      collectCodeLiterals(fullPath, acc);
      continue;
    }
    if (!entry.isFile()) continue;
    if (!fullPath.endsWith('.ts')) continue;
    if (fullPath.endsWith('.test.ts')) continue;
    if (fullPath.endsWith('reasons.ts')) continue; // registry self-reference
    // Directive codes (WorkflowDirectiveCode in src/machine/workflow-directive.ts)
    // are a separate canonical vocabulary owned by the machine layer. They are
    // projected through directive-copy.ts and never formatted through the reason
    // registry, so they are not reason-registry codes and must not be held to
    // SEED_REASONS completeness.
    if (fullPath.endsWith('workflow-directive.ts')) continue;
    const content = readFileSync(fullPath, 'utf8');
    let match: RegExpExecArray | null;
    while ((match = CODE_LITERAL_PATTERN.exec(content)) !== null) {
      const code = match[1];
      if (code !== undefined && !EXCLUDED_CODES.has(code)) {
        acc.add(code);
      }
    }
    while ((match = BLOCK_HELPER_PATTERN.exec(content)) !== null) {
      const code = match[1];
      if (code !== undefined && !EXCLUDED_CODES.has(code)) {
        acc.add(code);
      }
    }
    if (fullPath.endsWith(PROOFGRAPH_MAPPING_FILE)) {
      while ((match = MAPPING_CODE_PATTERN.exec(content)) !== null) {
        const code = match[1];
        if (code !== undefined && !EXCLUDED_CODES.has(code)) {
          acc.add(code);
        }
      }
    }
  }
}

describe('SEED_REASONS completeness (F1 guard)', () => {
  const usedCodes = new Set<string>();
  collectCodeLiterals(SRC_ROOT, usedCodes);

  it('every referenced reason code is registered in the default registry', () => {
    const registered = new Set(defaultReasonRegistry.codes());
    const missing = [...usedCodes].filter((code) => !registered.has(code)).sort();
    expect(missing).toEqual([]);
  });

  it('every code of the typed governance boundary error unions is registered', () => {
    const offenders: string[] = [];
    for (const { file, unions } of BOUNDARY_ERROR_UNIONS) {
      const content = readFileSync(join(SRC_ROOT, file), 'utf8');
      for (const union of unions) {
        const codes = collectErrorCodeUnionLiterals(content, union);
        expect(codes.length, `${file}#${union}`).toBeGreaterThan(0);
        for (const code of codes) {
          if (!EXCLUDED_CODES.has(code) && defaultReasonRegistry.get(code) === undefined) {
            offenders.push(`${file}#${union}:${code}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('BAD fixture — the boundary-union detector flags an unregistered code', () => {
    const fixture =
      "export type SampleErrorCode =\n  | 'READ_FAILED'\n  | 'TOTALLY_NOT_REGISTERED';";
    const codes = collectErrorCodeUnionLiterals(fixture, 'SampleErrorCode');
    expect(codes).toEqual(['READ_FAILED', 'TOTALLY_NOT_REGISTERED']);
    expect(defaultReasonRegistry.get('TOTALLY_NOT_REGISTERED')).toBeUndefined();
  });

  it('every registered code has at least one non-empty recovery step', () => {
    const codes = defaultReasonRegistry.codes();
    const offenders: string[] = [];
    for (const code of codes) {
      const formatted = defaultReasonRegistry.format(code);
      if (formatted.recovery.length === 0) {
        offenders.push(code);
      }
    }
    expect(offenders).toEqual([]);
  });
});

// P10c: reason code split validation
describe('P10c — reason code split', () => {
  it('all 356 codes from split arrays are registered exactly once (no duplicates)', async () => {
    const { PRECONDITION_REASONS } = await import('./reasons-precondition.js');
    const { ARCHITECTURE_REASONS } = await import('./reasons-architecture.js');
    const { VALIDATION_REASONS } = await import('./reasons-validation.js');
    const { INFRA_REASONS } = await import('./reasons-infra.js');
    const { PROOFGRAPH_REASONS } = await import('./reasons-proofgraph.js');
    const { MUTATION_REASONS } = await import('./reasons-mutation.js');

    const allSplitCodes = [
      ...PRECONDITION_REASONS.map((r: { code: string }) => r.code),
      ...ARCHITECTURE_REASONS.map((r: { code: string }) => r.code),
      ...VALIDATION_REASONS.map((r: { code: string }) => r.code),
      ...INFRA_REASONS.map((r: { code: string }) => r.code),
      ...PROOFGRAPH_REASONS.map((r: { code: string }) => r.code),
      ...MUTATION_REASONS.map((r: { code: string }) => r.code),
    ];

    expect(allSplitCodes).toHaveLength(356);
    // No duplicates across the six arrays.
    expect(new Set(allSplitCodes).size).toBe(356);
    // All split codes are registered in the default registry
    for (const code of allSplitCodes) {
      expect(defaultReasonRegistry.get(code)).toBeDefined();
    }
  });

  it('PRECONDITION_REASONS has exactly 86 entries', async () => {
    const { PRECONDITION_REASONS } = await import('./reasons-precondition.js');
    expect(PRECONDITION_REASONS.length).toBe(86);
    for (const r of PRECONDITION_REASONS) {
      expect(r.category).toBe('precondition');
    }
  });

  it('MUTATION_REASONS has exactly 12 entries', async () => {
    const { MUTATION_REASONS } = await import('./reasons-mutation.js');
    expect(MUTATION_REASONS.length).toBe(12);
    for (const r of MUTATION_REASONS) {
      expect(r.category).toBe('precondition');
    }
  });

  it('ARCHITECTURE_REASONS has exactly 10 entries', async () => {
    const { ARCHITECTURE_REASONS } = await import('./reasons-architecture.js');
    expect(ARCHITECTURE_REASONS.length).toBe(10);
    for (const r of ARCHITECTURE_REASONS) {
      expect(['precondition', 'input']).toContain(r.category);
    }
  });

  it('VALIDATION_REASONS has exactly 135 entries', async () => {
    const { VALIDATION_REASONS } = await import('./reasons-validation.js');
    expect(VALIDATION_REASONS.length).toBe(135);
    const allowed = new Set(['input', 'state', 'config', 'admissibility']);
    for (const r of VALIDATION_REASONS) {
      expect(allowed.has(r.category)).toBe(true);
    }
  });

  it('INFRA_REASONS has exactly 78 entries', async () => {
    const { INFRA_REASONS } = await import('./reasons-infra.js');
    const { PROOFGRAPH_REASONS } = await import('./reasons-proofgraph.js');
    expect(INFRA_REASONS.length).toBe(78);
    const allowed = new Set(['adapter', 'identity']);
    for (const r of INFRA_REASONS) {
      expect(allowed.has(r.category)).toBe(true);
    }
  });
});
