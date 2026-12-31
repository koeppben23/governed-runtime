# AI Engineering FlowGuard Platform

AI-assisted engineering with deterministic workflow control, fail-closed enforcement, and audit evidence.

FlowGuard is a host-aware governance runtime. OpenCode is the official primary
reference integration and provides the strongest synchronous enforcement path,
with recorded native end-to-end acceptance scoped to OpenCode CLI/Server `2.2.5`
on macOS arm64. Claude Code and Codex are experimental integrations using MCP,
hooks, and native packaging with hook-gated, platform-limited guarantees; their
native end-to-end acceptance remains `NOT_VERIFIED` and they are not part of the
official supported scope. See [Host Support Scope](./docs/support-model.md).

---

## Executive Summary

The **AI Engineering FlowGuard Platform** transforms AI-assisted software delivery from unstructured chat interactions into **deterministic, policy-bound workflows** with explicit phases, gates, canonical state, audit artifacts, and fail-closed enforcement.

Designed for engineering teams that need governed AI-assisted workflows, including pilot use in controlled environments. FlowGuard provides the operating discipline to support controlled software delivery standards.

**Key Value Proposition:** Organizations can now use AI for software delivery while maintaining proof, control, and evidence trails — not just generated code.

---

## The Problem

Most AI coding tools optimize for speed and code generation. That's useful, but insufficient for organizations that must answer:

- **Who** requested this change?
- **What** exactly was approved?
- **Which** rules and profiles were active?
- **What** evidence exists for the implementation?
- **Which** controls blocked or allowed the next step?
- **Can** we export the full record for audit, risk, or legal review?

Existing AI tools leave these questions unanswered. The platform closes this gap.

---

## Key Capabilities

### Deterministic Workflow Control

- **3 independent flows** — Ticket (full dev lifecycle), Architecture (ADR creation), Peer review (peer and content-aware review)
- **18 explicit phases** across three flows, starting from a shared READY entry point
- **Phase gates** that require evidence before progression
- **Computed next actions** — the system tells you exactly what is allowed, not guessed
- **Explicit orientation surface** — `/status` provides read-only canonical projections for phase, blockers, evidence, context, and readiness
- **Fail-closed enforcement** — execution blocks when evidence or state is invalid
- **Policy-aware evaluation** — every transition is checked against the active FlowGuard policy

### Governance & Evidence

- **Four policy modes:** Solo (no human gates, fast feedback), Team (human gates), Team-CI (CI-aware auto-approve with safe degradation), Regulated (four-eyes principle enforced)
- **Central policy minimum enforcement:** optional explicit central source (`FLOWGUARD_POLICY_PATH`) constrains hydrate policy resolution; explicit weaker-than-central requests fail closed, repo/default weaker modes are elevated with visible resolution evidence
- **Tech-stack-aware profiles:** Java/Spring Boot, Angular/Nx, TypeScript/Node.js, with auto-detection
- **Evidence completeness matrix** — deterministic per-slot evaluation of all evidence requirements
- **Reason-coded blocking** — every blocker has a specific error code, recovery guidance, and optional quick-fix
- **Regulatory framework mappings:** BSI C5, MaRisk (AT 7.2-7.4, BT 1-5), BAIT (§ 8-14), DORA (Art. 5-8), GoBD (§ 2-8, § 145/146)

### Audit & Evidence

- **Hash-chained audit trail** — SHA-256 linked events, tamper-evident, JSONL append-only
- **Structured event kinds** — transition, tool_call, error, lifecycle, and decision events with typed details
- **Decision receipts** — every successful `/review-decision` emits immutable `decision:DEC-xxx` receipt events
- **Evidence summary generation** — automated 7-check evidence summary from audit trail
- **Four-eyes principle verification** — initiator vs. reviewer identity tracked and enforced in Regulated mode. FlowGuard supports three-tier minimum actor assurance (`best_effort`, `claim_validated`, `idp_verified`) with `minimumActorAssuranceForApproval` policy threshold. Solo, Team, and Team-CI default to `best_effort`; Regulated defaults to `claim_validated`, requiring a valid `FLOWGUARD_ACTOR_CLAIMS_PATH` claim file or stronger IdP-verified identity for approval. IdP verification supports static keys (`mode: static`) and JWKS mode (`mode: jwks`) with exactly one authority (`jwksPath` or HTTPS `jwksUri`), TTL cache, and strict fail-closed behavior (`identityProviderMode: required` blocks mutating decisions; `optional` degrades only on typed IdP errors). JWT verification is implemented with `jose` `jwtVerify` while key authority stays FlowGuard-owned. `/hydrate` resolves actor identity diagnostically, while `/review-decision` enforces the policy snapshot threshold fail-closed. OIDC discovery and stale/last-known-good fallback are not implemented.
- **Policy snapshot** — immutable, hashed copy of active policy frozen at session creation (includes all governance fields: mode, gate behavior, review budgets, self-approval, audit settings, and actor classification)

### Enterprise Integration

- **Host-aware** — TypeScript governance runtime for AI coding hosts; OpenCode is the official primary reference integration and provides the strongest synchronous enforcement path
- **Experimental host packaging** — Claude Code and Codex are experimental integrations using MCP, hooks, and native plugin packaging with hook-gated, platform-limited guarantees; native end-to-end acceptance remains `NOT_VERIFIED`
- **Pipeline-ready** — headless mode via the OpenCode CLI and SDK (`POST /session/:id/command`)
- **Profile auto-detection** — repository signals (pom.xml, angular.json, tsconfig.json) resolve the right profile
- **Extensible** — register custom `FlowGuardProfile` implementations through the public in-process `ProfileRegistry`/`defaultProfileRegistry` API for stack detection and LLM guidance; configuration files do not load code, reason codes, or custom check executors
- **Self-hosted** — runs locally with filesystem-first operation. Optional remote JWKS fetches occur only when `identityProvider.mode = jwks` with `jwksUri`; otherwise runtime behavior is offline.

### Repository Discovery

- **6-collector pipeline** — repo metadata, stack detection, topology analysis, surface detection, bounded code-surface analysis, domain signals — all run in parallel with budget guards
- **Evidence-classified** — every detected item carries `fact`, `derived_signal`, or `hypothesis` classification
- **Database stack facts** — stack detection derives concrete database engines from repo evidence (dependencies, compose images, testcontainers) and surfaces them to session status as compact detected stack items
- **Root-level Python/Rust/Go ecosystem facts** — stack detection derives Python/Rust/Go language/tooling signals from root-level manifest and toolchain evidence (`pyproject.toml`, `.python-version`, `Cargo.toml`, `rust-toolchain*`, `go.mod`, `.golangci.*`) and surfaces them to session status as compact detected stack items
- **Bounded heuristic semantics** — code-surface collector reads a capped subset of source files (hard file/byte/time budgets) to derive endpoint/auth/data/integration hints with confidence and evidence
- **Immutable snapshots** — discovery results and profile resolution are snapshot-frozen per session before state persistence
- **Digest-linked** — session state carries SHA-256 `discoveryDigest` linking it to the exact discovery that produced it
- **Verification command planner** — session state surfaces `verificationCandidates`: repo-native, evidence-backed verification command candidates derived from detected stack + manifests (advisory only, never auto-executed)
- **Verification output contract** — `/plan` requires `## Verification Plan` with Source citation; `/implement` requires `## Verification Evidence` distinguishing Planned from Executed checks; `/review` checks for verificationCandidates vs generic command mismatches
- **Module-scoped stack facts** — nested manifests (`apps/*/`, `packages/*/`, `services/*/`, `crates/*/`) surface as `detectedStack.scopes` without affecting root facts. Ignores `examples/`, `fixtures/`, `docs/`, `scripts/`. Max 20 scopes, 25 items per scope.
- **External docs governance boundary** — version-specific external documentation is advisory Knowledge Packs only (provenance-stamped, non-SSOT, no mandate/schema override, no live-network dependency in mutating flows)

### Archive Hardening

- **Structured manifests** — every archive includes `archive-manifest.json` with session identity, file inventory, per-file digests, and content digest
- **SHA-256 file hash** — `.tar.gz.sha256` sidecar for external integrity verification (fatal on write failure in regulated mode)
- **Regulated archive completion guarantee** — clean regulated completion requires synchronous archive creation + verification success; `regulatedArchiveStatus` tracks lifecycle (`pending` → `verified` or `failed`)
- **9-category verification** — `verifyArchive()` validates manifest presence, file completeness, digest integrity, discovery consistency, state presence, and audit-chain integrity across 31 distinct finding codes (see `src/archive/types.ts`)
- **Redacted export by default** — archive artifacts are export-redacted (`mode=basic`, `includeRaw=false`) while runtime/audit SSOT remains raw internally
- **Receipt export** — archives include `decision-receipts.redacted.v1.json` (and raw receipts only when explicitly opted in)
- **Manifest risk signaling** — manifest records redaction mode, raw inclusion, redacted artifacts, excluded raw artifacts, and `raw_export_enabled` when raw export is opt-in
- **Soft-check design** — missing discovery snapshots warn (not fail-hard) for backward compatibility with pre-discovery sessions

---

## How It Works

### 1. Bootstrap

OpenCode governance starts only through explicit native activation:

```
/start
```

For a fresh authorized start, the existing internal `hydrateWorkflow()` preparation establishes workspace binding (OpenCode session to git worktree via repository fingerprint), runs discovery, resolves the FlowGuard profile, freezes policy and initializes canonical state. The native Start path commits scoped activation and confirms its audit. Policy-authorized autonomous activation uses `StartGovernance`, not prompt text or direct hydrate. Missing prerequisites **block** with a reason code. ACTIVE/ACTIVATING repeats reuse their exact binding; missing or damaged authority is never recreated. `/hydrate` remains an authorized reload, including read-only terminal reload, not activation or restart.

### 2. Governed Command Surface

The installed FlowGuard command catalog (templates plus native callbacks) covers workflow, diagnostics, and operations:

| Command                             | Purpose                                                                                                                       |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `/hydrate`                          | Reload an authorized session; no activation, restart or repair of missing authority                                           |
| `/status`                           | Show current phase, blockers, evidence, context, and readiness projections                                                    |
| `/finish`                           | Read-only Finish Card: overall readiness, evidence, and non-normative next-action guidance before export/PR/archive           |
| `/help`                             | Read-only context-sensitive guidance for the current workflow situation                                                       |
| `/commands`                         | Read-only list of context-relevant commands; `--all` shows the complete reference                                             |
| `/ticket`                           | Record the task description for FlowGuard tracking. Supports external references (Jira, ADO, GitHub) via URLs.                |
| `/plan`                             | Generate implementation plan with independent review. Converged plans display a **Plan Review Card**.                         |
| `/architecture`                     | Submit Architecture Decision Record with independent review. Converged ADRs display an **Architecture Review Card**.          |
| `/review`                           | Generate peer or content-aware review. Completed reviews display a **Review Report Card**.                                    |
| `/review-decision`                  | Record human verdict at User Gates (approve / changes_requested / reject)                                                     |
| `/implement`                        | Execute implementation, record evidence, run review loop                                                                      |
| `/export`                           | Materialize the required verifiable export; the workflow reaches COMPLETE only after export evidence is persisted             |
| `/resolve-implementation-challenge` | Record advisory evidence addressing an implementation review challenge                                                        |
| `/override-approve`                 | Accept an exhausted review gate with an explicit, recorded governance override                                                |
| `/reconcile-mutation-episode`       | Resolve a host mutation episode whose outcome can never be observed; forces a fresh worktree recapture                        |
| `/validate`                         | Record validation checks (test quality, rollback safety); validation runs automatically (compatibility surface)               |
| `/continue`                         | Read-only routing: report the canonical next action without executing checks, reviews or transitions                          |
| `/check`                            | Native ACTIVE-root check/review turn with explicit scope, build-agent execution and scope/agent cleanup; not a VALIDATE alias |
| `/abort`                            | Emergency session termination                                                                                                 |
| `/archive`                          | Archive a completed session as `.tar.gz`                                                                                      |

Product commands (`/start`, `/task`, `/approve`, `/request-changes`, `/reject`, `/why`) provide user-facing entry points to canonical activation, decision and tool operations. `/check` is the native scoped operation listed above, not a tool alias. Review cards (Plan, Architecture, Review Report) are derived presentation artifacts injected into tool responses — `session-state.json` remains the SSOT.

Mutating commands retain their phase, evidence and policy guards. Read-only commands
report state without performing transitions; native `/check` admission belongs to
its ACTIVE-root callback, not to the catalogue's machine-command projection.

### 3. Phase Workflow

The platform offers **three independent flows** starting from a shared READY entry point:

```mermaid
flowchart LR
    START[Explicit /start or authorized StartGovernance] --> READY
    READY --> TICKET
    READY --> ARCH[ARCHITECTURE]
    READY --> PEER_REVIEW

    TICKET --> PLAN --> PLAN_REV[PLAN_REVIEW] --> VAL[VALIDATION] --> IMPL[IMPLEMENTATION] --> IMPL_VAL[IMPL_VALIDATION] --> IMPL_REV[IMPL_REVIEW] --> EVID_REV[EVIDENCE_REVIEW] --> EXPORT_READY --> COMPLETE

    ARCH --> ARCH_REV[ARCH_REVIEW] --> ARCH_COMPLETE

    PEER_REVIEW --> PEER_REVIEW_COMPLETE
```

**Ticket Flow:** `READY → TICKET → PLAN → PLAN_REVIEW → VALIDATION → IMPLEMENTATION → IMPL_VALIDATION → IMPL_REVIEW → EVIDENCE_REVIEW → EXPORT_READY → COMPLETE`
**Architecture Flow:** `READY → ARCHITECTURE → ARCH_REVIEW → ARCH_COMPLETE`
**Peer review flow:** `READY → PEER_REVIEW → PEER_REVIEW_COMPLETE`

**User Gates** (human decision required): PLAN_REVIEW, EVIDENCE_REVIEW, ARCH_REVIEW.

**Independent Review Loops** (subagent-driven, mandatory): three reviewable
obligation types — `plan`, `architecture`, `implement` — share one orchestration
pipeline, one ReviewFindings schema, and one fail-closed strict-enforcement model
(F12 + F13 + P1.3). Each loop runs up to its `reviewBudget` entry with
digest-stop convergence:

- **PLAN phase** — plan review loop (`obligationType: 'plan'`)
- **ARCHITECTURE phase** — ADR review loop (`obligationType: 'architecture'`)
  with ADR-specific criteria (Context completeness, Decision concreteness,
  Consequences honesty, MADR structure)
- **IMPL_REVIEW phase** — implementation review loop (`obligationType: 'implement'`)

The parent follows the returned `reviewInvocation` using OpenCode V2's native
`subagent` tool. FlowGuard deterministically authorizes the exact pending
obligation/attempt before dispatch, binds the actual host-created
`flowguard-reviewer` child and injects the frozen canonical prompt. It does not
create a hidden SDK reviewer child. After normal completion, an exclusive
same-child, tool-free JSON serialization window is validated before generation-6
invocation/evidence can bind to the obligation. Native model/variant selection is
preserved; no forced structured-output tool substitutes for evidence validation.
Self-review is **never** accepted as review evidence in the current release;
strict orchestration failures BLOCK fail-closed.

Author and reviewer artifacts are stored separately (append-only). Native
`execute.before`/`execute.after` hooks, plus reviewer context/model boundaries and
canonical evidence guards, enforce identity, prompt and findings checks:

- **L1** (`SUBAGENT_REVIEW_NOT_INVOKED`) — binary gate: subagent must have been called
- **L2** (`SUBAGENT_SESSION_MISMATCH`) — `reviewedBy.sessionId` matches actual subagent session
- **Dispatch prompt integrity** — the frozen canonical prompt and actual child binding are validated before release; provenance failure blocks with `REVIEW_TASK_EXECUTION_PROVENANCE_UNAVAILABLE`
- **L4** (`SUBAGENT_FINDINGS_VERDICT_MISMATCH`, `SUBAGENT_FINDINGS_ISSUES_MISMATCH`) — findings integrity

Each subagent call satisfies exactly one pending review obligation; the three
loop types each require their own subagent invocations. The reviewer's third
verdict `unable_to_review` consumes the obligation and BLOCKS via
`SUBAGENT_UNABLE_TO_REVIEW` (P1.3) instead of fabricating an `approve` or
`changes_requested`. See [docs/independent-review.md](./docs/independent-review.md).

**Backward Transitions**:

- `changes_requested` at PLAN_REVIEW -> back to PLAN
- `reject` at PLAN_REVIEW or EVIDENCE_REVIEW -> terminal `REJECTED`
- `changes_requested` at EVIDENCE_REVIEW -> back to IMPLEMENTATION
- `CHECK_FAILED` at VALIDATION -> back to PLAN (plan must be revised and re-approved)
- `changes_requested` at ARCH_REVIEW -> back to ARCHITECTURE
- `reject` at ARCH_REVIEW -> terminal `REJECTED`

**Every phase transition requires evidence.** The system computes whether progression is allowed.

### 4. Canonical State Model

The FlowGuard runtime maintains **canonical state** — a single JSON document, atomically persisted, Zod-validated on every write. It answers:

- Current phase and next allowed action
- Active profile and its rule content
- Evidence chain (ticket, plan with version history, validation results, implementation, review decisions)
- Policy snapshot (which rules governed this session, with a canonical SHA-256 digest for integrity comparison against a trusted reference)
- Gate status and blockers (if any)

In controlled environments, "the system should probably continue" is not acceptable. The platform says either:

- **This is the next allowed action**, or
- **Execution is blocked, with a concrete reason and recovery guidance**

### 5. Pure State Machine

The FlowGuard core is a **pure, deterministic state machine**:

- **Topology**: Immutable transition table (`Phase x Event -> Phase`)
- **Guards**: Pure predicate functions (`(state) -> boolean`), first-match-wins evaluation
- **Evaluator**: Pure function (`(state, policy?) -> EvalResult`), no side effects
- **Commands**: Static admissibility map (`isCommandAllowed(phase, command)`)
- **Rails**: Thin orchestrators — validate, mutate state, evaluate, auto-advance. No I/O.

All side effects (persistence, git, LLM calls) live in the adapter layer, injected via executor interfaces.

---

## Deployment Profiles

### Solo

For individual engineers who want structured execution and complete work records without human approval gates. All gates auto-approve. Opt-in: choose `solo` explicitly (the built-in default is Team).

### Team

For engineering teams needing repeatable planning, review visibility, and shared execution discipline. Human gates active, self-approval allowed. **Default mode** (fail-closed: a session with no explicit mode is human-gated).

### Team-CI

For CI/CD pipelines that require explicit automation semantics. Auto-approve is active only when CI context is detected; otherwise behavior degrades safely to Team (human-gated) with explicit reason `ci_context_missing`.

### Regulated

For organizations requiring controlled approvals, auditable decisions, retained evidence, and **four-eyes principle enforcement** (reviewer must differ from session initiator). Fail-closed on any ambiguity.

---

## Technology

### Architecture

| Property             | Value                                                                                                    |
| -------------------- | -------------------------------------------------------------------------------------------------------- |
| **Language**         | TypeScript (100%, zero-bridge)                                                                           |
| **Runtime**          | Host-aware runtime — OpenCode synchronous plugin; Claude Code/Codex via MCP, hooks, and native packaging |
| **State Validation** | Zod schemas, validated on every write                                                                    |
| **Audit Integrity**  | SHA-256 hash chain, JSONL append-only                                                                    |
| **Module System**    | ES2022 modules, NodeNext resolution (`module` + `moduleResolution`)                                      |
| **Package**          | `@flowguard/core` (distributed via GitHub Releases as pre-built proprietary artifact)                    |

### Layer Architecture

| Layer                      | Responsibility                                                                                                                                           | Files                                                                           |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **1. State Model**         | Zod schemas for all evidence types, phases, events                                                                                                       | `state/evidence.ts`, `state/schema.ts`                                          |
| **2. Machine**             | Pure transition table, guards, evaluator                                                                                                                 | `machine/topology.ts`, `guards.ts`, `commands.ts`, `evaluate.ts`                |
| **3. Rails**               | Thin orchestrators for each command                                                                                                                      | `rails/hydrate.ts`, `ticket.ts`, `plan.ts`, etc. (10 files)                     |
| **4. Adapters**            | I/O boundary (filesystem, git, workspace registry, host context)                                                                                         | `adapters/persistence.ts`, `workspace.ts`, `git.ts`, `binding.ts`, `context.ts` |
| **5. Config**              | Extension points, per-worktree config schema                                                                                                             | `config/policy.ts`, `profile.ts`, `reasons.ts`, `flowguard-config.ts`           |
| **6. Logging**             | Structured logging (logger interface + factories)                                                                                                        | `logging/logger.ts`                                                             |
| **7. Audit**               | Hash chain, query, summary, completeness matrix                                                                                                          | `audit/types.ts`, `integrity.ts`, `query.ts`, `summary.ts`, `completeness.ts`   |
| **8. Discovery**           | Repo discovery (6 collectors + orchestrator + Zod types)                                                                                                 | `discovery/collectors/*.ts`, `discovery/orchestrator.ts`, `discovery/types.ts`  |
| **9. Archive**             | Archive manifest types and verification schemas; verification implementation in the adapter layer                                                        | `archive/types.ts`, `adapters/workspace/archive-*.ts`                           |
| **10. Integration**        | Host integration surfaces, including OpenCode custom tools + plugin (thin wrappers)                                                                      | `integration/tools.ts`, `plugin.ts`, `index.ts`                                 |
| **11. CLI**                | Installer (install/uninstall/doctor)                                                                                                                     | `cli/install.ts`, `cli/templates.ts`                                            |
| **12. CLI (experimental)** | Headless wrappers: `flowguard run`, `flowguard serve` — for non-interactive CI/CD use. Not for production; use `opencode run`/`opencode serve` directly. | `cli/run.ts`                                                                    |

Dependencies flow **inward**: `cli` and `integration` compose `rails`, `adapters`, `machine`, and `state`; `rails` orchestrates `machine`; `machine` reads and writes `state`. Discovery and Archive are peer layers used by Adapters and Integration. Logging is a cross-cutting utility. The exact allowed directions are owned by `MODULE_DEPENDENCY_POLICY` (`src/architecture/support/module-dependency-policy.ts`); no circular dependencies exist.

### Distribution Model

FlowGuard uses **Option A1: Pre-built proprietary GitHub Release distribution** with installer-managed local runtime materialization.

1. **`flowguard-core-{version}.tgz`** — Pre-built npm pack output containing all business logic. Downloaded by operator from GitHub Releases (tag-driven publication; Releases page can be empty before first published tag).
2. **Local vendor materialization** — Installer materializes the release artifact into the local `vendor/` path and writes a `file:`-based dependency for offline resolution.
3. **Offline-capable by default** — All dependencies resolve locally. Air-gapped operation is supported when network-dependent features such as `/review url=...`, remote `jwksUri`, and Claude Code HTTP hook mode are not configured or invoked.
4. **Upgrade path** — Download and verify the new release, then reinstall from the target repository root via `npx --package ./flowguard-core-{new-version}.tgz flowguard install --host <host> --install-scope <repo|global> --core-tarball ./flowguard-core-{new-version}.tgz --checksums-file ./checksums.sha256 --force`.
5. **Headless operation** — `flowguard run` and `flowguard serve` are experimental wrappers. In non-interactive execution, missing safety-critical input returns explicit `BLOCKED` outcomes (no follow-up question loop). For production, use OpenCode directly (`opencode run`, `opencode serve`).

### OpenCode Integration

- **Native integration tools** (`src/integration/tools/`) — exposed through V2 plugin registrations, not a second file-based tool discovery path. The canonical list lives in `src/integration/tool-names.ts`; see `docs/mcp-tool-surface.md` for the separately scoped MCP surface.
- **Installed command definitions** — canonical metadata in `src/integration/installed-commands.ts`, with Markdown templates from `src/templates/commands/` and native callbacks for activation/decisions. Native commands are not installed as prompt aliases. Counts are generated in `docs/_inventory.generated.md`.
- **Review agent** (`.opencode/agents/flowguard-reviewer.md`) — visible native subagent for independent review. Its installed body is rendered from `src/templates/mandates.ts`; there is no static source asset of this name.
- **Audit plugin** (`src/integration/plugin.ts`) — native `Plugin.define` entrypoint and event recording through `execute.after` and canonical audit paths.
- **Managed mandates** — rendered from `src/templates/mandates.ts` and injected only into the verified ACTIVE scope; installation and INACTIVE sessions receive no governance mandates.
- **Profile Rules** — tech-stack-specific guidance delivered via tool returns, not file-based instructions

These are source architecture claims, not full installed-host certification.
CLI candidate parity, ACTIVE/reviewer acceptance and Desktop acceptance remain
separate evidence scopes. V2 documentation-drift coverage is **NOT_VERIFIED**;
the retained V1 host/docs baseline is historical only. Unsupported old FlowGuard
configuration keys now fail explicitly; see
[manual recovery](docs/configuration.md#breaking-change-manual-configuration-recovery).

---

## Intended Use Cases

### Engineering teams adopting AI-assisted development

Adds structured phases, evidence gates, and audit trails to AI-assisted workflows. Useful when teams need to track what was planned, approved, and implemented rather than relying on unstructured chat history.

### Organizations with audit or compliance requirements

Provides hash-chained audit trails, four-eyes enforcement in regulated mode, explicit approval gates, and exportable session archives. These are building blocks for compliance workflows — they do not constitute compliance certification by themselves.

### Platform teams standardizing AI tool usage

Offers a policy-bound execution model with configurable deployment profiles (Solo, Team, Regulated). Profiles can be selected per-repository via auto-detection or explicit configuration.

---

## What We Are Not

- **Not** a replacement for source control, CI system, or ticket system
- **Not** a legal or compliance certification product by itself
- **Not** a generic chatbot front-end
- **Not** a promise that all AI-generated code is automatically correct
- **Not** tied to any specific LLM — works with Claude, GPT, Gemini, and any future model

The value is the **governed operating model around AI-assisted engineering**, not autonomous software delivery without oversight.

---

## Security Principles

### Repository Content Is Data, Not Authority

Repository files can inform FlowGuard rules, but they do not silently authorize behavior. **Policy authority comes from the FlowGuard runtime**, not from repo content.

### Fail-Closed by Default

Critical boundaries validate and fail closed:

- Missing evidence -> blocks progress
- Invalid state -> blocks progress
- Tampered audit artifacts -> blocks verification
- Ambiguous resolution -> fails rather than best-effort
- Unknown phase/event combination -> blocks (no silent fallthrough)

### Reason-Coded Blocking

When the platform cannot proceed, it emits explicit blocked outcomes with specific codes:

- `COMMAND_NOT_ALLOWED` — command not valid in current phase
- `MISSING_SESSION_ID` — no session context available
- `FOUR_EYES_ACTOR_MATCH` — regulated approve reviewer matches initiator
- `REGULATED_ACTOR_UNKNOWN` — regulated approve actor identity is unknown
- `DECISION_IDENTITY_REQUIRED` — regulated approve identity is missing
- `VALIDATION_INCOMPLETE` — not all checks passed
- `EMPTY_PLAN` — plan text is empty
- And 30+ more reason codes with recovery guidance

This gives operators and compliance stakeholders a concrete vocabulary for system behavior.

---

## Limitations and Caveats

- **Not a compliance certification.** FlowGuard provides building blocks for auditable workflows (hash chains, evidence gates, four-eyes enforcement). It does not certify compliance with any specific standard (MaRisk, BAIT, DORA, GoBD, BSI C5, SOC 2, ISO 27001, etc.). Organizations must assess whether FlowGuard's controls satisfy their specific requirements. FlowGuard supports compliance programs — it does not replace them.
- **LLM output quality is outside FlowGuard's scope.** FlowGuard governs the workflow around AI-assisted development. It does not validate, verify, or guarantee the correctness of LLM-generated code.
- **Workspace-local by design.** Sessions are bound to a filesystem workspace and individual OpenCode session. Enterprise multi-user coordination happens through customer-managed repositories, shared policy files, CI pipelines, and audit export. No built-in multi-user server deployment.
- **Host-aware.** FlowGuard runs within AI coding tools. OpenCode is the official primary reference integration and provides the strongest synchronous enforcement path. Claude Code and Codex are experimental integrations using MCP, hooks, and native packaging with hook-gated, platform-limited guarantees; native end-to-end acceptance remains `NOT_VERIFIED`. FlowGuard does not run standalone.
- **No pipeline orchestration.** FlowGuard provides CI-aware policy behavior (`team-ci`) but does not include pipeline orchestration, job management, or hosted control-plane services. Integration with external CI systems is via headless mode.
- **Archive verification is local.** Archive integrity checks (`verifyArchive()`) run locally. Release package provenance is separately attested via GitHub Release signatures, but session verification remains local.
- **Central policy distribution is baseline-only.** FlowGuard supports explicit central policy minimum enforcement via `FLOWGUARD_POLICY_PATH`, but it is not a full enterprise policy control plane (no admin UI, remote server, RBAC, or fleet management). See `docs/enterprise-readiness.md` and `docs/admin-model.md`.
- **Profile auto-detection is heuristic.** Tech-stack detection uses repository signals (pom.xml, package.json, etc.) and may misclassify non-standard layouts. Code-surface analysis adds bounded heuristics with confidence scores, not semantic truth. For deterministic behavior, explicit profile configuration is available.

---

## Product Facts

- **Version:** 2.0.0-tp.5 – Technical Preview
- **Current Technical Preview:** 2.0.0-tp.5 (prepared from `develop`; publication follows the protected tag workflow)
- **Previous Published Technical Preview:** 2.0.0-tp.3 (2026-11-26; historical, not recommended for new installations or rollback)
- **Language:** TypeScript (100%, zero-bridge architecture)
- **Distribution:** Pre-built proprietary release artifact (`flowguard-core-{version}.tgz`) via GitHub Releases
- **Release Integrity:** SHA-256 checksums + CycloneDX SBOM + GitHub provenance attestation
- **Phase Count:** 18 explicit workflow phases across 3 flows
- **Workflow Commands:** 13 Machine Commands (hydrate, ticket, plan, continue, implement, resolve-implementation-challenge, review-decision, override-approve, validate, review, architecture, export, abort) plus operational tools (status, archive) and 7 product aliases. See `src/integration/installed-commands.ts` for the full 27-definition registry.
- **CLI Commands:** 6 (install, uninstall, doctor, run, serve, inspect)
- **Operational Tools:** 2 user-facing read/export tools (`flowguard_status`, `flowguard_archive`)
- **Custom Tools:** 20 Integration Tool definitions, 18 MCP tools (see `src/integration/tools/index.ts`, `src/mcp-server/server.ts`)
- **Audit Events:** 5 structured kinds (transition, tool_call, error, lifecycle, decision)
- **Actor Assurance:** Three-tier source-labeled attribution (source labels `env` / `git` / `claim` / `oidc` / `unknown`; assurance tiers `best_effort` / `claim_validated` / `idp_verified`), immutable per session; Solo, Team, and Team-CI default to `best_effort`, while Regulated defaults to `claim_validated`; enforcement at `/review-decision` only (Option B), `/hydrate` is diagnostic. The `oidc` source label is historical — it covers any IdP-verified actor (static-key or JWKS-backed); no OIDC discovery is implemented.
- **Review Budgets:** `plan: 3`, `architecture: 3`, `implementation: 3` in every policy preset
- **Policy Modes:** 4 (Solo, Team [default], Team-CI, Regulated)
- **Central Policy Source:** Optional explicit central minimum via `FLOWGUARD_POLICY_PATH` (file-based, fail-closed when configured)
- **Built-in Profiles:** 4 (`baseline`, `typescript`, `backend-java`, `frontend-angular` — IDs as declared in `src/config/profile.ts`)
- **Discovery Collectors:** 6 (repo-metadata, stack-detection, topology, surface-detection, code-surface-analysis, domain-signals)
- **Archive Verification:** Enumerated finding codes in `src/archive/types.ts`; emitted by `verifyArchive()` in `src/adapters/workspace/archive-verify-chain.ts`
- **Reason Codes:** 30+ with recovery guidance (canonical registry in `src/config/reasons.ts` and `src/config/reasons-*.ts`)
- **Evidence Types:** Zod-validated schemas across `src/state/evidence-*.ts` plus discovery schemas under `src/discovery/` and `src/state/discovery-schemas.ts`
- **Framework Mappings:** 5 (BSI C5, MaRisk, BAIT, DORA, GoBD)
- **Test Coverage:** Unit project enforces 80% (branches/lines/functions/statements); integration project enforces 70% (see `vitest.config.ts`)
- **Mutation Testing:** StrykerJS (v9.6.1) on 116 security-critical files spanning adapters, audit, config, hooks, identity, integration (incl. review enforcement and orchestrator), machine, and rails; CI enforces an 80% break threshold (see `stryker.conf.json`)
- **API Reference:** TypeDoc-generated at [koeppben23.github.io/governed-runtime](https://koeppben23.github.io/governed-runtime/) (GitHub Pages)
- **Self-Hosted:** Runs locally — offline-capable / local-first by default; network-dependent features (remote JWKS, `/review url=...`, TSA timestamping) are opt-in and documented

---

## In One Sentence

The AI Engineering FlowGuard Platform makes AI-assisted software delivery usable in regulated and control-heavy environments by adding deterministic workflow control, explicit approvals, and tamper-evident evidence trails.

---

**Version:** 2.0.0-tp.5
_Architecture: TypeScript, host-aware, OpenCode synchronous path, Zero-Bridge_
_Distribution: Pre-built proprietary artifact (GitHub Releases)_
_Last Updated: 2026-04-27_
