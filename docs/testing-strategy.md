# Testing Strategy

FlowGuard uses a structured, multi-layer test strategy.
Suites may document applicable coverage categories in a `@test-policy` doc comment. When
used, a tag lists only the canonical categories exercised by that suite; headers are optional
and are not a repository-wide enforcement mechanism.

## Which command should I run?

`package.json` is the executable script authority. This section is a curated
navigation projection; when a script is added, renamed, or removed, update the
projection in the same change.

**Every TypeScript change**

```sh
npm run check:format
npm run check
npm run lint:strict
```

**Normal behavior**

```sh
# Default correctness suite; timing-sensitive PERF contracts are excluded.
npm test
npm run test:unit:no-perf
npm run test:integration:no-perf

# Explicit performance gates (single-worker jobs)
npm run test:unit:perf
npm run test:integration:perf

# Full projects including PERF contracts
npm run test:unit
npm run test:integration
```

**Architecture / ownership**

```sh
npm run test:architecture
npm run check:unused-dependencies
```

**Review contracts**

```sh
npm run test:review-host-contract
npm run test:review-modeb-contract
npm run test:independent-review-e2e
```

**SDK / host contracts**

```sh
npm run test:sdk-contract:all
npm run test:provider-conformance
npm run test:evals
```

**Distribution**

```sh
npm run build
npm run test:install-verify
npm run test:smoke
```

**High-risk authorities**

```sh
npm run mutation
```

**Documentation**

```sh
npm run check:doc-drift
npm run check:pr-documentation -- origin/develop HEAD
```

| Change                   | Minimum additional verification                 |
| ------------------------ | ----------------------------------------------- |
| Import / placement       | `npm run test:architecture`                     |
| State / persistence      | owning state + integration tests                |
| Review pipeline          | `npm run test:review-host-contract`             |
| Public SDK               | `npm run test:sdk-contract:all`                 |
| Distribution / installer | `npm run build` + `npm run test:install-verify` |
| High-risk authority      | `npm run mutation`                              |
| Docs                     | `npm run check:doc-drift`                       |

## Test Categories

Every test suite should cover the applicable correctness categories:

| Category   | Purpose                                           | Example                                       |
| ---------- | ------------------------------------------------- | --------------------------------------------- |
| **HAPPY**  | Correct input produces correct output             | Hydrate creates session with READY phase      |
| **BAD**    | Invalid/malicious input is rejected               | Missing ticket throws, corrupt state blocked  |
| **CORNER** | Boundary conditions, edge of valid domain         | Empty plan sections, max-length strings       |
| **EDGE**   | Environmental or timing-dependent                 | No git remote, concurrent sessions, disk full |
| **PERF**   | Explicit performance contract stays within budget | State I/O round-trip < 50 ms, evaluate < 1 ms |

`PERF` applies only when the unit has an explicit performance contract. Those tests SHOULD
use the `PERF_BUDGETS` authority with `benchmarkSync` or `benchmarkAsync` where applicable.
Ad-hoc single-invocation wall-clock smoke thresholds without an explicit performance
contract must not act as test gates. Performance budgets use CI-aware multipliers (2x
compute, 3x I/O-bound) to account for shared runner variability.

## Test Tiers (T1–T5)

Unit, integration, and smoke tests are organized into tiers of decreasing governance criticality:

| Tier   | Name                        | File                                              | What It Proves                                                               |
| ------ | --------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------- |
| **T1** | State Machine Invariants    | `machine/state-machine-invariants.test.ts`        | Terminal phase blocks, determinism, command-policy subset, policy variance   |
| **T2** | Actor Assurance Matrix      | `identity/actor-assurance-matrix.test.ts`         | Assurance tiers, identity-provider mode cases, fail-closed unknown actors    |
| **T3** | Policy Snapshot Regression  | `integration/policy-snapshot-regression.test.ts`  | Snapshot authority over presets, identity-provider mode, hydrate persistence |
| **T4** | Audit/Archive Tamper Matrix | `integration/audit-archive-tamper-matrix.test.ts` | Archive tamper cases, regulated strict checks, archive integrity             |
| **T5** | Session State Upgrade       | `integration/session-state-upgrade.test.ts`       | Current-epoch read boundary: non-current state contracts are rejected        |

Additionally, `integration/identity-policy-e2e.test.ts` proves the identity-policy
enforcement chain (actor resolution, assurance tiers, policy snapshot flow-through).

## CI Job Mapping

Each test and check job maps to its npm script(s) for clear diagnosis:

| CI Job                     | npm Script                                                                            | Scope                                                                                                                                                                          | Requires Build |
| -------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------- |
| **unit**                   | `npm run test:unit:no-perf` + `npm run test:unit:perf`                                | All `*.test.ts` outside `integration/`; marked PERF contracts run in a second single-worker phase                                                                              | No             |
| **unit (scripts)**         | `npm run test:scripts`                                                                | Repository-internal script tests (`scripts/**/*.test.ts`), run as a second step of the `unit` CI job                                                                           | No             |
| **doc-drift**              | `npm run check:pr-documentation -- <base-sha> <head-sha>` + `npm run check:doc-drift` | Committed Unreleased entry changes against the PR merge base and generated documentation; merge-blocking through `ci-gate`                                                     | Yes            |
| **scripts-windows**        | `npm run test:scripts`                                                                | Same script suite on `windows-latest`; merge-blocking through the `ci-gate` aggregator                                                                                         | No             |
| **critical-windows**       | `npx vitest run` (selected suites)                                                    | State, hook, ProofGraph, and real-Git approval/recovery suites on `windows-latest`; merge-blocking via `ci-gate`                                                               | No             |
| **unit (assertions)**      | `npm run test:assertion-conformance`                                                  | Golden assertion-parser conformance, run as a third step of the `unit` CI job                                                                                                  | No             |
| **deterministic-evals**    | `npm run test:evals`                                                                  | Deterministic eval harness and transport-template contracts; no live provider                                                                                                  | No             |
| **coverage-unit**          | `npm run test:coverage:shard -- unit`                                                 | Unit project under v8 coverage with two workers; uploads one completeness-bound shard                                                                                          | No             |
| **coverage-integration**   | `npm run test:coverage:shard -- integration`                                          | Integration project under v8 coverage with two workers; uploads one completeness-bound shard                                                                                   | No             |
| **coverage**               | `npm run test:coverage:merge -- --ci`                                                 | Merges both shards and enforces the aggregate 80% threshold; merge-blocking through `ci-gate`                                                                                  | No             |
| **integration-perf**       | `npm run test:integration:perf`                                                       | All integration PERF tests without v8 instrumentation                                                                                                                          | No             |
| **provider-conformance**   | `npm run test:provider-conformance`                                                   | Provider runtime conformance on golden fixtures (vitest, jest, pytest, go); CI installs Java, Python, and Go                                                                   | No             |
| **regulated-e2e**          | `npx vitest run --project integration` (three regulated suites)                       | Regulated completion gate, regulated recovery, and the audit/archive tamper matrix                                                                                             | No             |
| **smoke-package**          | `npm run pack:checksums`                                                              | Packs one checksum-bound release tarball from the built dist for every smoke group                                                                                             | Yes            |
| **smoke (group)**          | `npx vitest run --project smoke <group files>`                                        | Four measured groups share that tarball and run every existing smoke file; merge-blocking through `smoke` and `ci-gate`                                                        | Yes            |
| **smoke**                  | aggregator                                                                            | Confirms every native smoke group succeeded; merge-blocking through `ci-gate`                                                                                                  | No             |
| **runtime-compat**         | packed `smoke-package` artifact install on 22.19.0, 22, 24.0.0, 24                    | Node/npm engine contract and public import/CLI verification; merge-blocking through `ci-gate`                                                                                  | Yes            |
| **public-api-examples**    | `npm run check:public-api-examples -- --tarball <packed tgz>`                         | Compiles standalone/grouped documented TypeScript examples and runs designated examples against the packed artifact; checks the export inventory; merge-blocking via `ci-gate` | Yes            |
| **onboarding-smoke**       | `npm run onboarding:smoke -- --repo ... --ref develop --expected-sha ...`             | Full fresh-clone npm ci/check/test path with isolated cache; merge-blocking through `ci-gate`                                                                                  | No             |
| **cross-version-rollback** | `npm run cross-version:rollback -- --current-tarball <packed tgz>`                    | Pinned `v2.0.0-tp.3` download/hash check plus isolated positive and negative rollback proofs; merge-blocking through `ci-gate`                                                 | No             |
| **install-verify**         | `npm run test:install-verify`                                                         | Tarball pack/install/doctor verification                                                                                                                                       | Yes            |
| **mutation**               | `npm run mutation`                                                                    | StrykerJS mutation testing for security-critical paths on weekly/release/manual cadence                                                                                        | No             |
| **actions-pinning**        | `npm run check:actions-pinned`                                                        | Workflow and local-action `uses:` refs are immutable SHAs or Docker digests                                                                                                    | No             |

The `smoke` and `independent-review-e2e` jobs install the exact native CLI candidate
from `.sdk-baselines/opencode/cli-candidate.json` (`@opencode/cli`), and reject a
different `opencode --version`. This is a test target, not V2/Desktop certification;
the historical host/docs baselines remain historical. Explicit `OPENCODE_CLI`
overrides must also match exactly. Hosts use private global directories and native
global `update: "disable"` configuration, not V1 update environment flags.
The ACP lifecycle probes also use the native pin and private global directories.
They keep stdin open (EOF shuts down a stdio server), reject premature exits and
await actual closure after termination. These are process-lifecycle checks, not
an ACP conversation or governance proof; timeout and a PID alone never pass.
Documented public TypeScript fences (Markdown and public entry-point JSDoc) must
declare their contract in the fence info string: `flowguard-example` for a
standalone compiled example, `flowguard-example=<group-id>` to combine a
multi-part example with same-group blocks in that source file, or
`flowguard-illustrative` for deliberately non-compiled pseudocode. Add
`flowguard-run` to a standalone example to compile and execute it against the
installed packed artifact. Unclassified, conflicting, or unsupported markers
are errors rather than silently skipped.
The `smoke` gate packs one checksum-bound release tarball from the built dist
and distributes it to four measured smoke groups. The groups run on separate
runners, verify the artifact digest, and keep every existing smoke file, genuine
installation, isolated workspace and native host scenario; the `smoke`
aggregator passes only when every group succeeds and is a required `ci-gate`
dependency. The split trades additional runner minutes for a shorter critical
path while keeping native host failures merge-blocking.
The required `runtime-compat` matrix verifies the packed `smoke-package`
artifact on Node 22.19.0, 22, 24.0.0 and 24, the required `onboarding-smoke`
matrix measures the documented fresh-clone path with an empty npm cache on Linux
x64 and macOS arm64, `cross-version-rollback` verifies the pinned immutable
`v2.0.0-tp.3` artifact against an independent SHA-256 and proves positive and
negative rollback behavior in isolation, and `public-api-examples` installs the
packed artifact to compile every documented public TypeScript example and verify
all `package.json` `exports` entry points are inventoried; all are transitively
merge-blocking through `ci-gate`. The `install-verify` job runs cross-platform
(Linux, macOS, Windows).
The dedicated `opencode-parity.yml` acceptance workflow runs the two existing
INACTIVE suites on Linux, macOS and Windows. It is manually dispatchable, nightly, or triggered by the
`run-parity-acceptance` PR label, not a required gate; PR CI keeps the faster unit/
integration/architecture checks. Its build job packs one product tarball plus
checksum once; every runner downloads those identical bytes through
`FLOWGUARD_TARBALL`, installs the exact native candidate and publishes its JSON
test results. This separates native session/provider-wire parity from
package-install/doctor checks.
The original parity suite performs one real packed installation per run and
copies that installed tree into its cases to avoid repeated Windows `npm install`
latency; the installed comparison suite still executes the real installer for
every repo/global and Git/non-Git arm. Workflow relocation preserves test count,
assertions and the shared artifact; the P0-00 report records the preceding
setup/cleanup-budget changes separately.
For the bounded Windows bootstrap diagnosis, the diagnostic runs temporarily
downloaded the original package from run `41790845872` rather than the new build's
package. Current-build sourcing is restored: each run now uses the `build` job's
tarball/checksum for that commit. The diagnostic first ran the seven-case suite
alone and then both suites jointly;
one solo npm install completed while both concurrent installs timed out. The job
therefore now runs both suites serially (`--no-file-parallelism`) and reuses one
digest-bound bootstrap via `FLOWGUARD_BOOTSTRAP_PREFIX`. The second suite verifies
the same tarball digest and build identity and skips only the duplicate npm
install; the real installer, plugin-byte comparison and all assertions still run.
A stale or different-digest prefix triggers a clean reinstall. The artifact, 65
cases, assertions, shared npm cache and 300-second bootstrap budgets stay
unchanged. Bootstrap phases, stdin/stdout/stderr and verbose npm debug logs,
including per-installer logs, are retained outside disposable installation roots
and uploaded with `always()`. The pinned-original runs are diagnostic evidence,
not new-head certification; the restored current-build runs certify the tested
head. An expired/missing historical artifact must fail, not silently fall back.
See the
[bounded diagnostic protocol](./host-probes/opencode-v2/p0-00-inactive-parity.md#bounded-bootstrap-diagnostic-checkpoint).
Windows parity is split into four **25-minute jobs** (`mixed`, `repo`, `global`,
`original`) because six real npm installs dominate the runtime. Current-build run
`41829567943` passes all 65 executed cases across the split jobs, 0 failed.
Because this is acceptance evidence rather than per-PR feedback, the full matrix
now lives in the separate manual/nightly/label-triggered workflow and is not a required PR gate.
Windows test preparation uses `runner.temp` for `TEMP`/`TMP` after the same-VM
comparison in run `41849104623` localized a large unpack-time difference between
system-temp and runner-temp fixtures. The completed extra control step is removed.
This fixture-location correction preserves all 65 cases, real installer calls,
assertions and current test/hook/coverage budgets; it is not a product fix or an
antivirus/disk root-cause claim. See the
[volume-control evidence](./host-probes/opencode-v2/p0-00-inactive-parity.md#executed-volume-control-on-e2b25677).

All current Windows test jobs inherit this setting before dependency installation
and test execution. The existing `.github/actions/prepare-node` action exports
it through `GITHUB_ENV` only when `runner.os == 'Windows'`. Release smoke retains
its existing Node setup and exports the same setting in a Windows-only step.
The seven workflow job definitions covered are:

- `ci.yml`: `scripts-windows`, `critical-windows`, `architecture-windows`,
  `install-verify` and `install` (the last two have Windows matrix legs).
- `opencode-parity.yml`: all four `inactive-parity-windows` shards.
- `release.yml`: the Windows `release-smoke` matrix leg, which runs the same
  install-verify smoke file as CI.

`install-verify.smoke.test.ts` and the scripts/state/hook/architecture fixtures
use `os.tmpdir()` or directories derived from it, so changing the CI environment
does not require rewriting their test helpers. The regular `install` job already
installs into the checkout; its subprocess temporary files now inherit runner
temp as well. Explicit isolated directories and negative path fixtures remain
unchanged. CI-source tests enumerate every Windows-capable job, require setup
before its commands, and execute the environment export with literal Windows
paths containing spaces/backslashes. Linux/macOS and local test environments are
not changed. Only parity has measured before/after runtime evidence: this
configuration change does not attribute earlier failures or prove speedups in
the other jobs. Hosted verification of those jobs remains required; no release
tag or publishing workflow is triggered just to test this change.

Coverage CI runs the canonical unit and integration projects on separate
two-worker runners and merges their native Vitest coverage blobs. Each shard is
bound to the same commit and workflow run; the recorded run attempt keeps a
merge-job-only rerun compatible with shards from the same run. The merge rejects
missing, duplicated, foreign or coverage-less blobs, and requires the disjoint
shard file sets to equal the `vitest list` inventory. Only the merge job runs the
canonical configuration and therefore the four global 80% gates; the per-shard
threshold checks are disabled because one project is not the gate. The complete
projects, coverage scope, 15-second test budget, and the actual production
TypeScript program-graph guard remain unchanged. `npm run test:coverage` keeps
the monolithic local gate, and `npm run test:coverage:ci` remains the monolithic
same-SHA baseline used to prove equivalence; neither is a second CI authority.
Local coverage retains Vitest's default concurrency.

The integration PERF invocation uses one file worker while retaining the entire
`PERF` selection and unchanged budgets. The tool-description access benchmark
measures 1,000 loops over every exported tool (not module import), using warm p99
with the existing `<10 ms` budget. The native completion benchmark retains all
1,000 callbacks and fresh authority verification per batch, now gating warm p99
over three measured batches instead of their minimum, at the same `<150 ms`.
These measurement corrections do not prove the cause of a prior hosted miss or
permit skipping its runtime/governance work.

The `critical-windows` unit invocation uses one worker, retaining its full test
set and unchanged p99 performance budgets. This bounds worker competition;
it does not establish the cause of a Windows latency spike or waive a failed
performance assertion. Its real-Git integration invocation is unchanged.

The `unit` CI job likewise partitions test names carrying the `PERF` marker
into a second single-worker phase. The parallel phase excludes exactly that selection,
so every test still runs once in CI with the same source, thresholds and
timeouts. This isolates wall-clock p99 assertions from concurrent unit files;
it does not establish a prior miss's cause or permit a budget increase. Local
`npm test` now runs the unit and integration correctness phases sequentially with
the same PERF exclusion; the explicit `test:unit`/`test:integration` scripts and the
dedicated PERF jobs retain full coverage.

The independent-review verifier retains both mandatory positive release/capture
titles and runs them against the real native host and product, alongside the
domain validation tests. Its packed installation test checks native command/tool
inventories, reload and uninstall without rewriting customer config. An isolated,
read-only observer inspects the actual tool registry; it never wraps the product
or registers FlowGuard tools. Missing, skipped, duplicate or failing required
results fail the verifier. Catalogue/lifecycle success alone is not review proof.
The verifier resolves the local Vitest package's declared CLI and starts it with
`process.execPath` without a shell. The test-name regex is one unchanged argument,
including on Windows; `npx.cmd` and command-shell quoting are not part of this path.

The documentation gate rejects historical-only, deletion-only and formatting-only
changelog changes; semantic accuracy still requires review. `scripts/ci-gate.test.ts`
executes the workflow's gate script and proves every dependency, including
`doc-drift`, rejects failure, cancellation, skipped and missing results. A green
documentation job alone does not certify host security or current runtime support.

The reviewer-capability smoke uses the native candidate host with isolated global
directories and the canonical reviewer template. It checks
real denials for direct and MCP-prefixed tools and actual execution of the allowed
observation-tool fixture. The structured-wire probe distinguishes inbox admission
from completion and never synthesizes a response `parentID`. Native budget tests
capture explicit provider-body budgets and compare ordinary parent defaults with
and without the real product; they do not certify a removed V1 65K rewrite or
reviewer headroom. Startup failures remain failures under a bounded startup deadline.

`src/cli/opencode-reviewer-transport.smoke.test.ts` separately exercises a real
foreground native reviewer, same-child explicit prompt and terminal history window,
with foreign-input, unoffered-read, interruption and manual-compaction controls.
Its provider uses explicit response gates rather than sleep-based completion
inference. It loads observation/fencing instrumentation, not FlowGuard product
authority, and writes no review evidence. It must never replace the four required
`opencode-reviewer-capture-live.smoke.test.ts` product positives or their verifier.
Those product fixtures explicitly enroll their strict component-only scope and
derive call identity from the owning native assistant/tool transcript, not a raw
provider ID or implicit activation from workflow files.

`src/cli/opencode-reviewer-dispatch-live.smoke.test.ts` connects the actual product
ledger/journal to native reviewer execution. Before its first provider response,
the exact parent native call, obligation/attempt and observed child must already
be durably bound. Foreign continuation, background dispatch and caller model
overrides are denied without accepting evidence. Component dispatch tests cover
write-order/failure, replay/concurrency and reload quarantine. The capture owner
uses one exclusive, request-correlated terminal window; component proof covers
baseline/request/model/tool contamination and V5/V6 schema separation. Three of
the four required product capture contracts pass; safe recovery remains step 4.
This is not installed activation acceptance.

R1/R3 adds `opencode-reviewer-initial-live.smoke.test.ts`: a real permitted-read
multi-step review must still bind evidence, while synthetic input during the
initial execution must not reach serialization or evidence binding. Component
sequence tests independently corrupt request snapshots, assistant steps and
local tool before/after receipts. The R2 component regression injects a
post-commit projection failure; actual restart/continuation remains step 4 and
must not be inferred from the component result.

Tarball-install failures retain the subprocess error,
signal and killed status so an install timeout is distinguishable from npm rejection.

`src/cli/opencode-inactive-parity.smoke.test.ts` retains the original shell/edit
effect and provider-wire catalogue assertions, now loading actual checksum-verified
packed installations instead of workspace-built wrappers. Its Git and non-Git
controls must succeed without FlowGuard. The source change that repaired the old
counterexamples is `3a274edf`, not the later test-only P0-00 checkpoint.
`opencode-inactive-installed.smoke.test.ts` also compares repo/global installs,
permissions, context, model variants and native effects. Its additional mixed
tests use real `/start`, concurrent A/B requests, catalogue publication, location
reload and host restart, without fixture activation or disabled model fetching.
They check ACTIVE A retains productive tools/mandates while INACTIVE B retains
its native definitions/system context and can execute normally. Neither suite is
Desktop/operator-UI proof; exact artifacts, controls and remaining gaps are in
the [P0-00 evidence report](./host-probes/opencode-v2/p0-00-inactive-parity.md).
`src/integration/plugin-inactive-event-scope.test.ts` injects an event-stream
fault at the component boundary and requires unrelated unstarted usage to stay
native. These are required conformance assertions, not expected-failure tests:
any renewed failure blocks acceptance. The old dated failure reports are retained
as historical evidence rather than reclassified as passes.

`src/cli/opencode-authority-primitives.smoke.test.ts` is a separate native
mechanism probe, not installed-product acceptance. It checks private storage
across reload and owned-server SIGTERM/SIGKILL restarts and shows that storage is
shared across locations for one plugin ID. Its real TUI arm uses Python 3 and a
POSIX PTY: actual terminal bytes, local programmatic command dispatch and SDK
command/prompt attempts are compared without mocked UI callbacks. The pinned
host synthesizes a `command` event on programmatic dispatch; event presence alone
is not human-source proof. A synced-only session log with no retained payloads
is not complete authority history. The fixtures create no activation or accepted
operator decisions and replace none of the required failing product positives.
The TUI mechanism has local macOS CLI evidence only, not Desktop, Windows or a
verified UI-to-server authorization transaction.

The technical sources are the workflow files: `.github/workflows/ci.yml` for the
main PR-CI jobs, `.github/workflows/agent-instruction-evals-pr.yml` for deterministic
PR evals, and `.github/workflows/mutation.yml` for mutation testing.

Additional CI jobs from `.github/workflows/ci.yml` (not test-focused):
`typecheck`, `lint`, `format`, `build`, `actionlint`, `actions-pinning`,
`secrets-scan`, `security-policy`, `install`. Security jobs (`audit`,
`codeql-sast`) run in `.github/workflows/security.yml` and are listed in
`.github/BRANCH-PROTECTION.md`. The executable security gates and their limits
are documented in [Security Assurance](./security-assurance.md).

The `typecheck` job runs `npm run check`, which chains `check:prod`,
`check:tests`, `check:agent-instructions`, `check:doc-paths`, and
`check:mutation-registry`. `check:prod` compiles production sources through
`tsconfig.json`. `check:tests` typechecks the complete source graph in the
test/configuration compilation context through `tsconfig.test.json`, including
the approved root-level Vitest configuration files. The test configuration
inherits the production compiler rules and does not introduce ambient Vitest
globals; existing explicit Vitest imports remain the test API authority. The
remaining checks validate installed agent instructions, documentation path
references, and mutation-registry projection drift.

The `actions-pinning` job enforces the CI supply-chain contract for workflow and
local composite-action dependencies: external GitHub Actions must use full
40-character lowercase commit SHAs, local actions under `./` are allowed, local
and Docker actions are allowed only when pinned by `sha256` digest.

The `mutation` job runs StrykerJS mutation testing against 138 security-critical
files spanning adapters (persistence-lock, persistence, IP validation),
archive creation,
publication, inventory validation, and digesting,
audit (integrity + completeness + NTP + event builders + RFC3161 parse/signer verification),
config (policy snapshot/resolver/central + reasons + profile), hooks (HTTP hook server + command pre-tool-use + shared obligation-tracker +
phase-gate), identity (token-verifier + key-resolver), integration
(installed-commands, tool-classification, discovery-risk-paths, pre-implementation challenge, architecture submit, review-validation-mode,
plugin-audit, services/decision-audit-intent, plugin-audit-reconcile, plugin-beforehooks, plugin-afterhooks, plugin-helpers, audit-outbox, plugin-audit-lifecycle-reason, review enforcement,
dispatch signal), logging (error-serialize),
templates (codex-plugin, claude-code-plugin, mandates),
shared canonical JSON and hashing, machine (commands, evaluate, guards, workflow-directive, validation-evidence), and
rails (architecture, hydrate, review, URL review transport, review-decision, review-decision-gates, review-evidence-resolution,
ticket). It uploads a
mutation report artifact (`reports/mutation/`) and enforces the `break: 80`
threshold in `stryker.conf.json` when the scheduled/release/manual mutation
workflow runs. It is intentionally not a pull-request required check; see
`.github/BRANCH-PROTECTION.md`.

## Test Organization by Layer

| Directory            | What It Tests                                                 |
| -------------------- | ------------------------------------------------------------- |
| `src/machine/`       | State transitions, guards, evaluate, workflow directives      |
| `src/rails/`         | Rail executors (hydrate, plan, review, implement, etc.)       |
| `src/state/`         | Schema validation, evidence structures                        |
| `src/config/`        | Policy resolution, profiles, policy snapshots                 |
| `src/adapters/`      | Persistence, workspace, git, actor resolution                 |
| `src/audit/`         | Hash-chain, integrity, completeness, query, summary           |
| `src/discovery/`     | Collectors (stack, topology, surfaces, signals), orchestrator |
| `src/identity/`      | Actor context resolution and assurance enforcement            |
| `src/logging/`       | File sink, structured logging                                 |
| `src/cli/`           | CLI install, doctor, templates, smoke                         |
| `src/integration/`   | Tool handlers, governance chains, plugin, archive, migration  |
| `src/architecture/`  | Dependency boundary rules, import analysis                    |
| `src/documentation/` | Documentation contract checks                                 |

## Test Placement Rules

Test placement is enforced, not advisory. The semantic authority is
`isTestSourcePath()` in `src/architecture/support/module-classification.ts`;
the ESLint metric scope, the coverage scope, and `tsconfig.json` are declarative
projections whose parity is checked by executable guards.

- **Production-module suites co-locate** — a `*.test.ts` suite lives next to the
  unit it tests (for example `src/adapters/persistence-lock.ts` +
  `src/adapters/persistence-lock.test.ts`).
- **`__tests__/` only in test-support trees** — only top-level trees classified
  `test-support` (currently `src/architecture/`, `src/documentation/`,
  `src/security/`, `src/fixtures/`) may use a `__tests__/` directory, and when
  present it contains suites only. Suites in those trees may also co-locate
  elsewhere in the tree; shared support modules live outside `__tests__/`,
  typically under `support/` (for example `src/architecture/support/`).
- **Shared test infrastructure uses recognized names** — `*-test-helpers.ts`,
  `*-test-fixtures.ts`, `test-helpers.ts`, `evidence-test-constants.ts`, or a
  `__fixtures__/` directory; those are the only classes recognized besides
  `.test.ts` and `.spec.ts`.
- **Test-kind suffixes select the Vitest project** — `*.smoke.test.ts` is
  collected by the `smoke` project only, `*.fuzz.test.ts` by the `fuzz` project
  only. No hand-maintained per-file project lists.
- **Never in the production graph** — test code, helpers, and fixtures must not
  enter the `tsconfig.json` production program, `dist/`, or the npm tarball;
  `production-build-boundary.test.ts` fails on any transitive inclusion.

Enforced by `test-placement.test.ts`, `coverage-scope-parity.test.ts`,
`type-aware-lint-scope.test.ts`, and `production-build-boundary.test.ts`.

## Running Tests Locally

```bash
# Default unit and integration suite
npm test

# Deterministic agent-instruction eval suite
npm run test:evals

# TypeScript: production and complete test/configuration contexts
npm run check

# TypeScript: individual contexts
npm run check:prod
npm run check:tests

# By layer
npm run test:unit          # Pure logic, no build needed
npm run test:integration   # Governance chains

# Smoke (requires build)
npm run build && npm run test:smoke

# Install verification (requires build)
npm run build && npm run test:install-verify

# Single file
npx vitest run src/rails/review.test.ts

# Watch mode
npm run test:watch
```

## Performance Budget Reference

Authoritative values are in `src/test-policy.ts` (constant `PERF_BUDGETS`). CI
runs apply a per-environment multiplier (`CI_MULTIPLIER` for compute,
`PERF_BUDGET_FACTOR` for I/O-bound paths) to reduce flakiness on shared
runners. Representative budgets at local-development baseline:

| Operation                              | Budget (base value; scaling in `src/test-policy.ts`) |
| -------------------------------------- | ---------------------------------------------------- |
| `evaluate()` call (`evaluateSingleMs`) | 1.5 ms × `CI_MULTIPLIER`                             |
| Guard predicate (`guardPredicateMs`)   | 3 ms × `CI_MULTIPLIER` × `PERF_BUDGET_FACTOR`        |
| State serialize/deserialize            | ~5 ms (see `stateSerializeMs`)                       |
| State I/O round-trip                   | ~50 ms (see `stateIoRoundTripMs`)                    |
| Governed full-prepare write            | ~200 ms (see `stateGovernedWriteMs`)                 |
| Audit chain verify (1000 events)       | ~100 ms (see `auditChainVerify1000Ms`)               |

`initWorkspace()` and `runDiscovery()` do not have declared budgets in
`PERF_BUDGETS` at this revision; treat their cost as advisory rather than
gated.

Architecture correctness is blocking and deterministic: the required
`architecture` check contains no wall-clock pass/fail assertions. Architecture
runtime is observed through the non-blocking `ci-runtime-report` job, not
through timing thresholds inside the suite. `architecture` is a stable
aggregator over `architecture-linux` and `architecture-windows`; the platform
workers are implementation details and are not individual branch-protection
contexts.

## Mutation Testing

FlowGuard uses [StrykerJS](https://stryker-mutator.io/) (v10) for mutation testing
on security-critical code paths. Mutation testing validates that tests actually
detect semantic errors, not just that code is executed (coverage alone cannot prove this).

### Threshold And Admission Rule

The canonical Stryker gate applies an aggregate `break: 80` threshold across all
mutated modules (`stryker.conf.json`). There are no per-area lower thresholds.

Admission policy (applied per profile): Targeted runs are diagnostic only.
Admission evidence is the profile full run. In that run the aggregate score
must meet the break threshold. Newly admitted targets — named explicitly via
`--require-selectors` — must additionally meet the per-target break threshold;
range selectors are scored only over mutants whose `location` lies inside the
declared range. Every selector listed as admitted in
`scripts/mutation-profile-registry.json` is enforced per-target on each profile
full run via `--require-admitted`; the admitted selector list is generated from
the immutable admission records by `scripts/generate-mutation-registry.mjs`
(`node scripts/generate-mutation-registry.mjs --write`, drift gate
`check:mutation-registry` in the `check` chain) and independently guarded against the active inventory and
the records by A11 in `mutation-scope.test.ts`. Targets without an admission
record below the
per-target threshold are reported as a note and remain tracked for test
hardening. `scripts/verify-mutation-admission.mjs`
validates the report against the mutation-testing-elements structure, requires
the report's file set to match the profile's selectors exactly, and fails
closed on missing targets, invalid mutant shapes, unknown statuses, or
aggregate/required-selector scores below the threshold. `--write-manifest` persists
the profile, config digest, report digest, commit SHA and run timestamp;
`--manifest` re-verifies those bindings against the profile config, the report
bytes and HEAD, and `--emit-admission` refuses to emit without a verified
manifest. Admission records are historical and immutable; later runs never
rewrite them.

### Sharded Execution

CI may partition a profile full run into disjoint target shards. The profile
config remains the authority: every shard runs the canonical config with exactly
two overrides — its `mutate` subset and `thresholds.break: 0`. The per-shard
break is disabled because a valid subset can score below the profile aggregate;
it is not an admission decision. `scripts/mutation-shard-plan.mjs` keeps every
range selector for a file in one shard and balances shards by source bytes.
`scripts/merge-mutation-reports.mjs` fails closed on a missing shard, a target
that appears twice or not at all, a shard report whose test runner, coverage,
mutator, reporter or other semantic settings differ from the canonical config,
or a shard threshold other than the disabled break. It restores the canonical
full mutate list and thresholds in the merged report. The unchanged
`verify-mutation-admission.mjs` then applies the aggregate and per-target
admission rules to that merged report. A shard report is measurement only and
is never admission evidence on its own.

The machine-readable scope authority is
`src/architecture/support/mutation-authority-inventory-data.ts`. It classifies
every authority under the declared roots as `required`, `admission-backlog`, or
`not-mutation-suitable`; the latter is always bound to the profile whose
regime produced the evidence and never excludes a target from other profiles.
The architecture guard enforces `required ⊆ mutate`, reverse closure per
profile, and coverage of every production file under an authority root.

Profile metadata is centralized in `scripts/mutation-profile-registry.json`
(config file, vitest config, report path, manifest path). Each profile writes
its own JSON/HTML report and manifest under `reports/mutation/<profile>/`;
`base` keeps the canonical `reports/mutation/mutation.json` that the product
mutation-evidence tool and ProofGraph ingestion read. A registry closure guard
proves registry, inventory, and on-disk profiles cannot drift apart.

`StringLiteral`, `ArrayDeclaration`, and `Regex` mutators are excluded globally
because they produce low-signal literal churn in governance template and schema
code. Focused boundary profiles may enable a globally excluded mutator where it
protects a security-relevant literal: `stryker.identity-jwks.conf.json` enables
`StringLiteral` for the remote-JWKS redirect policy.

### Scope

138 files are mutated in the base profile, covering the fail-closed governance
core (see `stryker.conf.json` for the canonical list; the authority inventory
above is the classification authority):

| Area                                                                                                                                                                            | Files   | Representative score                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | --------------------------------------------------- |
| Adapters (`binding`, `persistence-lock`, `persistence`, `persistence-core`, `persistence-config`, `persistence-audit`, `ip-validation`, implementation base freeze/entry)       | 9       | see `reports/mutation/`                             |
| Archive (`content-digest`, archive creation, publication, tar/manifest inspection, chain, artifact-binding, audit-chain, checksum, integrity and helper verification)           | 12      | see `reports/mutation/`                             |
| Audit (`integrity`, `completeness`, `ntp-check`, `event-builders`, timestamp and RFC3161 parse/signer verification)                                                             | 9       | see `reports/mutation/`                             |
| Audit ProofGraph (`evaluate`, `gate`, evidence binders, `enforcement-projection`, mutation report/binder)                                                                       | 8       | see `reports/mutation/`                             |
| Integration ProofGraph (`claim-contract`, `claim-contract-rules`, `materialize-contract`)                                                                                       | 3       | see `reports/mutation/`                             |
| Config (`policy-snapshot`, `policy-resolver`, `policy-central`, `reasons`, `profile`)                                                                                           | 5       | see `reports/mutation/`                             |
| MCP (`execution-limiter`, `session-resolver`, `tool-adapter`, `server`)                                                                                                         | 4       | see `reports/mutation/`                             |
| Hooks (`http-server`, `pre-tool-use`, `post-tool-use`, `shared/obligation-tracker`, `shared/phase-gate`, `shared/session-resolver`)                                             | 6       | see `reports/mutation/`                             |
| Identity (`token-verifier`, `key-resolver`)                                                                                                                                     | 2       | see `reports/mutation/`                             |
| Integration (plugin hooks, mutation evidence tools/episodes, `plugin-workspace`, `plugin`, `runtime-lease`, integration tools, discovery risk paths, decision-audit intent)     | 25      | see `reports/mutation/`                             |
| Integration Review (`enforcement`, `findings-consistency`, `challenge-consistency`, `challenge-binding`, dispatch signal, review validation x2, findings hash, reviewed digest) | 9       | see `reports/mutation/`                             |
| State (`evidence-mutation-episode`)                                                                                                                                             | 1       | see `reports/mutation/`                             |
| Verification/Discovery (`execution-subject`, `verification-planner`)                                                                                                            | 2       | see `reports/mutation/`                             |
| Templates (`codex-plugin`, `claude-code-plugin`)                                                                                                                                | 2       | see `reports/mutation/`                             |
| Shared (`canonical-json`, `hashing`)                                                                                                                                            | 2       | see `reports/mutation/`                             |
| Logging (`error-serialize`)                                                                                                                                                     | 1       | see `reports/mutation/`                             |
| Machine (`commands`, `evaluate`, `guards`, `workflow-directive`, `validation-evidence`, `impl-validation-evidence`)                                                             | 6       | see `reports/mutation/`                             |
| Rails (`architecture`, `hydrate`, `review`, `review-url`, `review-decision`, `review-decision-gates`, `ticket`, plan and review evidence)                                       | 9       | see `reports/mutation/`                             |
| v11 admission candidates (approval, claims, policy, paths, report isolation)                                                                                                    | 12      | full-profile admission pending                      |
| Plan evidence and review closure (evidence design, closure ledger, fenced block, preflight, finding identity)                                                                   | 5       | targeted 81.05–100%; full-profile admission pending |
| **Total**                                                                                                                                                                       | **138** | uploaded as `reports/mutation/`                     |

Per-file mutation scores are produced fresh in CI; consult the latest
`reports/mutation/` artifact for current numbers.
`stryker.conf.json` excludes `StringLiteral`, `ArrayDeclaration`, and `Regex`
mutators to avoid low-signal literal churn and declarative table rewrites while
keeping the security-critical target list and `break: 80` gate intact. The
2026-08-16 full-suite run scores 82.88% overall against `break: 80`.

### CI Enforcement

The scheduled/release/manual `mutation` workflow is blocking for that workflow
run. It is not a pull-request required check. Focused profiles additionally run
as path-filtered pull-request gates: `identity-jwks`, `schemas`, `mandates`,
`event-core`, `topology`, and `human-projection`. Every focused workflow and
the `base` workflow enforce the admitted per-target gate via
`--require-admitted`; `src/presentation/markdown.ts:264-292` is a legacy
selector without an admission record, so it stays a diagnostic note until its
hardening run admits it. A mutation score below the
configured `break: 80` threshold (`stryker.conf.json`) fails the mutation job.
Survivor analysis remains part of normal security-critical test maintenance.

### Interpreting Results

- **Killed**: Mutant was detected by a test assertion.
- **Survived**: Mutant was not detected — test gap to address.
- **CompileError**: Mutant was rejected by the TypeScript checker. The count varies per mutation run; see the HTML report under `reports/mutation/` for the current run's numbers. CompileError results are expected in TypeScript-heavy governance code because literal unions, strict object shapes, and typed return contracts reject many invalid mutations before tests run.
- **Timeout**: Mutant caused infinite loop or excessive runtime — also detected.

### Admission Backlog

Every authority that is not yet in a mutate profile is listed here explicitly
(the machine-readable authority is
`src/architecture/support/mutation-authority-inventory-data.ts`). A target leaves
this backlog only through a profile full run that proves the per-target and
aggregate thresholds; a score below the threshold never converts a target into
`not-mutation-suitable` by itself.

Candidate authorities awaiting admission (basis profile unless noted):

- `src/audit/canonical-digest.ts` — 75.00 % (equivalence-limited, thin evidence).
- `src/audit/constant-time.ts` — 66.67 % with all six survivors semantically equivalent.
- `src/adapters/git.ts` — 57.06 % after one focused behavior-test pass (base profile).
- `src/adapters/frozen-repository.ts` — 70.37 % after one focused acquisition-boundary pass (base profile), including a production fix that keeps OVERSIZED_BLOB out of ACQUISITION_FAILED.
- `src/state/schema.ts` — 77.78 % under the schemas profile (peer-review lifecycle residual).
- `src/state/proofgraph-approval.ts` — targeted diagnostic 41.00 % total / 58.57 % covered (base config: 41 killed / 29 survived / 30 no-coverage); the residual is dominated by uncovered certificate-verification branches and schema-method mutants, so the authority stays backlog until its covering suites close that gap.
- `src/redaction/export-redaction.ts` — 63.86 % (equivalence-limited).
- `src/mcp-server/schema-converter.ts` — 100.00 % on one valid mutant; mutant density is insufficient for authority admission (thin evidence).

Evidence-layer candidates with a recorded diagnostic result (a targeted run is
diagnostic only; these targets must close their test gaps first):

- `src/state/evidence-validation.ts` (18.68%)
- `src/integration/review/shared-helpers.ts` (68.66%)
- `src/integration/tools/validation/run-check-result.ts` (0.00%)

Deep authority expansion bundle:

- `src/config/policy-ci.ts` — 100 % on five valid mutants; density too low (thin evidence).
- `src/config/policy-types.ts` — 20 % on five valid mutants; evidence too weak.
- `src/archive/types.ts` — archive manifest and policy-mode constants; admission requires a dedicated profile full run with per-target evidence.

Mandates profile: `src/rendering/mandates-renderer.ts` — focused contract pass reached 72.40 % (below the per-target gate); dedicated mandates hardening pass required before admission.

Schemas profile (`stryker.schemas.conf.json`): `src/config/flowguard-config.ts` — admitted 2026-09-17 at 91.11 % on its profile full run; `src/state/schema.ts` reached 77.78 % and remains in the schemas-profile backlog.

Human-projection profile (`stryker.human-projection.conf.json`): full run
2026-09-19 at 85.26 % after the #921 split re-anchored the markdown
finding-render range to `src/presentation/markdown.ts:264-292`. The three static
copy modules above carry no valid mutants and are explicitly not
mutation-suitable for this profile.

Event-core profile (`stryker.event-core.conf.json`): focused authority profile
for `src/audit/event-core.ts` (module-init event-kind authority, chain-hash and
timestamp-finalization contracts). It uses `coverageAnalysis: "all"`,
`ignoreStatic: false` and keeps `StringLiteral` enabled so the format, event-name
and genesis constants are mutated; the base regime excludes literal mutations
and the remaining operator mutations are rejected by the TypeScript checker.
The profile is required and must pass its own full run plus
`verify-mutation-admission.mjs --profile event-core`.

Topology profile (`stryker.topology.conf.json`): focused authority profile for
`src/machine/topology.ts`, the formal state transition table. It uses
`coverageAnalysis: "all"`, `ignoreStatic: false`, keeps `StringLiteral` and
`ArrayDeclaration` enabled, and disables the TypeScript checker because the
typed table literals are the mutation surface. `ArrayDeclaration` was enabled
on 2026-09-25 after a diagnostic run (230 of 231 mutants killed, 99.57 %); the
single surviving conditional-expression mutant at `topology.ts:341` is an
equivalent variant — with `requiredIndex >= 0`, the return comparison
`currentIndex >= requiredIndex` already excludes a negative `currentIndex`, so
the `currentIndex < 0` clause is redundant and the mutator configuration stays
enabled. Admitted 2026-09-21 at 99.32 % on the freeze run (df9f8b4d); the base
classification `not-mutation-suitable` stays scoped to base.

Deferred surfaces (whole roots behind the admission gate):
`src/config/**`, `src/state/**`, `src/shared/**`, `src/machine/**`,
`src/audit/**`, `src/adapters/**`, `src/identity/**`, `src/verification/**`,
`src/discovery/**`, `src/rendering/**`, `src/redaction/**`, `src/archive/**`,
`src/logging/**`, `src/hooks/**`, `src/mcp-server/**`, `src/templates/**`,
`src/presentation/**`, `src/integration/**`, `src/rails/**`, `src/cli/**`,
`src/providers/**`.

Declared during the 2026-09-26 authority-root expansion: `src/diagnostics/**`
and `src/telemetry/**` now carry roots because both have concrete
trust-boundary consumers — `src/integration/blocked-result.ts` builds every
blocked tool result from the diagnostics builders, and the archive integrity
paths (`src/adapters/workspace/archive.ts`, `archive-verify-chain.ts`) plus the
plugin composition consume the telemetry span/sink surface. Every production
file is classified individually below; no blanket glob is used.

Diagnostics and telemetry roots (per-file deferral, no measured admission yet):

- `src/diagnostics/builders.ts` — runtime diagnostics construction; admission requires a profile full run with per-target evidence.
- `src/diagnostics/format-card.ts` — blocked-diagnostics card rendering; admission requires a profile full run with per-target evidence.
- `src/telemetry/index.ts` — tracer bootstrap, span wrapping, and resource attributes; admission requires a profile full run with per-target evidence.
- `src/telemetry/human-projection/emitter.ts` — telemetry emission over the sink port; admission requires a profile full run with per-target evidence.
- `src/telemetry/human-projection/sink.ts` — process-global sink selection; admission requires a profile full run with per-target evidence.

Type-only/barrel modules (`src/diagnostics/index.ts`,
`src/diagnostics/types.ts`, `src/telemetry/human-projection/events.ts`) are
classified `not-mutation-suitable` for the base profile.

Explicitly not mutation-suitable **for the named profile** (the exclusion is
scoped; a target may still be a valid mutation target in another profile):

- `src/config/reasons-types.ts` — type-only module (base).
- `src/machine/command-help.ts` — static help text projection (base).
- `src/cli/run-types.ts` — type-only module (base).
- `src/cli/install-mutation-types.ts` — type-only module (base).
- `src/cli/parse-result.ts` — type-only module (base).
- `src/providers/assertion-parsers/types.ts` — type-only module (base).
- `src/config/profile-types.ts` — type-only module (base).
- `src/adapters/host-adapter.ts` — interface-only host port with no runtime statements (base).
- `src/integration/review/evidence/finding-identity.ts` — every generated mutant is rejected by the TypeScript checker (base).
- `src/machine/topology.ts` — module-init transition table, ignored under `ignoreStatic` (base).
- `src/state/policy-mode.ts` — const tuple/enum only (base).
- `src/state/runtime-lease.ts` — pure Zod schema declarations (base).
- `src/config/reasons-architecture.ts` (base)
- `src/config/reasons-envelope.ts` (base)
- `src/config/reasons-infra.ts` (base)
- `src/config/reasons-mutation.ts` (base)
- `src/config/reasons-precondition.ts` (base)
- `src/config/reasons-proofgraph.ts` (base)
- `src/config/reasons-validation.ts` (base)
- `src/config/reasons-validation-observation.ts` (base)
- `src/config/reasons-validation-review.ts` (base)
- `src/config/reasons-validation-execution.ts` (execution deadlines)
- `src/config/reasons-validation-structured.ts` (base)
- `src/presentation/reason-copy.ts` — static copy, 0 valid mutants (human-projection).
- `src/presentation/human-projection.ts` — type-driven composition, 0 valid mutants (human-projection).
- `src/presentation/claim-diagnostic-copy.ts` — static diagnostic copy, 0 valid mutants (human-projection).

Reason-catalog diagnostic (2026-09-17, base regime): all 175 mutants across the
ten catalog files are rejected by the TypeScript checker (CompileError, 0
valid mutants), so the catalog carries no admission evidence under the base
profile. The runtime registry logic in `src/config/reasons.ts` remains a
required mutation target.

### Admission Candidates

MUT4 (#1172) stages `src/integration/host-mutation-observation.ts` and
`src/integration/plugin-mutation-reconciliation.ts` in the base profile. Their
negative-path suites cover exact terminality, interrupted cleanup, lease
authority, event/query races, and bounded host access. Targeted diagnostics do
not constitute admission; a freeze-commit profile full run remains required.

The plan evidence and review-closure work stages four authorities in the base
profile for a future full-profile run:
`src/integration/tools/plan/plan-evidence-design.ts` (targeted 88.89 %),
`src/integration/tools/plan/plan-closure-ledger.ts` (81.05 %),
`src/integration/tools/plan/plan-fenced-block.ts` (95.45 %) and
`src/integration/tools/plan/plan-preflight.ts` (87.50 %). Targeted diagnostics
do not constitute admission; the freeze-commit profile full run remains
required.

The 2026-11-25 mutation admission re-triage reclassified
`src/adapters/host-adapter.ts` (interface-only, no runtime statements) and
`src/integration/review/evidence/finding-identity.ts` (six generated mutants,
all TypeScript-checker CompileErrors, zero valid) as not mutation suitable for
the base profile. The 2026-11-23 full run measured 80.77 % aggregate and failed
only on those two selectors; both contributed no valid mutants. No admitted
target, aggregate threshold, or production test changed.

The plan fail-fast work stages `src/integration/tools/plan/plan.ts` in the base
profile. The 2026-10-09 freeze run on `40e86768` measured 62.65% (aggregate
85.22%); the routing module remains below the per-target gate and is tracked for
further test hardening. `src/integration/tools/plan/plan-claim-submission.ts` was
admitted at 84.62% (22 killed, 4 survived) using that full-run report and its
verified freeze-commit manifest.

A candidate is staged inside a profile for authoritative admission
measurement. It is mutated by its profile but carries no provenance yet: only
a verified profile full run on the freeze commit decides whether it becomes
`required` (immutable admission) or returns to the admission backlog. The
2026-09-21 freeze run admitted five candidates. The 2026-09-22 base profile
run admitted the durable human-decision audit intent authority
(`src/integration/services/decision-audit-intent.ts`) with a 100 % per-target
score (33 killed, 0 survived). The 2026-09-26 reduced-ceremony work stages the
post-implementation validation evidence authority
(`src/machine/impl-validation-evidence.ts`) for a future full base-profile run.
The 2026-10-05 H8 payload-cwd trust-boundary work stages the worktree binding
authority (`src/adapters/binding.ts`) and the hook session resolution authority
(`src/hooks/shared/session-resolver.ts`); the 2026-10-06 I4 single-authority work
stages `src/adapters/session-authority.ts` and, per review, the audit-context
projection `src/integration/plugin-audit-context.ts` (the `resolved | absent |
unavailable` interpretation every audit-context consumer sees). The 2026-10-06
base full run (114 targets) admitted the session authority at 100 % (20 killed,
0 survived) and measured the three candidates below the admission gate —
`binding.ts` 32.56 %, hook `session-resolver.ts` 75.00 %, and
`plugin-audit-context.ts` 44.44 % (8 killed / 10 survived; 50 TypeScript-checker
errors, 17 ignored) — so they stay candidates tracked for test hardening; the
base aggregate is 84.58 %.

The 2026-10-10 Run-9 governance-evidence fixes stage six new authorities for a
future full base-profile run:
`src/integration/review/evidence/reviewer-evidence-recorder.ts` (bound reviewer
evidence settlement), `src/integration/review/obligations/assurance.ts`
(blocked-with-invocation settlement),
`src/integration/tools/implementation-review-activation.ts` (post-validation
contract materialization entry),
`src/integration/review/dispatch/native-review-findings.ts` (native findings
contract, capture-gate validation and settlement audit intents),
`src/integration/blocked-result.ts` (bounded unable-review diagnostics) and
`src/integration/status/status.ts` (blocked-obligation recovery projection).
The V1 Task transport candidates staged by Run-10 and the F2 step-budget fix
(`native-task-review.ts`, `structured-followup.ts`) were removed with the V1
reviewer transport on 2026-11-02; no V2 replacement is admitted by that removal.
They carry no provenance until a freeze-commit full run meets the per-target
threshold; a targeted diagnostic run is not admission evidence.

The v11 proof/evidence trust-boundary hardening stages twelve further candidates
for a future full base-profile run: `src/audit/proofgraph/evidence-approval-admission.ts`,
`src/audit/proofgraph/evidence-approval-preflight.ts`,
`src/adapters/evidence-approval-write-guard.ts`,
`src/rails/evidence-approval-application.ts`,
`src/audit/proofgraph/evidence-role-independence.ts`,
`src/audit/proofgraph/evidence-integrity.ts`,
`src/state/proofgraph-plan-certificate.ts`,
`src/state/proofgraph-claim-certification.ts`,
`src/state/evidence-policy.ts`, `src/verification/report-isolation.ts`,
`src/state/risk-path-classifier.ts` and `src/shared/repo-path.ts`. The
canonical admission remains the profile full run on the freeze commit.

The 2026-10-30 model-neutral review transport staged six candidates in the
dedicated `review-capture` profile. The four V1 Task capture candidates
(`reviewer-capture.ts`, `structured-followup.ts`, `provider-error.ts`,
`reviewer-task-completion.ts`) were removed with the V1 reviewer transport on
2026-11-02. `src/shared/strict-json-object.ts` (strict, resource-bounded JSON
decoding) and `src/state/review-message-capture.ts` (payload, lineage and
semantic evidence binding) remain. The V2 same-child capture owners
(`review/dispatch/native-review-{capture,initial,dispatch}.ts`) are **not yet in
any committed mutation profile**; adding them with per-file thresholds is open
Finding 6 work and is **NOT_VERIFIED**.

### Reviewer Capture Security Profile

The registered `review-capture` profile (`stryker.review-capture.conf.json`) measures
the model-neutral capture primitives independently with the standard 80% break
threshold. Its candidate authorities are:

- `src/shared/strict-json-object.ts` — strict, resource-bounded JSON decoding.
- `src/state/review-message-capture.ts` — payload, lineage and semantic evidence binding.

Run the complete profile with its mandatory Vitest-5 preflight:

```bash
npm run mutation -- stryker.review-capture.conf.json
node scripts/verify-mutation-admission.mjs --profile review-capture
```

The full-profile report is `reports/mutation/review-capture/mutation.json`.
Passing a working-tree measurement does not invent immutable admission history:
these selectors remain explicit candidates until a commit-bound admission is
recorded. This profile complements the actual-plugin OpenCode smoke test
`src/cli/opencode-reviewer-capture-live.smoke.test.ts`, which exercises positive
native Task binding and a prohibited serialization tool call on the pinned host.

### Running Locally

```bash
npm run mutation    # Native Stryker runner + base profile
node scripts/verify-mutation-admission.mjs --profile base \
  --write-manifest reports/mutation/admission-manifest-base.json

# Re-verify the persisted admission evidence (profile/config/report/commit)
node scripts/verify-mutation-admission.mjs --profile base \
  --manifest reports/mutation/admission-manifest-base.json
```

`@stryker-mutator/vitest-runner` 10.1.1 handles Vitest 5's `" > "` nested-test
separator natively. Every profile sets `vitest.pool: "forks"` through the runner's
supported option for `process.chdir()` tests. No installed package is patched.
The previous 10.0.0-only preflight has been removed; mutation thresholds, source
selectors and test selection are unchanged by this tooling correction.

The remote-JWKS profile runs on pull requests that change its source, tests, or
configuration:

```bash
npx stryker run stryker.identity-jwks.conf.json
node scripts/verify-mutation-admission.mjs --profile identity-jwks \
  --write-manifest reports/mutation/identity-jwks/admission-manifest.json
```

The mandates profile runs on pull requests that change mandate surfaces:

```bash
npx stryker run stryker.mandates.conf.json
node scripts/verify-mutation-admission.mjs --profile mandates \
  --write-manifest reports/mutation/mandates/admission-manifest.json
```

The human-projection profile runs on pull requests that change its projection
surfaces. Its admitted selectors must meet the per-target threshold via
`--require-admitted`; `src/presentation/markdown.ts:264-292` is a legacy
selector without an admission record and stays a diagnostic note until it is
admitted:

```bash
npx stryker run stryker.human-projection.conf.json
node scripts/verify-mutation-admission.mjs --profile human-projection \
  --write-manifest reports/mutation/human-projection/admission-manifest.json
```
