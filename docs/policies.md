# Policies

FlowGuard supports four policy modes that determine the level of enforcement.
The built-in default is **Team** (human-gated, fail-closed): a session with no
explicit mode and no configured `policy.defaultMode` requires a human decision
at the review gates. Choose `solo` or `team-ci` explicitly for auto-approve.

**V2 migration parity:** these existing policy-dependent automatic and human
paths must be preserved. [ADR-010](./decisions/010-host-neutral-opt-in-governance.md#explicit-parity-and-autonomous-activation-amendment-2026-11-02)
requires interactive and authorized autonomous activation; it does not introduce
a human gate for every start, change the default mode, or authorize a caller to
select weaker policy. Actual human decisions retain their source checks where
required. Independent AI review remains fully automatable with unchanged evidence
and release guarantees and only existing policy exceptions. No new exception
may bypass Finding 6. Neither V2 activation path is accepted by this specification
update; product/installed verification is still required.

## Policy Modes

| Mode      | Human Gates | Four-Eyes    | Self-Approval   |
| --------- | ----------- | ------------ | --------------- |
| Solo      | 0           | No           | Allowed         |
| Team      | 3           | No           | Allowed         |
| Team-CI   | 0 (CI only) | No           | Allowed         |
| Regulated | 3           | **Required** | **Not Allowed** |

## Solo Mode

Opt-in mode for personal projects (choose `solo` explicitly; the built-in default is Team).

**Characteristics:**

- No mandatory human gates (all gates auto-approve)
- AI drives the entire workflow
- Self-approval allowed
- 2 plan / 1 impl review iterations; reviewer invocation preferred (host Task or SDK/manual evidence)
- No audit chain hash

**When to use:**

- Personal projects
- Prototypes
- Exploratory work

## Team Mode

For team projects with optional human oversight.

**Characteristics:**

- 3 mandatory human gates (PLAN_REVIEW, EVIDENCE_REVIEW, ARCH_REVIEW)
- Four-eyes not enforced (the approver may be the session initiator)
- Self-approval allowed
- 3 plan / 3 impl review iterations; reviewer invocation required (host Task)
- Hash chain enabled

Note: `IMPL_REVIEW` is **not** a human gate. It is an independent-review gate that
auto-advances on subagent verdict convergence (see `docs/independent-review.md`).

## Team-CI Mode

For CI/CD pipelines that should auto-advance user gates.

**Characteristics:**

- Auto-approve behavior at user gates when CI context is present
- Full audit trail and hash chain
- Same iteration limits as Team mode

**Fail-safe degradation:**

- If CI context is missing or unclear, `team-ci` degrades to `team`
- Reason code: `ci_context_missing`
- Effective behavior becomes human-gated (no silent auto-approve)

**When to use:**

- Team projects
- Shared codebases
- When review documentation is desired

## Regulated Mode

For compliance-required environments (banks, healthcare, etc.).

**Characteristics:**

- 3 mandatory human gates (PLAN_REVIEW, EVIDENCE_REVIEW, ARCH_REVIEW)
- Four-eyes **required** — reviewer must differ from initiator
- Self-approval **not allowed**
- Audit trail mandatory
- Hash chain verification (strict mode in archive verification)
- Mandatory independent subagent review for `/plan`, `/architecture`, and `/implement` (fail-closed)

**When to use:**

- Regulated industries
- Compliance requirements
- Audit-ready documentation

## Setting Policy Mode

### Via Command

Activate governance with the native `/start` command and the optional policy
mode:

```text
/start regulated
```

`/start` is the activation path; `/hydrate` only reloads an already authorized
session and is not an activation substitute.

### Via Configuration

In `flowguard.json`:

```json
{
  "policy": {
    "defaultMode": "regulated"
  }
}
```

The selected mode determines all enforcement characteristics in the table above
(human gates, four-eyes, self-approval, audit trail, hash chain, iteration limits,
subagent review). Per-mode overrides via `policy.modes.<mode>.<field>` are **not**
a runtime authority surface in the current release — see
[`configuration.md`](./configuration.md#policymodes). The mode itself is the
configuration unit. To configure stronger actor identity assurance independent of
mode, use `policy.minimumActorAssuranceForApproval` and
`policy.identityProviderMode` (see "Configuring Stronger Assurance" below).

## Review Challenge Policy

New sessions freeze `challenge-policy.v1` into their policy snapshot. Each review
obligation derives coverage from the central effective task class:
`max(runtime minimum, ticket-declared floor, optional escalation)`. TRIVIAL requires
0 challenges, STANDARD 1, and HIGH-RISK 2. A ticket that declares HIGH-RISK
therefore keeps its challenge requirement even if its paths look doc-only. Plan and
architecture obligations require `design_challenge` evidence, implementation
obligations require `implementation_challenge`, and peer review obligations
require `content_challenge` (whose coverage is derived from the reviewed diff, not
the session's task-class claim). The obligation stores the resolved count, kind,
and policy version before reviewer invocation. The required challenges must be
substantively distinct and evidence-bound; a design/content challenge whose
falsification is `contradicted` cannot accompany acceptance.

Absent-`challengePolicy` handling is mode-dependent and fail-closed: a `solo`
snapshot without the field stays legacy-tolerant (enforcement disabled), while
`team`, `team-ci`, and `regulated` fail closed to the canonical
`challenge-policy.v1` matrix so a legacy or stripped snapshot in an enforced mode
cannot silently disable challenge enforcement. A present-but-malformed policy
always normalizes to the canonical matrix.

## Central Policy Minimum

FlowGuard supports an explicit central policy source via `FLOWGUARD_POLICY_PATH`.

- `FLOWGUARD_POLICY_PATH` **unset**: no central override applies.
- `FLOWGUARD_POLICY_PATH` **set**: central policy file is mandatory and validated.
- Invalid/missing/unreadable central policy blocks `/hydrate` fail-closed.

Resolution contract:

- Requested mode = `explicit || repo default || built-in default`
- Central minimum = `minimumMode` from central policy file (`solo`, `team`, or
  `regulated`; `team-ci` is rejected because a CI-conditional mode cannot define
  a floor)
- The minimum is enforced against effective protection dimensions (human gates,
  self-approval, actor assurance, identity-provider mode, validation-evidence
  and discovery-health settings, audit/timestamp integrity, and reduced-ceremony
  permission), not against mode names or a numeric rank.
- Explicit configured mode weaker than the effective central requirements ->
  blocked (`EXPLICIT_WEAKER_THAN_CENTRAL`).
- Persisted repo config weaker than the effective central requirements ->
  blocked (`POLICY_BELOW_CENTRAL_MINIMUM`).
- An implicit built-in default may be raised to the central minimum only when
  the resolved policy after all config overrides still satisfies every central
  requirement; visible resolution reason is recorded.
- Config overrides cannot weaken an explicit or centrally raised policy below
  the central requirements (`POLICY_BELOW_CENTRAL_MINIMUM`).
- Explicit stronger protection -> allowed, source remains `explicit`.
- Existing session snapshots stay immutable; their frozen policy is re-checked
  against the central requirements and blocked if insufficient
  (`EXISTING_POLICY_WEAKER_THAN_CENTRAL`).

Examples for unchanged presets:

| Central minimum | `solo`                | `team`  | `team-ci` in CI | `team-ci` without CI (effective `team`) | `regulated` |
| --------------- | --------------------- | ------- | --------------- | --------------------------------------- | ----------- |
| `solo`          | meet                  | meet    | meet            | meet                                    | meet        |
| `team`          | reject                | meet    | reject          | meet                                    | meet        |
| `regulated`     | reject                | reject  | reject          | reject                                  | meet        |
| `team-ci`       | invalid central floor | invalid | invalid         | invalid                                 | invalid     |

## Policy Comparison

| Setting                                | Solo    | Team    | Team-CI             | Regulated       |
| -------------------------------------- | ------- | ------- | ------------------- | --------------- |
| Human gates                            | 0       | 3       | 0 (CI only; else 3) | 3               |
| Four-eyes required                     | No      | No      | No                  | **Yes**         |
| Self-approval                          | Allowed | Allowed | Allowed             | **Not Allowed** |
| Plan review iterations (max)           | 2       | 3       | 3                   | 3               |
| Impl review iterations (max)           | 1       | 3       | 3                   | 3               |
| Decision actor classification          | system  | human   | system              | human           |
| Audit trail (transitions + tool calls) | **Yes** | **Yes** | **Yes**             | **Yes**         |
| Audit chain hash                       | No      | **Yes** | **Yes**             | **Yes**         |
| Subagent review                        | **Yes** | **Yes** | **Yes**             | **Yes**         |
| Strict review enforcement              | **Yes** | **Yes** | **Yes**             | **Yes**         |

**Human gates list (where applicable):** `PLAN_REVIEW`, `EVIDENCE_REVIEW`,
`ARCH_REVIEW`. `IMPL_REVIEW` is an independent-review gate (subagent-driven), not
a human gate.

**Decision actor classification** (`actorClassification.flowguard_decision`):
how a `/review-decision` is labelled in the audit trail — `human` in team/regulated
(an explicit human decision is expected), `system` in solo/team-ci (gates
auto-approve, so the decision is machine-attributed).

**Subagent review:** Independent subagent review is a mandatory runtime invariant,
not a policy setting. Self-review is never accepted as review evidence; the orchestrator invokes the
`flowguard-reviewer` subagent for `/plan`, `/architecture`, and `/implement` and
fails closed on missing or mismatched evidence (see `docs/independent-review.md`).

## Actor Identity & Assurance

FlowGuard tracks actor identity with a three-tier assurance model. The assurance level determines how strongly the actor's identity has been verified.

### Assurance Tiers

| Tier              | Source      | How Resolved                                                                |
| ----------------- | ----------- | --------------------------------------------------------------------------- |
| `best_effort`     | `env`/`git` | `FLOWGUARD_ACTOR_ID` env var, or git config (`user.name`/`user.email`)      |
| `claim_validated` | `claim`     | `FLOWGUARD_ACTOR_CLAIMS_PATH` — signed claim file, validated at resolution  |
| `idp_verified`    | `oidc`      | `FLOWGUARD_ACTOR_TOKEN_PATH` + configured `identityProvider` — JWT verified |

Assurance is ordinal: `best_effort` (0) < `claim_validated` (1) < `idp_verified` (2).

### Default Behavior

`solo`, `team`, and `team-ci` default to `minimumActorAssuranceForApproval: best_effort`. In those modes, any resolved actor identity — even from environment variables or git config — satisfies the approval threshold.

`regulated` defaults to `minimumActorAssuranceForApproval: claim_validated`. Regulated approvals therefore require either a valid claim file via `FLOWGUARD_ACTOR_CLAIMS_PATH` or stronger `idp_verified` identity. Environment-variable or git-derived `best_effort` identities do not satisfy the default regulated approval threshold.

### Configuring Stronger Assurance

To require verified identity for approvals, set both fields in `flowguard.json`:

```json
{
  "policy": {
    "minimumActorAssuranceForApproval": "idp_verified",
    "identityProviderMode": "required"
  }
}
```

| Config Field                       | Values                                           | Effect                                                         |
| ---------------------------------- | ------------------------------------------------ | -------------------------------------------------------------- |
| `minimumActorAssuranceForApproval` | `best_effort`, `claim_validated`, `idp_verified` | Minimum assurance tier required for `/review-decision approve` |
| `identityProviderMode`             | `optional`, `required`                           | Whether IdP verification is mandatory for actor resolution     |

### Option B: Hydrate Diagnostic, Decision Enforces

Identity policy enforcement follows **Option B** semantics:

- **`/hydrate`** resolves actor identity **best-effort** (without IdP context). Even when `identityProviderMode: required`, hydrate succeeds and creates the session. The policy snapshot records the configured identity requirements.
- **`/review-decision`** resolves actor identity **with full IdP/policy context** from the session's policy snapshot. If the actor's assurance is below the configured `minimumActorAssuranceForApproval` threshold, the decision is **BLOCKED** with `ACTOR_ASSURANCE_INSUFFICIENT`. For the regulated default, set `FLOWGUARD_ACTOR_CLAIMS_PATH` to a valid claim file or configure an identity provider for `idp_verified` approval.
- **If `identityProviderMode: required`** and `resolveActor` cannot verify the actor (no token path, invalid token), the decision is **BLOCKED** with `ACTOR_IDP_MODE_REQUIRED`.

This design separates session creation (diagnostic, always possible) from mutating decisions (enforced, fail-closed).

### Enforcement Flow

```
Config (identityProviderMode, minimumActorAssuranceForApproval)
  → PolicySnapshot (frozen at hydrate)
    → resolvePolicyFromState (reads snapshot, NOT mode defaults)
      → resolveActorForPolicy (resolves actor with IdP context)
        → review-decision rail (ordinal comparison: actor level vs required level)
          → ALLOWED or BLOCKED
```

The enforcement always reads from the persisted **policy snapshot** — not from reconstructed policy mode defaults. This guarantees that the exact policy active at session creation governs all decisions.

**Executable parity.** Every executable `FlowGuardPolicy` field is frozen into `PolicySnapshot` and reconstructed by `resolvePolicyFromSnapshot()`. The snapshot may additionally contain resolution/provenance fields (source, reasons, central-policy metadata); those are never executable policy. Optional executable fields preserve absence as their frozen semantic: the snapshot omits `identityProvider` when it is not configured and reconstruction returns `undefined`. Nested executable policy shapes (`AuditPolicy`, `TimestampAssurancePolicy`, `ChallengePolicy`, `ReviewBudget`, `DiscoveryHealthPolicy`, `ValidationEvidencePolicy`) are authored once as Zod schemas in `src/state/evidence-policy.ts`; `src/config/policy-types.ts` re-exports their inferred types as a deep-readonly, exact-optional projection instead of re-declaring them, so the public policy API remains immutable. Enforcement is structural: compile-time top-level `keyof` coverage (`src/architecture/__tests__/policy-snapshot-parity.test.ts`) plus a strict round-trip contract over all four canonical presets and a maximally-deviating legal policy, reconstructed from the schema-parsed snapshot (`src/config/policy-snapshot.test.ts`).

## Discovery Health Enforcement

FlowGuard can gate mutating tools on the health of persisted Discovery evidence.
The `policy.discoveryHealth` block is a two-axis, fail-closed control that is
frozen into the policy snapshot at hydrate time and surfaced read-only in
`flowguard_status.discoveryHealthGate`.

### Configuration

```json
{
  "policy": {
    "discoveryHealth": {
      "enforcement": "required",
      "onDegraded": "warn",
      "onDrift": "block"
    }
  }
}
```

| Field         | Values                        | Effect                                                                                   |
| ------------- | ----------------------------- | ---------------------------------------------------------------------------------------- |
| `enforcement` | `off`, `advisory`, `required` | Whether the gate blocks mutating tools. `off`/`advisory` never block; `required` blocks. |
| `onDegraded`  | `allow`, `warn`, `block`      | Action when Discovery is available but degraded (failed/partial collectors).             |
| `onDrift`     | `allow`, `warn`, `block`      | Action when persisted Discovery has drifted from the current workspace.                  |

### Per-mode defaults

| Mode        | `enforcement` | `onDegraded` | `onDrift` |
| ----------- | ------------- | ------------ | --------- |
| `solo`      | `off`         | `allow`      | `allow`   |
| `team`      | `off`         | `allow`      | `allow`   |
| `team-ci`   | `required`    | `warn`       | `block`   |
| `regulated` | `required`    | `warn`       | `block`   |

Legacy policy snapshots without a `discoveryHealth` block receive the same
fail-closed, mode-consistent default when loaded.

### Enforcement semantics

- When `enforcement: required`, the gate evaluates at the same seam as risk
  classification before write/edit/apply_patch and after bash mutations.
- Precedence is `unavailable` > `degraded` (under `onDegraded: block`) >
  `drift` (under `onDrift: block`). The corresponding block codes are
  `DISCOVERY_HEALTH_UNAVAILABLE`, `DISCOVERY_HEALTH_DEGRADED`, and
  `DISCOVERY_DRIFT_BLOCKED`.
- Missing or unreadable Discovery is **never** treated as healthy. Absent drift
  evidence is treated as `not_checked` and blocks under `onDrift: block`.
- The gate is **escalate-only** at the tool seam: once blocked it stays blocked
  until reconciled. `flowguard_hydrate` is the **only** authority that may clear
  the gate, by re-reading the persisted `DiscoveryResult` (the SSOT) and running
  a single bounded drift check.
- A `discovery_health:gate_changed` audit event is emitted **once** per material
  gate-status change, from a single audit authority. Both directions are
  auditable: blocking (`to_blocked`), recovery/unblocking (`to_clear`), and a
  changed block reason (`block_reason_changed`). Unchanged re-evaluations emit
  nothing, keeping the audit trail signal-dense.

### Status projections

`flowguard_status` exposes two distinct, read-only views:

- `discoveryHealthGate` — the **persisted, sticky** gate (the last block/clear
  decision written to state). Status never mutates or clears it.
- `discoveryEvidenceGate` — a **recomputed** projection of the live policy
  decision (`pass` | `warn` | `block`) against the current Discovery evidence and
  drift. It carries `source: "computed_from_current_status_projection"` and is
  never persisted. Under `advisory` enforcement, `block` decisions are reported
  as `warn`. Use it to preview the decision a mutating tool would face before the
  next seam evaluation or `/hydrate` reconcile.

### Recovery

If a `required` gate blocks a mutating tool, run `flowguard_hydrate` to refresh
Discovery and reconcile the gate. To opt out of enforcement entirely, set
`policy.discoveryHealth.enforcement` to `advisory` or `off`.

## Validation Evidence Enforcement

FlowGuard can refuse to let the `VALIDATION` phase pass **vacuously** — that is,
with an empty `activeChecks` list and therefore no executed verification evidence.
Without this control, a session with no Discovery-derived verification commands
auto-advances `PLAN_REVIEW → VALIDATION → IMPLEMENTATION` while proving nothing.

The `policy.validationEvidence` block is a fail-closed control frozen into the
policy snapshot at hydrate time and consumed by the single authority
`evaluateValidationEvidence`. It governs **progression admissibility only** — it
never fabricates evidence and never injects fallback commands. The
`verificationCandidates`/`activeChecks` lists remain the sole source of truth for
what may be executed.

### Configuration

```json
{
  "policy": {
    "validationEvidence": {
      "enforcement": "required",
      "allowNoCommands": false
    }
  }
}
```

| Field             | Values                        | Effect                                                                                                         |
| ----------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `enforcement`     | `off`, `advisory`, `required` | Whether an empty `activeChecks` list blocks progression. `off`/`advisory` preserve the legacy vacuous pass.    |
| `allowNoCommands` | `true`, `false`               | The **only** sanctioned opt-out. When `true`, a verified "no verification commands" repo state passes legally. |

Enforcement is effective only when `enforcement: required` **and**
`allowNoCommands: false`. A non-empty `activeChecks` list is always governed by
ordinary check pass/fail evaluation and is never blocked by this control.

### Per-mode defaults

| Mode        | `enforcement` | `allowNoCommands` |
| ----------- | ------------- | ----------------- |
| `solo`      | `off`         | `false`           |
| `team`      | `off`         | `false`           |
| `team-ci`   | `required`    | `false`           |
| `regulated` | `required`    | `false`           |

Legacy policy snapshots without a `validationEvidence` block receive the same
fail-closed, mode-consistent default when loaded.

> **Behavior change (#400):** Under `team-ci` and `regulated`, a `VALIDATION`
> phase with **no active checks** now **blocks** instead of silently passing.
> Sessions that previously relied on the vacuous pass must either expose
> Discovery-derived verification commands or explicitly opt out with
> `validationEvidence.allowNoCommands: true`.

### Enforcement semantics

When `enforcement: required`, `allowNoCommands: false`, and `activeChecks` is
empty, the authority distinguishes two cases based on whether Discovery is
trustworthy enough to assert that "no commands" is a true repository property:

- **`VALIDATION_EVIDENCE_REQUIRED`** — Discovery is trustworthy (persisted
  Discovery summary and digest present, `discoveryHealth` enforcement is
  `required`, the health gate is `clear`, and the last drift assessment is
  `clean`). The empty list is a verified repo property and policy forbids the
  vacuous pass.
- **`VALIDATION_EVIDENCE_UNVERIFIED`** — Discovery is **not** trustworthy, so the
  runtime cannot prove the empty list is real. Rather than assert false
  certainty, it blocks fail-closed and marks the outcome `NOT_VERIFIED`.

Both codes are surfaced by `flowguard_run_check` (empty-check seam),
`/continue` (which refuses to auto-advance past `VALIDATION`), and
`flowguard_status` next-action guidance, which directs the operator to
`/hydrate` and `/status`.

### Recovery

Expose Discovery-derived verification commands (so `activeChecks` is non-empty),
or, if the repository legitimately has no verification commands, opt out
explicitly by setting `policy.validationEvidence.allowNoCommands` to `true`.
To disable the control entirely, set `policy.validationEvidence.enforcement` to
`advisory` or `off`.
