# OpenCode Host Boundary Attack Matrix

Status: first forensic pass, review ledger only. This document records scenarios,
existing test coverage, and findings. It does not fix findings and does not claim
runtime guarantees that are not backed by evidence.

## Current V2 implementation qualification (#1169)

The original ledger below describes the inspected V1 boundary and historical
remediation; its old hook names, line references and reviewer positives are not
V2 certification. Current owners and acceptance are in the
[V2 inventory](host-probes/opencode-v2/implementation-inventory.md) and
[gate matrix](host-probes/opencode-v2/phase0-contract-gates.md).

Native API guards now pin `Plugin.define`/setup registrations, `id/input/result`,
`type/data.sessionID` and structured `error.type/message`. Active derived
baselines are `client-event-contract.d.ts` and `client-message-contract.d.ts`;
the old Event/ToolPart baselines and SDK dependency are removed. Candidate API
checks regenerate explicit candidate declarations rather than bypass comparisons.
They do not update installed-host support provenance.

Root tests now require canonical durable review authority before native release
and actual Child enrollment; evidence generation 6 is connected, while safe recovery
remains blocked. See the
[dispatch-only checkpoint](./host-probes/opencode-v2/reviewer-dispatch-authority.md). Positive
binding, retry, closure and quarantine checks run at canonical owners through
semantic fixtures. Read-only rich results remain intact with diagnostic-only
cached scope; authoritative completions and before-hooks retain fresh lookup.
Regular V2 edit-error history does not yet prove completion and leaves mutations
unresolved. At the time of this pass, operator UI origin, reviewer assurance and
installed INACTIVE parity remained **NOT_VERIFIED**, and supported ACTIVE V2 and
merge were **NO-GO**. This historical ledger does not itself extend the current
[Host Support Scope](./support-model.md).

The matrix treats the OpenCode host as an external, adversarial protocol
boundary: the host may drop hooks, redeliver calls, emit different payloads,
upgrade its SDK, run multiple sessions in parallel, or fail mid-call. FlowGuard
internals are already fail-closed; this ledger makes the host edge reviewable.

---

## Purpose

- Define the attack surface between the OpenCode host and the FlowGuard plugin
  (hooks, SDK event union, tool calls, reviewer child sessions, compaction,
  adapter lifecycle).
- Map each scenario to existing evidence or to a gap.
- Keep gaps visible and CI-guarded instead of relying on prose.
- Provide the scenario basis for the next pass: executable real-host contract
  tests and the remediation order in this document.

---

## Scope And Threat Model

In scope:

- `src/integration/plugin.ts` and the `plugin-*.ts` hook handler modules, plus the
  `FlowGuardAuditPlugin` composition root.
- `src/integration/opencode-host-adapter.ts` and the HAI contract in
  `src/adapters/host-adapter.ts`.
- OpenCode SDK contract surfaces consumed by the plugin: `Hooks`, hook payloads,
  the `Event` union, `PluginInput`, agent registry responses.
- Cross-host hook transport guards in `src/hooks/` when they enforce the same
  host-boundary payload and session-authority constraints.
- `.sdk-baselines/opencode/` and the scripts that maintain it.
- Reviewer child sessions spawned through the host client.

Out of scope (residual risk, not preventable here):

- A malicious host runtime that fabricates tool results, ignores hook throws, or
  rewrites FlowGuard state on disk. This is documented as outside the prevention
  boundary in `docs/trust-boundaries.md`.
- OS-level compromise, filesystem permissions, network isolation.

Assumed adversary: an honest-but-buggy or drifting host. The host may:

- deliver hooks late, out of order, once, never, or with unexpected payloads;
- retry tool calls with the same or new call identities;
- change SDK event names or payload shapes between versions;
- run concurrent sessions and worktrees against one plugin instance;
- abort or delete sessions while a mutation or review is in flight.

Expected FlowGuard posture: fail closed on the governance decision, keep
audit/state consistent with what was observed, and never substitute an
unverified host claim for canonical state.

---

## How To Read The Matrix

Each row states:

- **Scenario / vector** — the host behavior or drift under test.
- **Expected fail-closed behavior** — what must hold.
- **Coverage** — repo-local evidence (`path:line`), or the explicit absence of
  it.
- **Status** — `Covered`, `Partial`, `Gap`, or `Residual`.
- **Finding** — `F-xx` reference into the findings section, a repository-wide
  finding ID such as `H7`/`H8`, or `—`.

Referenced repository artifacts are CI-checked for existence by
`src/documentation/__tests__/opencode-host-boundary-attack-matrix.test.ts`.
Line citations are CI-checked for bounds (a range must lie inside the cited
file); the content of a specific line is not validated, so a citation may still
point at the wrong line inside a valid range as files evolve.

Status classes are strict: `Covered` requires a host-observable or
canonical-path reproduction, `Partial` means only handler- or predicate-level
evidence, and `Gap` means no reproduction. Architecture and SSOT guards assert
structural uniqueness; they are never treated as behavioral security proof.
Even the strongest `Covered` integrations here — a real local `node:http` wire
request, a spawned hook binary, and real plugin hook invocations — are not a
real OpenCode process E2E; F-08 remains `NOT_VERIFIED`, and no mutation score is
claimed without an admitted target report.

---

## Hook Failure Semantics

<!-- prettier-ignore -->
| ID    | Scenario / vector                                                                       | Expected fail-closed behavior                                                           | Coverage                                                                                                                                       | Status  | Finding |
| ----- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------- |
| HS-01 | Native before-hook throws for a denied mutation; the host must not execute the tool. | Thrown enforcement error aborts the host tool call; no mutation occurs.                 | `src/integration/plugin-bootstrap.test.ts` (phase/integrity gates), `src/integration/plugin-v2.test.ts`; installed-host execution proof remains separate (F-08). | Partial | F-08    |
| HS-02 | Malformed native payload (missing identity or non-object input).                     | Deny with structured enforcement error; never default-allow.                            | `src/integration/plugin-beforehooks.test.ts`, `src/integration/plugin.test.ts` (normal native tool contracts), `src/integration/sdk-contract-runtime.test.ts`. | Covered | —       |
| HS-03 | After hook is never delivered (host drop, or process killed between before and after).  | Mutation episode stays unresolved; next mutating tool is blocked until reconciliation.  | `src/integration/mutation-episode-e2e.test.ts:176`, `src/integration/plugin-bootstrap.test.ts:378`.                                            | Partial | F-11    |
| HS-04 | After hook throws.                                                                      | Error surfaces in audit/diagnostics; no silent completion; subsequent mutation blocked. | `src/integration/plugin-enforcement-tracking.test.ts`, `src/integration/plugin-hook-order.test.ts` (original after-hook error propagation). | Covered | —       |
| HS-05 | Host edit throws during execution after the before hook allowed it. | A unique regular host error completes the exact authorized episode through the lease-checked writer; a synchronous pre-implement read covers event loss. | `src/cli/opencode-mutation-lifecycle-live.smoke.test.ts`, `src/integration/plugin-mutation-reconciliation.test.ts`, `src/integration/mutation-episode-e2e.test.ts`. | Covered | MUT4 |
| HS-12 | Host cleanup marks an unfinished tool as error with an end timestamp. | `interrupted: true` remains ineligible for regular completion in both event and history-read paths. | `src/cli/opencode-mutation-lifecycle-live.smoke.test.ts`, `src/integration/host-mutation-observation.test.ts`. | Covered | MUT4 |
| HS-13 | Shell returns while a background descendant can still write. | Tool terminality must not be represented as process-tree quiescence. New error reconciliation is edit-only; the existing Bash boundary needs a separate ownership contract. | Pinned-host Unix descendant probe: `src/cli/opencode-mutation-lifecycle-live.smoke.test.ts`. | Gap | MUT5 |
| HS-06 | Host retries the same tool call (same or new `callID`).                                 | No duplicate evidence or second authority effect; deterministic call identity.          | Deterministic retry and duplicate-callID tests: `src/integration/plugin-shared.test.ts`, `src/integration/plugin-beforehooks.test.ts`.         | Covered | F-11    |
| HS-07 | Duplicate `callID` across before/after (retry, replay, identity confusion).             | Deterministic resolution or fail-closed deny; trace map cannot be poisoned.             | `src/integration/plugin-shared.test.ts` (duplicate callIDs never touch the fallback registry).                                                 | Covered | F-11    |
| HS-08 | Process crashes between before and after.                                               | Same as HS-03: unknown episode on disk; next mutation fails closed.                     | `src/integration/mutation-episode-e2e.test.ts:293`, `src/integration/plugin-bootstrap.test.ts:378`.                                            | Covered | —       |
| HS-09 | After hook arrives for a call the plugin never observed in before.                      | Ignore without corrupting trace state; no evidence fabrication.                         | Foreign after-hook test: `src/integration/plugin-afterhooks-more.test.ts`, `src/integration/plugin-shared.test.ts`.                            | Covered | F-11    |
| HS-10 | Command-hook stdin or HTTP hook body exceeds the shared payload byte cap.                | Reject before JSON parsing; command stdin stops buffering and is destroyed. The blocking PreToolUse HTTP route delivers HTTP 200 protocol DENY (non-2xx would be non-blocking at the host); the informational HTTP routes return 413 at the same 1 MiB boundary. | Boundary/unit coverage: `src/hooks/shared/stdin-reader.test.ts`, `src/hooks/hook-failure-modes.test.ts`, `src/hooks/http-server.test.ts`. | Covered | H7      |
| HS-11 | Hook payload claims a cwd outside the session's bound worktree (payload cwd spoofing).   | Fail closed before state is trusted: normalized equality or git-resolved worktree-root equality; SessionStart bootstraps only the git-resolved root. | Resolver/binding/hook coverage: `src/hooks/shared/session-resolver.test.ts`, `src/adapters/adapters-binding.test.ts`, `src/hooks/pre-tool-use.test.ts`, `src/hooks/http-server.test.ts`; spawned-binary foreign-clone deny (WORKTREE_MISMATCH worktree binding): `src/hooks/command-hooks.smoke.test.ts`; real-wire governance deny: `src/hooks/http-server.transport-governance.test.ts`. | Covered | H8      |

---

## Tool Surface And Mutation Gates

<!-- prettier-ignore -->
| ID    | Scenario / vector                                                             | Expected fail-closed behavior                                     | Coverage                                                                                                                                                    | Status  | Finding |
| ----- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------- |
| TS-01 | Unknown host tool name.                                                       | Treated as mutating/fail-closed; never implicit read-only.        | `src/hooks/http-server.transport-governance.test.ts` (real-wire `HOST_TOOL_UNKNOWN_DENIED`), `src/integration/phase-tool-gate.test.ts:93`, `src/integration/tool-classification.test.ts:126`. | Covered | —       |
| TS-02 | Custom third-party tool not in the registry.                                  | Governed default-deny unless explicitly allowlisted as read-only. | `src/integration/plugin.test.ts:290`, `src/integration/plugin-integration.test.ts:465`.                                                                     | Covered | —       |
| TS-03 | MCP-prefixed tool (`mcp__...`) at the hook boundary.                          | Same classification and phase gates as native names.              | Classifier parity: `src/integration/phase-tool-gate.test.ts`; reviewer deny-rule smoke: `src/cli/opencode-reviewer-capability.smoke.test.ts:82` (smoke project).  | Covered | F-09    |
| TS-04 | Native reviewer `subagent` invoked without verified V2 provenance.              | Blocked before execution and binding.                              | `src/integration/plugin.test.ts` (native reviewer boundary), `src/integration/plugin-hook-order.test.ts` (release/completion refusal). | Covered | —       |
| TS-05 | `flowguard_*` name spoofing at prefix boundaries (for example `flowguardx_`). | Exact registry match; non-registered names fail closed.           | `src/integration/plugin.test.ts`, `src/integration/tool-classification.test.ts:108`.                                                                         | Covered | —       |
| TS-06 | Mutating tool success contract is unrecognized or malformed (`apply_patch`).  | Stays unknown/pending; no silent success evidence.                | `src/integration/mutation-episode-e2e.test.ts:176`, `src/integration/mutation-episode-e2e.test.ts:220`, `src/integration/mutation-episode-e2e.test.ts:254`. | Covered | —       |
| TS-07 | Reviewer child session attempts mutating tools or a nested `task`.            | Denied by installed reviewer agent permissions.                   | Real-host probe: `src/cli/opencode-reviewer-capability.smoke.test.ts:57`; now wired into the smoke project (`vitest.config.ts`).                                  | Covered | F-09    |

---

## Session Lifecycle

<!-- prettier-ignore -->
| ID    | Scenario / vector                                                          | Expected fail-closed behavior                                                                                | Coverage                                                                                                                                                               | Status  | Finding |
| ----- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------- |
| SL-01 | Host emits a session termination event.                                    | Cleanup runs for the terminated session.                                                                     | Canonical union pin + runtime cleanup: `src/integration/sdk-contract-events.test.ts`, `src/integration/plugin-events.test.ts`.                                         | Covered | F-02    |
| SL-02 | Termination payload uses `properties.info.id` (SDK `EventSessionDeleted`). | Session id resolves from the real payload.                                                                   | Compile-time `info.id` pin and runtime cleanup: `src/integration/sdk-contract-events.test.ts`; production: `src/integration/plugin-events.ts:31`.                      | Covered | F-02    |
| SL-03 | `session.error` carries an object error (SDK union).                       | Audit captures meaningful error detail without crashing.                                                     | SDK error-union matrix: `src/integration/sdk-contract-events.test.ts`; extraction: `src/integration/plugin-events.ts:120`.                                             | Covered | F-02    |
| SL-04 | Session termination must clear all session-scoped ephemera.                | `activeCommandScopes`, `checkReworkContinuations`, trace ids, and chain state are removed deterministically. | Central `cleanupSessionRuntime`: `src/integration/plugin-shared.ts`; tests: `src/integration/plugin-shared.test.ts`, `src/integration/plugin-afterhooks-more.test.ts`. | Covered | F-06    |
| SL-05 | Session directory disappears between hooks (TOCTOU).                       | Fail closed with a structured error; no state guess.                                                         | `src/integration/plugin-bootstrap.test.ts` (directory disappears after native setup, absent state). | Covered | —       |
| SL-06 | Host restarts with stale in-memory state.                                  | Persisted state remains authority; hydrate/status reconstruct from disk.                                     | `src/integration/tools-execute-hydrate.test.ts`, `src/integration/session-state-upgrade.test.ts:60`.                                                                   | Covered | —       |

---

## Concurrency And Isolation

<!-- prettier-ignore -->
| ID    | Scenario / vector                                                       | Expected fail-closed behavior                                                        | Coverage                                                                                                                         | Status  | Finding |
| ----- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ------- | ------- |
| CI-01 | Two sessions in one workspace with interleaved tool calls.              | Session-scoped state and audit separation.                                           | `src/integration/e2e-workflow.test.ts:826`, `src/integration/tools-execute-hydrate.test.ts`.                                     | Covered | —       |
| CI-02 | Two plugin instances or worktrees.                                      | No shared authoritative state; chain state is independent. Diagnostic human-projection telemetry is process-global. | `src/integration/plugin.test.ts` (independent setup/cleanup), `src/integration/plugin-integration.test.ts` (independent native chain states). | Covered | —       |
| CI-03 | Interleaved sessions A/B on one instance read mutable `getSessionId()`. | No cross-session authority; session id is call-scoped.                               | Mutable session-id state removed from the HAI: `src/adapters/host-adapter.ts`, `src/integration/plugin.ts`; no resolver remains. | Covered | F-07    |
| CI-04 | Parallel calls in one session with distinct native ids.                  | Unique decision ids; correct trace correlation.                                      | `src/integration/plugin-beforehooks.test.ts` (parallel calls), `src/integration/plugin-mutation-reconciliation.test.ts` (concurrent canonical commits). | Covered | —       |
| CI-05 | Duplicate `callID` concurrently.                                        | No double evidence or double authority; deterministic reject or idempotent handling. | Duplicate-callID determinism: `src/integration/plugin-shared.test.ts`.                                                           | Covered | F-11    |
| CI-06 | Concurrent workspace mutation (lease/fencing).                          | Second writer blocked fail-closed; generations strictly advance.                     | `src/integration/runtime-lease.test.ts:38`, `src/integration/mutation-episode-e2e.test.ts:502`.                                  | Covered | —       |

---

## Compaction

<!-- prettier-ignore -->
| ID    | Scenario / vector                                             | Expected fail-closed behavior                                          | Coverage                                                                                          | Status  | Finding |
| ----- | ------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- | ------- | ------- |
| CP-01 | Compaction while a review obligation is pending.              | Mandatory pending-obligation context is injected.                      | `src/integration/plugin-compaction.test.ts:97` plus the in-flight review case below.              | Covered | F-12    |
| CP-02 | Compaction hook receives null, throws, or a missing snapshot. | Fail-safe context build; the plugin never crashes.                     | `src/integration/plugin-compaction.test.ts:150`.                                                   | Covered | —       |
| CP-03 | Compaction during an active review attempt or challenge loop. | Attempt and obligation state survive; context never claims completion. | In-flight review compaction case: `src/integration/plugin-compaction.test.ts`.                    | Covered | F-12    |

---

## Plugin And Adapter Lifecycle

<!-- prettier-ignore -->
| ID    | Scenario / vector                                                         | Expected fail-closed behavior                                               | Coverage                                                                                                                                                              | Status  | Finding |
| ----- | ------------------------------------------------------------------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------- |
| PL-01 | Plugin boot with a broken SDK client (`session.create`/`prompt` missing). | Fail closed before hooks are exposed.                                       | Composition root boot test: `src/integration/plugin.test.ts` (HOST_ADAPTER_INIT_FAILED, truthy non-functions rejected); adapter unit: `src/adapters/host-adapter.test.ts`. | Covered | F-01    |
| PL-02 | Boot capability assurance without host I/O.                               | No unproven boot claims; reviewer capability verifies lazily and fails closed on the invocation path. | Adapter performs no boot host call: `src/adapters/host-adapter.test.ts`, `src/integration/plugin.test.ts`; reviewer identity is resolved lazily from the exact enrolled native child: `src/integration/plugin-native-review.ts`. | Covered | F-01    |
| PL-03 | Advertised capabilities versus what is actually probed.                   | Only verified capabilities may be claimed; the rest are marked unverified.  | All six reported `contractAttested` with `runtimeVerified: []`: `src/adapters/host-adapter.test.ts`, `src/integration/plugin.test.ts`.                                  | Covered | F-04    |
| PL-04 | Dispose must shut down the adapter and logging.                           | Composed shutdown; no leaked resources.                                     | Composed dispose (`adapter.shutdown()` + logging): `src/integration/plugin.ts`; dispose test: `src/integration/plugin.test.ts`.                                       | Covered | F-01    |
| PL-05 | Plugin reload or repeated init.                                           | No leaked listeners, duplicate state, or stale caches.                      | `src/integration/plugin.test.ts` (native lifecycle and repeated setup/cleanup). | Partial | —       |
| PL-06 | Hook output mutation (`output.args`, `output.output`, `output.context`).  | Single host-adapter authority for host mutation semantics.                  | The HAI exposes only invoked ports (`src/adapters/host-adapter.ts:1`); hook code mutates references directly.                                                          | Gap     | F-04    |

---

## Host Contract Drift

<!-- prettier-ignore -->
| ID    | Scenario / vector                                                | Expected fail-closed behavior                                                            | Coverage                                                                                                                                              | Status  | Finding |
| ----- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------- |
| HD-01 | Native `OpenCodeEvent` union changes (name or variant).          | The baseline gate covers the actual contract source.                                     | `.sdk-baselines/opencode/client-event-contract.d.ts`, `scripts/__tests__/sdk-type-snapshot.test.ts`.                                                  | Covered | F-03    |
| HD-02 | Event payload shape changes (`data.sessionID`, structured error). | Compile-time or runtime pin; no legacy adapter.                                        | `src/integration/sdk-contract-events.test.ts`, `src/integration/plugin-events.ts`.                                                                      | Covered | F-02    |
| HD-03 | Native definition/registration surface changes.                 | Compile-time assertions fail.                                                            | `src/integration/sdk-contract.test.ts`, `src/integration/sdk-contract-plugin.test.ts`.                                                                   | Covered | —       |
| HD-04 | Hook payload runtime shape drift.                                | Runtime schema validation rejects unknown or missing fields.                             | `src/integration/sdk-contract-runtime.test.ts:30`.                                                                                                    | Covered | —       |
| HD-05 | Agent registry contract drift (`opencode debug agent`).          | The real-host probe runs in the default test pipeline.                                   | Wired into the smoke project: `vitest.config.ts`; probe: `src/cli/opencode-reviewer-capability.smoke.test.ts:19`.                                           | Covered | F-09    |
| HD-06 | Host version differs from the exact native candidate. | Native acceptance/demo preflight rejects a different or malformed version without a warning-only compatibility fallback. Candidate selection is not ACTIVE/Desktop certification. | `src/cli/opencode-candidate-contract.test.ts`, `src/cli/opencode-live-host.test.ts`, `src/documentation/__tests__/demo-toolchain.test.ts`. | Partial | F-05 |
| HD-07 | Baseline/update scripts regress or are bypassed.                 | CI-enforced tests for snapshot, update, and drift scripts.                               | `scripts/__tests__/sdk-type-snapshot.test.ts`, `scripts/__tests__/update-opencode-sdk.test.ts`, exact baseline checks with no bypass.                    | Covered | F-10    |

---

## Reviewer Child-Session Lifecycle

<!-- prettier-ignore -->
| ID    | Scenario / vector                                                | Expected fail-closed behavior                                                 | Coverage                                                                                                                                                    | Status  | Finding |
| ----- | ---------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------- |
| RC-01 | Reviewer Task release yields no bindable evidence.               | The dispatch is spent as `outcome_unknown`; no evidence binds; a fresh command run re-arms a new attempt. | `src/integration/plugin.test.ts` (native visible review transport: provenance failure), `src/integration/review/dispatch/durable-dispatch.test.ts`.                  | Covered | —       |
| RC-02 | Completed Task metadata omits the reviewer child identity.       | Durable lineage cannot resolve; the dispatch is abandoned as `outcome_unknown` before any evidence binds. | `src/integration/plugin.test.ts` (native visible review transport: missing child metadata), `src/state/review-dispatch.test.ts`.                            | Covered | —       |
| RC-03 | Same reviewer attempt is released to the host twice.             | Second release refused with `REVIEW_TASK_EXECUTION_PROVENANCE_UNAVAILABLE` before host execution. | `src/integration/plugin.test.ts` (native visible review transport: refuses double release), `src/state/review-dispatch.test.ts`.                            | Covered | —       |
| RC-04 | Parent session is deleted or crashes while the Task child runs.  | The authorized dispatch stays unresolved and can never satisfy a later bind; recovery requires a fresh attempt. | `src/integration/review/dispatch/durable-dispatch.test.ts`, `src/integration/review/obligations/assurance.test.ts`.                                                              | Covered | —       |
| RC-05 | Duplicate or stale reviewer evidence binding.                    | Second bind refused; the dispatch/completion/invocation/fulfillment mutation is atomic. | `src/integration/review/obligations/assurance.test.ts`, `src/integration/review/dispatch/durable-dispatch.test.ts`.                                                              | Covered | —       |
| RC-06 | Completed reviewer metadata reports the governed parent session as the reviewer child (identity spoof). | Fail closed: a parent-session continuation is refused before release with `GOVERNANCE_AUTHORITY_BLOCKED`; completion metadata never establishes lineage, so a spoofed child fails with `REVIEWER_EXECUTION_OUTCOME_UNKNOWN`. No invocation or evidence is bound. | `src/integration/plugin.test.ts` (`parent as child`), `src/integration/plugin-hook-order.test.ts` (completion metadata `sessionId: parent`); production guard: `src/integration/review/dispatch/native-review-dispatch.ts`. | Covered | F-14    |

---

## Policy And Audit Authority

<!-- prettier-ignore -->
| ID    | Scenario / vector                                                                     | Expected fail-closed behavior                                                                                                                     | Coverage                                                                                                                                                              | Status  | Finding |
| ----- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- | ------- |
| CA-01 | Repository config is weaker than the central policy minimum, or changes after hydrate. | The central minimum governs the new session; the frozen policy snapshot governs later calls, so a config drift cannot weaken governance.         | `src/integration/policy-central-repo-drift.test.ts` (central minimum, real post-hydrate drift with a permissive minimum, solo control), `src/integration/tools-execute-hydrate.test.ts` (central-minimum cases), `src/config/policy-resolver.ts`. | Covered | —       |
| AU-01 | Committed semantic outbox operation payload is modified on disk while its digest stays. | The next mutation fails closed with `AUDIT_PERSISTENCE_FAILED`; the tampered operation is never appended and the state stays unchanged.            | `src/integration/plugin-bootstrap.test.ts` (tampered committed semantic operation), `src/integration/plugin-audit.test.ts` (digest mismatch cases).                     | Covered | —       |

---

## Positive Controls

These behaviors are intentionally strong and must not be weakened while
addressing findings:

- Unknown tools are governed default-deny, never implicit read-only (TS-01,
  TS-02, TS-05).
- Runtime lease and fencing serialize concurrent workspace mutation (CI-06).
- Mutation episodes keep unknown host outcomes from becoming success evidence
  (HS-03, HS-05, HS-08, TS-06).
- Reviewer provenance and attempt lifecycle are contract-tested against the
  native Task transport (TS-04, RC-01, RC-05).
- The reviewer agent permission surface is verified against the real
  `opencode` binary by the smoke-project capability probe (F-09).
- Hook payload runtime shapes are validated with runtime schemas (HD-04).
- The central policy minimum and the frozen policy snapshot decide governance,
  with an observable solo control proving the difference (CA-01).
- Committed audit operations are digest-bound before reconciliation (AU-01).
- Reviewer child identity must differ from the governed parent session at the
  native Task transport (RC-06).

---

## Findings

Severity reflects blast radius on the governance boundary, not effort.

### F-01 — Host adapter lifecycle is dead code in the composition root

**Severity:** P1. **Status:** Fixed — lifecycle is composed, boot failures release resources, and no host call is made at boot. **Scenarios:** PL-01, PL-02, PL-04.

`OpenCodeHostAdapter` implements `initialize()`, `validateCapabilities()`, and
`shutdown()`, and `src/adapters/host-adapter.ts` documents boot-time validation
as a lifecycle invariant. The composition root now invokes initialization and
validation before exposing hooks and composes shutdown into `dispose`.

A real-host regression showed that awaiting `client.app.agents()` during plugin
initialization can deadlock a project-scoped host request: the outer request
waits for plugin boot while the nested host call waits for the same boot. The
adapter therefore makes no host call at boot — not even a microtask-bounded one.
Reviewer capability verifies lazily by `resolveReviewerAgent()` on the real
invocation path.

Boot is fail-closed on a structurally broken client (including truthy
non-function `session` methods). A failed boot also releases the resources
acquired by logging initialization (adapter `shutdown()` plus `disposeLogging()`,
including the SIGUSR1 level reloader and OTLP exporters) before rethrowing, so
repeated failed boots cannot leak listeners or timers.

### F-02 — Event contract drift: `session.delete` versus `session.deleted`

**Severity:** P1. **Status:** Fixed — contract pinned in `src/integration/plugin-events.ts`, verified by `src/integration/sdk-contract-events.test.ts`. **Scenarios:** SL-01, SL-02, SL-03, HD-02.

Original defect: production handled `session.delete` and read
`properties.sessionID`. The historical V1 SDK baseline (1.18.29 at the time of
this finding) defines `EventSessionDeleted` with `type: "session.deleted"` and
`properties.info: Session` (`id`), and `EventSessionError` with
`properties.error` as an object union. Existing tests replicated the wrong event
name and payload shape, so the suite stayed green while the handler was
unreachable.

Resolution:

- `HANDLED_EVENT_TYPES` and `handleEvent` now match `session.deleted`; the set
  literal is pinned to `Extract<Event, ...>['type']` derived from
  `Hooks['event']`, so an SDK rename fails compilation.
- `session.deleted` resolves the session id from `properties.info.id` and
  ignores missing or non-string ids fail-safe.
- `session.error` extracts `data.message` and `name` from every SDK error union
  member; the error discriminant is recorded as `errorName` in the audit detail.
- `src/integration/sdk-contract-events.test.ts` derives the real event union and
  payload paths from the pinned SDK and asserts that `session.delete` stays ignored.

### F-03 — SDK baseline does not cover the transitive `Event` contract

**Severity:** P1. **Status:** Fixed — derived event-contract baseline plus script tests. **Scenarios:** HD-01, HD-02.

The plugin declaration imports `Event` transitively from `@opencode-ai/sdk`, so
the plugin declaration alone cannot detect an event rename or payload-shape
change. The snapshot now derives the Event union and member payloads into
the former `plugin-event-contract.d.ts` baseline. The native V2 cutover replaces
it with `.sdk-baselines/opencode/client-event-contract.d.ts` and pins the
`EventSubscribeOutput`/`V2Event` contract; CI diffs those native declarations.

### F-04 — Capability claims exceed what capability validation verifies

**Severity:** P1. **Status:** Partially fixed — no capability is reported as runtime-verified at boot, so the assurance claim is now honest; host mutation still lives in hook code outside the adapter (PL-06). **Scenarios:** PL-03, PL-06.

`OpenCodeHostAdapter.capabilities` claims `preToolBlock`, `argMutation`,
`outputReplacement`, `contextInjection`, the native review transport, and
`compactionInjection`. The adapter makes no host call at boot, so
`validateCapabilities()` reports all six as `contractAttested` with
`runtimeVerified: []`; a successful agent-registry listing would not have
proven that `flowguard-reviewer` is resolvable anyway. Reviewer capability
verifies lazily on the real invocation path.

The ineffective HAI mutation/compaction delivery methods and their unused result
DTO have been removed in the #1169 preparatory simplification. Host hook handlers
remain the actual mutation owners; the capability fields describe those host
mechanisms, not a second adapter delivery path. The pass-through adapter factory
was also removed. This cleanup does not port the existing entrypoint to V2 or
certify V2 reviewer/runtime capabilities; those remain separate migration work.

### F-05 — Host compatibility is open-world (deny-list only)

**Severity:** P1/P2. **Status:** Historical V1 finding; partial — the V1 host-contract classifier distinguished the exact tested OpenCode host from unverified and positively incompatible versions, with only the exact V1 CI baseline `1.18.29` marked `verified` at that time. Current V2 baseline authorities are consolidated in [Native OpenCode Host Baseline](./native-host-baseline.md); the fail-closed policy for unknown host contracts remains an explicit product decision. **Scenarios:** HD-06.

No surrounding 1.18.x patch, prerelease, or nightly build inherited `verified`
status from the historical V1 baseline `1.18.29`. The current V2 API package
baseline is `.sdk-baselines/opencode/version.json`, and the exact CLI smoke
candidate is `.sdk-baselines/opencode/cli-candidate.json`.

Unknown versions currently remain `compatible-unverified` and produce diagnostic
warning rather than a governance-mode hard block. This is intentional and
honest, but it means the policy question is not closed.

Remediation: decide whether governance mode must fail closed for every
`compatible-unverified` host, or define and continuously test a broader verified
compatibility window before widening `verified`.

### F-06 — Session cleanup is incomplete

**Severity:** P2. **Status:** Fixed — central `cleanupSessionRuntime`. **Scenarios:** SL-04.

Session deletion now clears chain state, tool trace ids, active command scopes,
and rework continuations through one session-scoped cleanup authority.

### F-07 — Mutable `currentSessionId` is a loaded gun

**Severity:** P2. **Status:** Fixed — mutable session-id state removed from the HAI. **Scenarios:** CI-03.

The adapter no longer resolves session identity through shared mutable plugin
state. Authority paths receive session identity per call.

### F-08 — No real-host proof that a before-hook throw prevents tool execution

**Severity:** P1. **Status:** Gap — the gated real-host E2E was removed after it never passed reliably; no real-host execution proof exists today. **Scenarios:** HS-01.

Blocked-mutation tests assert the throw at handler and composition-root level.
A real-host E2E that loads the plugin into OpenCode, checks a marker side
effect, and proves the enforcement error reaches the model dispatch is still
missing.

### F-09 — Real-host reviewer capability test is orphaned from all vitest projects

**Severity:** P2. **Status:** Fixed — wired into the smoke project. **Scenarios:** TS-03, TS-07, HD-05.

The real `opencode` capability probe now runs in the smoke project and asserts
reviewer agent permissions against the pinned host binary.

### F-10 — Baseline, update, and doc-drift scripts are untested; compatibility bypass is implicit

**Severity:** P2. **Status:** Fixed — script tests and no native API baseline bypass. **Scenarios:** HD-07.

Fixture-based tests cover native event/message derivation and updater target
validation. API candidate jobs regenerate their baseline explicitly and execute
the same strict comparisons. Missing metadata fails instead of becoming an
`unknown` version; package updates do not rewrite installed-host certification.

### F-11 — Host-tool retry, duplicate `callID`, and foreign after-hook are untested

**Severity:** P2. **Status:** Fixed — deterministic retry/duplicate/foreign tests. **Scenarios:** HS-03, HS-06, HS-07, HS-09, CI-05.

Deterministic tests now exercise duplicated and unknown host call identities and
foreign after-hook delivery.

### F-12 — Compaction during an in-flight review is untested

**Severity:** P2. **Status:** Fixed — in-flight compaction case added. **Scenarios:** CP-01, CP-03.

The compaction suite now asserts that active review obligations survive and are
not represented as completed.

### F-13 — Reviewer timeout and orphan cleanup (superseded)

**Severity:** P2. **Status:** Superseded — the SDK child-session transport was removed; the host owns Task execution and cancellation. **Scenarios:** RC-01 to RC-04.

FlowGuard no longer creates, prompts, or aborts reviewer children. The native
Task transport binds only host-observed completion evidence and spends any
release without bindable evidence as `outcome_unknown`; a later (late)
completion can never satisfy the durable dispatch contract again.

### F-14 — Reviewer child metadata could spoof the governed parent session

**Severity:** P2. **Status:** Fixed — the native Task transport rejects a child session equal to the governed parent session with `REVIEW_SELF_APPROVAL_DENIED`. **Scenarios:** RC-06.

The strict self-approval invariant existed on the review-validation path but
was not applied at the native Task transport: a completion whose
`metadata.sessionId` reported the governed parent session was accepted as
reviewer evidence (invocation bound, obligation fulfilled). The
attacker-negative integration reproduces the spoof and pins the refusal, the
absent invocation, the pending obligation, and the abandoned dispatch.

---

## Remediation Order

1. F-02 — fix the event contract and add a real-SDK contract test. **Done**.
2. F-01 — activate adapter lifecycle without re-entrant boot I/O; compose dispose. **Done**.
3. F-04 — make capability validation honest. **Done for verification levels**; adapter-owned mutation remains open (PL-06).
4. F-03 — extend the baseline to the SDK event/type surface. **Done**.
5. F-05 — define host compatibility classification. **Done**; unknown-host fail-closed policy remains **Partial**.
6. F-06 — centralize session-scoped cleanup. **Done**.
7. F-07 — remove mutable session-id state from the adapter. **Done**.
8. F-08 — real-host hook lifecycle E2E. **Gated test removed; real-host run `NOT_VERIFIED`**.
9. F-09 to F-12 — close executable coverage gaps. **Done**. F-13 is superseded by the native Task transport.

---

## Next Passes

- Add a real-host hook lifecycle E2E (F-08) in an environment where the pinned
  host can complete model dispatch.
- Decide the fail-closed policy for `compatible-unverified` OpenCode hosts (F-05).
- Close PL-06 by deciding whether OpenCode mutation semantics belong entirely
  behind the HAI or remain an explicitly host-owned hook concern.
- Extend the matrix to the remaining hosts (Claude Code, Codex) once the
  OpenCode slice is closed.
- Mid-session live `audit.jsonl` tail truncation is not detectable from the
  chain alone (archive verification detects it via the manifest count);
  treat it as an accepted residual risk unless a session-level count anchor is
  introduced. `NOT_VERIFIED`, no test claims it.

## References

- `docs/trust-boundaries.md` — Host Runtime, Plugin, Hook, And MCP Boundary.
- `src/adapters/host-adapter.ts` — HAI contract.
- `src/integration/plugin.ts` — composition root.
- `src/integration/plugin-events.ts` — event handlers.
- `src/integration/opencode-host-adapter.ts` — OpenCode adapter.
- `.sdk-baselines/opencode/` — pinned SDK surfaces.
- `https://opencode.ai/docs/plugins/` — host plugin/hook documentation.
- `https://opencode.ai/docs/commands/` — command frontmatter contract.
- `https://opencode.ai/docs/agents/` — agent permission surface.
