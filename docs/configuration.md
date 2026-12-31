# Configuration

FlowGuard supports per-repository configuration via `flowguard.json`.

## Autonomous governance activation (OpenCode V2)

Autonomous activation is disabled by default. In `.opencode/flowguard.json`:

```json
{
  "schemaVersion": "v1",
  "governance": {
    "autonomousActivation": {
      "enabled": false,
      "minimumActorAssurance": "idp_verified"
    }
  }
}
```

Enabling this permission does not activate any session. An automation client must
explicitly call `flowguard-governance.StartGovernance` through OpenCode's plugin
RPC, with `sessionID`, canonical `worktreeRoot`, and the expected frozen
`policyDigest` (the canonical policy snapshot hash). `policyMode` is optional;
its resolution is identical to `/start`, including central-policy constraints.
The typed contract is exported from `@flowguard/core/integration/governance-rpc`.
An existing workflow's digest is its `policySnapshot.hash`; fresh workflows use
the same read-only `resolveHydratePolicy` resolution as hydration and the
canonical policy-snapshot freezer. A foreign digest is rejected, never replaced
with the server's choice.

The server resolves the actor using the existing policy-aware actor authority;
requests cannot supply an actor, assurance or decision source. The canonical
assurance ordering applies (`best_effort`, `claim_validated`, `idp_verified`).
Lowering the minimum is an explicit deployment choice, not a default fallback.
The permission is read again for repeat/recovery requests; disabling it prevents
further autonomous starts/repairs, without implicitly ending an ACTIVE session.
Interactive `/start` remains available to repair a committed activation audit.

The actor is the server identity, not an authenticated identity of the individual
RPC caller. On shared instances, separately control which clients may reach this
operation. Per-caller permissions require an additional identity binding; see
the [trust boundary](./trust-boundaries.md).

Only a root session in the addressed host location may start. Child sessions,
wrong worktrees/policies, disabled permission and insufficient assurance return
`{ kind: "blocked", code, reason }` before hydration. Successful responses contain
`kind: "activated" | "already_active"` and `activationId`, after the shared
activation audit and durable confirmation. Repeat and concurrent interactive
starts do not create another activation. Audit/confirmation failure blocks
runtime admission until the explicit operation is retried. Installation,
hydration, ordinary prompts and workflow state alone still never activate
governance. This operation grants no approval or review exemption.

## Approval decisions (OpenCode V2)

`/approve [rationale]` and `/override-approve <non-empty rationale>` are native
commands, as are `/request-changes`, `/reject` and `/review-decision <verdict>
[rationale]`. They run the same canonical decision tool and rails, without a
model turn or a prompt-derived permission. The operation is scoped to its exact
session, worktree, frozen policy, activation generation, current state and
rationale. No pending approval is cached for a later model tool call.

The **frozen policy snapshot**, not activation source or live config, decides
whether `flowguard_decision` can run autonomously. At a human-gated policy it
requires an explicit `host_command` operation; autonomous activation does not
provide one. Where the policy permits automation, an explicit model tool decision
remains possible and is recorded as `autonomous`. Both paths enforce the existing
actor assurance, four-eyes, reviewed-subject/evidence and override rules. An
exhausted review requires the explicit override verdict and a durable rationale;
an ordinary approval never silently becomes an override.

`host_command` records the channel, not verified human origin. OpenCode exposes
the same callback to UI/SDK callers; the server actor is not independently bound
to each caller. Apply the host access-control trust boundary described above.
The decision and its bound receipt commit together through the existing audit
outbox. Audit-write failure is surfaced; reconciliation preserves the original
decision rather than approving the subject again. Status-report failures after
a confirmed decision do not undo the committed outcome.

## Reviewer capacity recovery and EndGovernance

`/recover-capacity` is a native operator command. It releases a persisted
terminal reviewer closure lock (for example step-budget or output truncation). The command verifies the exact blocked
obligation, stale attempt and `outcome_unknown` dispatch, and refuses to release a
lock when a reviewer dispatch is still authorized, an attempt is still bound, or
the closure is `REVIEWER_EXECUTION_OUTCOME_UNKNOWN` (use the typed
`reviewRecovery: "retry_transport"` path instead). The obligation remains blocked;
a new explicit review command must mint the fresh review. The release and its
audit intent commit in one review-assurance write, and the command reconciles the
audit before reporting success.

`/end-governance` is a native operator command, not `/finish` or `/abort`. It ends
the root activation through the canonical `ACTIVE → ENDING → INACTIVE` journal
under one new `host_command` decision. It requires a terminal workflow (or
`READY`), no pending system work, no unresolved workflow error, no active capacity
lock, no authorized reviewer dispatch or bound attempt, no unresolved host
mutation episode, and no unreconciled audit operation. An interrupted `ENDING`
revision is completed under its existing decision and actor. After the successful
inactive commit, the command appends `governance:ended`; a failed audit is
reported as durably INACTIVE with an unconfirmed End audit, and repeating the
command reconciles it. Neither command proves verified human origin; both record
the `host_command` channel and the canonically resolved actor.

## ACTIVE-session mandates and `/check`

While a session is verified ACTIVE, the native context hook injects the canonical
phase-aware FlowGuard mandates into each non-reviewer model request. No mandate
text is injected for INACTIVE/absent authority or into the frozen reviewer child
context. The injected system part is marked `source: flowguard-mandates`; a
request that already carries that source is not duplicated. Injection reads the
current root workflow state and fails closed if that state disappears.

`/check` is a native command. Its explicit callback installs the `check` scope,
clears any rework continuation latch, switches to the `build` agent for the
synthetic check turn (restoring the prior agent afterwards), and clears the scope
when that turn reaches idle. The same model/tool loop then uses the canonical
`flowguard_status`, `flowguard_run_check` and implementation-review tools; the
scope prevents unrelated workflow/host mutations between the check result and the
next explicit command. `/validate` remains unchanged.

## Config File Location

### Repository-specific risk surfaces

Repository policy can add specific authority surfaces with `policy.riskTriggerPaths`:

```json
{
  "schemaVersion": "v1",
  "policy": {
    "riskTriggerPaths": [
      { "trigger": "state_integrity", "pattern": "src/main/java/store/**" },
      { "trigger": "identity_boundary", "pattern": "app/auth/**" }
    ]
  }
}
```

Mappings are additive, frozen at hydration and hash-bound with the executable
policy. `*` matches within a segment; `**` matches zero or more whole segments.
Absolute paths, parent traversal, backslashes and unknown triggers are rejected.
Every matching specific trigger also imposes the `HIGH-RISK` minimum class.
Map the actual state, audit, identity, approval, policy or command authority;
never map an entire language source tree to an unrelated authority. Build and CI
manifests for Java, Python and Go have conservative built-in distribution rules.

```
~/.config/opencode/flowguard.json              # Global (fallback)
{worktree}/.opencode/flowguard.json            # Repo-scoped (takes priority)
```

For the configurable `/archive` export, the global config acts as an
administrator ceiling over the repo config instead of a fallback: see
[Archive export redaction](#archive-export-redaction).

## Configuration Schema

```json
{
  "schemaVersion": "v1"
}
```

With no policy override, FlowGuard resolves the built-in `team` mode (human-gated).

## Settings Reference

### schemaVersion

**Type:** `string` (literal: `"v1"`)
**Required:** Yes

### logging.level

**Type:** `enum`
**Values:** `debug`, `info`, `warn`, `error`, `silent`
**Default:** `info`

Controls verbosity of FlowGuard logging. Messages below the configured level are suppressed. `debug` emits all messages; `silent` suppresses everything.

### logging.mode

**Type:** `enum`
**Values:** `file`, `ui`, `both`, `console`, `file+console`
**Default:** `file`

Controls where FlowGuard writes structured log output.

| Mode           | Behavior                                                                |
| -------------- | ----------------------------------------------------------------------- |
| `file`         | Writes JSONL to `{workspace}/.opencode/logs/flowguard-{YYYY-MM-DD}.log` |
| `ui`           | Delegates to OpenCode SDK `client.app.log()` (renders in TUI)           |
| `both`         | File + UI sinks                                                         |
| `console`      | Writes formatted lines to stderr (warn/error) / stdout (info/debug)     |
| `file+console` | File + console sinks                                                    |

**CLI `--log-mode` flag**: The CLI uses a separate flag (`--log-mode console|file|file+console`) because it has no OpenCode plugin context and cannot use `ui` or `both`. The CLI defaults to `console` if `--log-mode` is omitted.

**Workspace-root creation contract:** the file sink never creates the workspace
root. Until `ensureWorkspace()` — the workspace-root creation SSOT used by
`/start` and the session bootstrap — has materialized `{workspace}`, the sink
stays dormant: records are discarded without filesystem mutation and without a
failure. Once the root exists, the sink lazily creates only
`{workspace}/.opencode/logs` and applies the normal write/rotation/retention
semantics. File logs are diagnostic only and never audit evidence.

### logging.retentionDays

**Type:** `number` (1-90)
**Default:** `7`

Number of days to retain log files. Logs older than this are automatically deleted when the first log entry of the day is written. See [Troubleshooting](./troubleshooting.md) for log location details.

### Adapter-layer logging

All adapter modules (persistence, git, archive, init, evidence-artifacts, gh-cli, actor, identity) emit structured logs for failure paths via `AsyncLocalStorage`-scoped dependency injection. Example events:

- `Atomic write failed` (persistence)
- `git executable not found` / `Failed to resolve current branch` (git)
- `Discovery snapshot missing during archive creation` (archive)
- `JWT verification failed` (identity, redacted)
- `Removed policy configuration rejected` (policy)

Adapter logs route to whichever log mode is configured — file, console, or both.

### Identity log redaction

Identity, JWT, and JWKS error logs automatically sanitize sensitive data:

- File paths → basename only (e.g. `[redacted:token.jwt]`)
- URIs → hostname only (e.g. `[redacted:auth.example.com]`)
- Issuers → SHA-256 prefix (e.g. `[hashed:a1b2c3d4]`)
- Error messages → URLs and absolute paths stripped

This prevents accidental exposure of tokens, claim data, or provider endpoints in log files.

### policy.defaultMode

**Type:** `enum`
**Values:** `solo`, `team`, `team-ci`, `regulated`
**Default:** `team`

Sets the default policy mode for new sessions when `/hydrate` is called without an explicit `policyMode` argument.

**Resolution priority chain:**

1. Explicit `/hydrate` tool argument (`policyMode`)
2. `flowguard.json` → `policy.defaultMode`
3. Built-in default: `team` (fail-closed / human-gated)

**Central minimum policy (optional):**

- If `FLOWGUARD_POLICY_PATH` is set, the central policy file becomes mandatory.
- Missing/unreadable/invalid central policy blocks `/hydrate` (fail-closed).
- Central policy defines `minimumMode` (`solo`, `team`, or `regulated`;
  `team-ci` is not a valid floor).
- The central minimum is checked against effective protection dimensions after
  config overrides are applied, not only against the mode name. A config
  override or downgrade flag cannot waive a central requirement.
- Repo/default weaker than central minimum: a persisted repo policy is rejected
  (`POLICY_BELOW_CENTRAL_MINIMUM`); an implicit built-in default may be raised
  to the central minimum only when the fully resolved policy still satisfies all
  central requirements, recorded with explicit resolution reason.
- Explicit mode weaker than central minimum is blocked (`EXPLICIT_WEAKER_THAN_CENTRAL`).
- Explicit mode stronger than central minimum is allowed and remains source `explicit`.
- Existing sessions retain their immutable snapshot and are re-checked when
  `/hydrate` runs; if the frozen policy is weaker than central minimum, hydrate
  blocks (`EXISTING_POLICY_WEAKER_THAN_CENTRAL`).

The installer persists `--policy-mode` into this field only when supplied
explicitly during installation. A reinstall with `--force` preserves the
existing policy mode unless `--policy-mode` is supplied explicitly. Changing to
a weaker or incomparable (conservatively treated as a potential downgrade)
protection level requires both `--policy-mode` and `--allow-policy-downgrade`;
any explicit `--policy-mode` below a configured central minimum is always
rejected. Fresh installs that write a new configuration are also checked
against the configured central minimum, including the default mode selection.
Fresh repository installs without `--policy-mode` inherit the effective
persisted policy (including a global fallback and its policy overrides) rather
than silently replacing it with the built-in default; scope changes use the same
policy-planning authority. The installer checks the full effective protection of
the configured target policy against any configured central minimum on every
install or reinstall path, resolving configured `team-ci` at its declared CI
protection so a local install cannot prepare a later CI downgrade. The
host-wide scope-change contract applies to
OpenCode and to the same-host Claude Code and Codex repo/global target config
pair. Duplicate or conflicting `--install-scope`,
`--host`/`--platform`, and `--policy-mode` flags are rejected before any
change. Installer and doctor recovery commands preserve the selected host with
an explicit `--host` flag; preview recovery guidance identifies the suggested
FlowGuard installer command as a real install/repair because following it
without `--dry-run` applies changes.

`team-ci` degrades to `team` when no CI context is detected (`ci_context_missing`).

Invalid or unrecognized policy mode values are rejected with an explicit `PolicyConfigurationError` (fail-stop). No productive path silently maps unknown modes to a fallback.

### policy.reviewBudget

**Type:** object with integer `plan`, `architecture`, and `implementation` fields (1-10)
**Default:** `3` for every budget in every policy preset

Overrides review-loop budgets field-wise:

```json
{
  "policy": {
    "reviewBudget": {
      "plan": 5,
      "architecture": 4,
      "implementation": 7
    }
  }
}
```

Omitted budget fields use the resolved policy preset value. Applies only to new
sessions. Existing sessions retain their snapshot value.

### policy.identityProvider

**Type:** discriminated object (`mode: "static" | "jwks"`)
**Default:** unset

Configures IdP-based actor verification for `idp_verified` assurance.

Token-expiry note: `exp` is currently recommended but not strictly required for accepted IdP tokens. When absent, FlowGuard computes a bounded default `expiresAt` in token metadata for compatibility. Organizations with stricter security posture should enforce `exp` issuance in their IdP policy.

Runtime token input for both modes is provided via `FLOWGUARD_ACTOR_TOKEN_PATH` (JWT file path).
If `policy.identityProvider` is set and `identityProviderMode` is `required`, missing or invalid
token input blocks mutating decision paths (`/review-decision approve`) fail-closed.
Hydrate remains diagnostic/best-effort and does not block on IdP failures.
Schema validation rejects empty or structurally invalid identity provider configurations
(including missing mode, issuer, or signing keys).

`mode: "static"` (local key bundle):

```json
{
  "policy": {
    "identityProvider": {
      "mode": "static",
      "issuer": "https://issuer.example.com",
      "audience": ["flowguard"],
      "claimMapping": {
        "subjectClaim": "sub",
        "emailClaim": "email",
        "nameClaim": "name"
      },
      "signingKeys": [
        {
          "kind": "pem",
          "kid": "key-1",
          "alg": "RS256",
          "pem": "-----BEGIN PUBLIC KEY-----..."
        }
      ]
    }
  }
}
```

`mode: "jwks"` (JWKS source, exactly one authority):

```json
{
  "policy": {
    "identityProvider": {
      "mode": "jwks",
      "issuer": "https://issuer.example.com",
      "audience": ["flowguard"],
      "claimMapping": {
        "subjectClaim": "sub",
        "emailClaim": "email",
        "nameClaim": "name"
      },
      "jwksPath": "/etc/flowguard/jwks.json"
    }
  }
}
```

Or remote JWKS with cache TTL:

```json
{
  "policy": {
    "identityProvider": {
      "mode": "jwks",
      "issuer": "https://issuer.example.com",
      "audience": ["flowguard"],
      "claimMapping": {
        "subjectClaim": "sub",
        "emailClaim": "email",
        "nameClaim": "name"
      },
      "jwksUri": "https://id.example.com/.well-known/jwks.json",
      "cacheTtlSeconds": 300
    }
  }
}
```

Authority rule: no mixed mode. `static` accepts `signingKeys` only; `jwks` accepts exactly one of `jwksPath` or `jwksUri`.

`jwksUri` policy: HTTPS only, cached for `cacheTtlSeconds` (default 300s), fail-closed on fetch/parse/validation errors when refresh is required. This implementation intentionally has no stale-on-error and no last-known-good fallback after TTL expiry.

### policy.identityProviderMode

**Type:** `enum`
**Values:** `optional`, `required`
**Default:** `optional`

Controls whether IdP verification failure blocks session creation:

- `optional`: IdP verification errors degrade to next identity source (claim/env/git/unknown)
- `required`: IdP verification must succeed (fail-closed on missing/invalid token or key mismatch)

### policy.minimumActorAssuranceForApproval

**Type:** `enum`
**Values:** `best_effort`, `claim_validated`, `idp_verified`
**Default:** `best_effort` for solo / team / team-ci; **`claim_validated`** for regulated

Minimum required actor assurance for `approve` verdicts at user gates. The
approver's resolved assurance tier must be `>=` this value, otherwise
`/review-decision approve` is rejected with `ACTOR_ASSURANCE_INSUFFICIENT`.

### policy.allowReducedCeremony

**Type:** `boolean`
**Default:** `false`

Permits reduced implementation-review ceremony only after FlowGuard has **post-implementation** runtime evidence that the delivered change is low risk. FlowGuard resolves one effective risk class as `max(runtime-computed minimum, ticket-declared floor, optional escalation claim)`; no manual claim is required. `policy.requireHumanGates` must also be `true`: reduction never removes the human evidence gate.

Reduced ceremony can apply only when all of these are true:

- `policy.allowReducedCeremony` is `true` and `policy.requireHumanGates` is `true` in the frozen policy snapshot.
- The **effective risk class** is exactly `TRIVIAL`. It is resolved as `max(runtime-computed minimum, ticket-declared floor, optional escalation claim)`:
  - the ticket may bind a minimum class with an explicit `Risk:` / `Risikoklasse:` / `Risk Class:` line in its canonical content; contradictory valid declarations apply the highest declared class as conservative floor and deny reduction,
  - an invalid declaration denies reduction and blocks risk-relevant mutations at the pre-tool gate until the ticket is corrected,
  - `claimedTaskClass` is an optional, raise-only escalation; it can never lower a ticket declaration and is never required.
- `riskGate` is clear or absent.
- Changed-file evidence is available and touches no instruction, permission, governance, security, policy, state, audit, archive, release, installer, CI, persistence, migration, or trust-boundary surface (root and nested `AGENTS.md`/`CLAUDE.md`/`GEMINI.md`, `.claude/**`, `.gemini/**`, `.opencode/**`, copilot instructions, and root tool configs are always excluded).
- **Every** active check was re-run after `/implement`: each has a latest decisive PASS plus a passing implementation-scoped attempt bound to the current `implementationId`. No active checks means no reduction.
- The governed file set and its worktree bytes re-attest to the frozen implementation digest at decision, approval and export time.
- Implementation evidence, `state.reducedCeremony` (with implementation digest, frozen policy digest and exact check/attempt basis), and transition audit are recorded.
- No open review obligation exists (`pending` or `fulfilled`; a deterministically `blocked` obligation is terminal, stays visible in the audit trail, and does not block reduction).

If any condition fails, FlowGuard keeps the full existing ceremony. Sensitive surfaces escalate to the computed minimum, often `HIGH-RISK`; they do not downgrade to `STANDARD` by default. Reduced ceremony never writes synthetic `implReview` approval evidence; completeness reports the review slot as `waived`.

### policy.maxIncoherentReviewerCaptureRetries

**Type:** integer `0` through `5`
**Default:** `1`

Caps fresh `flowguard-reviewer` Task calls after a host-task capture is internally
incoherent: `overallVerdict: "accept"` with a non-empty `blockingIssues` array (F12).
The initial incoherent capture is retained as audit evidence; a default budget of `1`
allows one fresh reviewer call for the same pending obligation. A second incoherent
capture exhausts the budget and requires the governed artifact to be re-submitted for
a new review obligation.

This is intentionally **not** a general parser-recovery budget. Missing, malformed, or
schema-invalid reviewer output follows its own fail-closed recovery path and does not
consume this F12-specific budget.

### Runtime Policy Resolution

Different runtime contexts resolve policy defaults independently:

| Context          | Priority Chain                                        | Final Fallback |
| ---------------- | ----------------------------------------------------- | -------------- |
| `/hydrate` tool  | explicit > central > config.defaultMode > `team`      | `team`         |
| Plugin / runtime | state snapshot > `config.policy.defaultMode` > `team` | `team`         |
| Install CLI      | `--policy-mode` writes `config.policy.defaultMode`    | —              |

**Runtime policy mode unification**

All runtime surfaces (plugin, status, etc.) use the same fallback priority:

```
state.policySnapshot.mode → config.policy.defaultMode → team
```

The built-in fallback is `team` (human-gated) so that an unconfigured session
fails closed rather than silently auto-approving.

### Existing Sessions and Snapshot Authority

Config values are resolved once at session creation (first `/hydrate`). The resolved values become part of the immutable session snapshot:

- `policySnapshot.reviewBudget`
- `policySnapshot.maxIncoherentReviewerCaptureRetries`
- `policySnapshot.allowReducedCeremony`
- `profileResolution.activeChecks`

Re-running `/hydrate` on an existing session reads from the snapshot, not from updated config. This ensures:

- Deterministic behavior across session lifetime
- Audit trail integrity (what rules governed the session are preserved)
- Reproducible replays

Config changes apply only to **new** sessions. To update an existing session's config-driven values, a migration path would need to be explicitly implemented.

### Central Policy File

When `FLOWGUARD_POLICY_PATH` is set, the referenced file must be valid JSON:

```json
{
  "schemaVersion": "v1",
  "minimumMode": "regulated",
  "version": "2026.04"
}
```

Required fields:

- `schemaVersion`: must be `"v1"`
- `minimumMode`: `solo`, `team`, or `regulated`

Optional fields:

- `version`: version label surfaced in applied-policy evidence
- `policyId`: optional operator-defined identifier

### policy.modes

`policy.modes` custom overrides are not a runtime authority surface in the current release.
FlowGuard policy authority is resolved from explicit mode, repo default mode, and (optionally)
`FLOWGUARD_POLICY_PATH` central minimum semantics.

### Audit Chain Verification

`verifyChain` has no strict-vs-legacy mode. Every record must satisfy the
canonical `audit-chain.v3` event envelope: anything that is not a valid v3
record fails closed with reason `AUDIT_ENVELOPE_INVALID` and is never handed to
secondary assurance authorities. No records are skipped or tolerated.

`verifyChain(events, options?)` accepts:

- `strictTimestamps` — when `true`, missing timestamp evidence, TSA imprint
  mismatches, and pending token verification are failures rather than
  diagnostics. Clock monotonicity is always enforced and is never gated by this
  option.
- `expectedFlowguardSessionId` — binds the trail to a state-owned FlowGuard
  session identity; a mismatch is reported as `CHAIN_BREAK`.

Failure reason priority: `CHAIN_BREAK` > `AUDIT_ENVELOPE_INVALID` >
`CLOCK_ANOMALY` / `TIMESTAMP_EVIDENCE_MISSING` / `TSA_MESSAGE_IMPRINT_MISMATCH` /
`TOKEN_VERIFICATION_REQUIRED`.

### Archive export redaction

**Type:** `enum`
**Values:** `none`, `basic`, `pseudonymous`
**Default:** `basic` for the `/archive` tool argument; the canonical `/export`
completion package has no redaction arguments and is always a raw,
workflow-authorized package

`basic` and `pseudonymous` create redacted sharing archives. They are intentionally
`not_verifiable`, because canonical audit-chain verification requires raw state
and audit evidence.

`none` requires `includeRaw=true` and an effective
`archive.redaction.allowRawExport=true`; it creates a confidential raw-evidence
package eligible for verification.

**Effective archive policy (administrator ceiling).** The configurable `/archive`
export (and the solo auto-archive) projects one effective policy:
`allowRawExport=true` requires an explicit `true` in the global installation
config AND a repository config that does not forbid it. An absent global config
binds the secure default (`false`), so a repository `.opencode/flowguard.json`
can never elevate raw export on its own. `allowedModes` is the intersection of
the global and repository lists (an empty intersection fails closed with an
explicit policy-conflict error) and `maxAuditEvents` is the minimum. The archive
gate and the operator guidance use the same projection; a malformed global
config fails closed even when a repository config exists. The adapter validates
that the archive worktree matches the persisted session binding before reading
the repository policy.

FlowGuard does not verify that the global config file is protected from the
running OS identity. Restricting write access to the installation owner is an
explicit deployment precondition; independent administrator enforcement of this
ceiling is `NOT_VERIFIED` until the deployment model is validated (see
[`docs/security-hardening.md`](./security-hardening.md)).

This permission applies only to the configurable `/archive` export. The
canonical `/export` completion rail and a regulated clean completion always
create their raw-evidence packages independent of user configuration.

### `/archive` `includeRaw` Argument

**Type:** `boolean` tool argument
**Default:** `false`

Set `true` only for authorized raw-evidence exports. The effective policy must
authorize raw export (an explicit global `archive.redaction.allowRawExport=true`);
a repository config can only restrict it. Archive manifests then record
`rawIncluded: true` and the `raw_audit_evidence_export` risk flag.

With `false`, the archive is a redacted sharing package and reports
`not_verifiable` rather than an integrity failure.

### Discovery

Discovery runs automatically on `/hydrate` and requires no user configuration. It collects repository signals through six built-in collectors:

| Collector               | Purpose                                                     |
| ----------------------- | ----------------------------------------------------------- |
| `repo-metadata`         | Git metadata (branch, commits, authors)                     |
| `stack-detection`       | Detected tech stack from files                              |
| `topology`              | Directory/file layout analysis                              |
| `surface-detection`     | Language/framework surface signals                          |
| `code-surface-analysis` | Endpoint, auth, data, integration hints (bounded heuristic) |
| `domain-signals`        | Domain-specific indicators                                  |

Results are included in `discovery-snapshot.json` archives and used for profile resolution. Code surface signals are intentionally bounded and may be partial.

**Fail-closed vs. collector-local degradation:**

- `/hydrate` enforces a **fail-closed artifact contract**: the session cannot enter READY unless all four required artifacts (`discovery.json`, `profile-resolution.json`, `discovery-snapshot.json`, `profile-resolution-snapshot.json`) are persisted, and both `discoveryDigest` and `discoverySummary` are computed. If any artifact cannot be written, hydration fails with an explicit error.
- Individual collectors degrade **locally**: if a collector times out or throws, its status is recorded as `'failed'` in the `diagnostics` array with structured error info (`errorCode`, `timedOut`, `degradedReason`). The overall discovery run still produces a result with safe defaults for the failed collector's section. This means discovery always completes, but the result may be partial.

**Advisory verification authority:**

Verification commands (test, lint, build, typecheck) are derived via `planVerificationCandidates` and surfaced as `verificationCandidates` in `flowguard_status`. This is the single canonical advisory verification source. Discovery v2 carries no `validationHints` field; `DiscoveryResult` exposes only `verificationCandidates`.

### profile.defaultId

**Type:** `string`
**Default:** Auto-detected

Override automatic profile detection:

```json
{
  "profile": {
    "defaultId": "typescript"
  }
}
```

**Resolution priority chain:**

1. Explicit `/hydrate` tool argument (`profileId`)
2. `config.profile.defaultId`
3. Profile detection from discovery signals
4. Built-in fallback: `baseline`

**Error handling:**

- If `config.profile.defaultId` references an unknown profile, `/hydrate` fails with
  `INVALID_PROFILE` (category: config).

### profile.activeChecks

**Type:** `string[]`
**Default:** Empty (`[]` — derived from `verificationCandidates` at session creation)

Override the active checks for the selected profile. Each entry must match a
verification candidate `kind` from `flowguard_status.verificationCandidates`.
Valid kinds are: `build`, `test`, `lint`, `typecheck`, `format`, `security`,
`coverage`.

```json
{
  "profile": {
    "activeChecks": ["test", "lint", "typecheck"]
  }
}
```

**Resolution priority:**

1. Explicit non-empty `config.profile.activeChecks` (highest priority)
2. Derived from `verificationCandidates` (each unique candidate `kind` becomes
   an active check)
3. Empty (no checks — VALIDATION phase is vacuously passed)

When an explicit override lists a kind not present in
`verificationCandidates`, `flowguard_run_check` will reject it with
`CHECK_KIND_NOT_AVAILABLE`.

Applies only to new sessions. Existing sessions retain their snapshot value.

`FlowGuardProfile.activeChecks` is declarative metadata and does not activate
checks for a new session. A registered custom profile records its declared
array in `profile-resolution.json` when `config.profile.activeChecks` is unset,
but effective session checks follow the resolution priority above. Use
`config.profile.activeChecks` to select checks explicitly.

> **No per-profile config overrides.** The `profile.overrides.<id>.activeChecks`
> override map is **not** declared in `FlowGuardConfigSchema`
> (`src/config/flowguard-config.ts`). Unknown keys are rejected fail-closed,
> including nested policy, logging, profile, host, archive, and presentation
> fields. Customize the active set via `profile.activeChecks` (global override).
> `flowguard.json` does not load profile code or register profiles in the
> installed host process; custom profiles are an in-process API extension point
> (see [`docs/profiles.md#custom-profiles`](./profiles.md#custom-profiles)).

### presentation.glyphProfile

**Type:** `enum`
**Values:** `unicode`, `ascii`
**Default:** `unicode`

Selects the status-marker vocabulary for transient `presentation.markdown`
output:

```json
{
  "presentation": {
    "glyphProfile": "ascii"
  }
}
```

This is a host-neutral presentation preference, not workflow, policy, or
audit authority. `unicode` uses the canonical markers (such as `✓`, `⚠`, and
`→`); `ascii` substitutes only renderer-owned status and action markers (such
as `[OK]`, `[WARN]`, and `[NEXT]`) for terminals or fonts that cannot display
them. It does not transliterate arbitrary Markdown, embedded artifact content,
or user-authored text.

Only `presentation.glyphProfile` is accepted. The retired
`presentation.opencode.glyphProfile` key is rejected fail-closed, even when it
agrees with the neutral key. Unknown configuration keys at any level are
rejected with an exact path rather than silently ignored. See
[manual configuration recovery](#breaking-change-manual-configuration-recovery).

Canonical `reviewCard` artifacts remain Unicode and are preserved verbatim.
The profile affects the separate, host-visible `presentation.markdown` field.
Repository config takes precedence over global config, as described in
[Config File Location](#config-file-location).

## Environment Variables

| Variable                    | Description                                                                     | Default              |
| --------------------------- | ------------------------------------------------------------------------------- | -------------------- |
| `OPENCODE_CONFIG_DIR`       | Config root                                                                     | `~/.config/opencode` |
| `FLOWGUARD_POLICY_PATH`     | Optional central policy file path (`schemaVersion: "v1"`, `minimumMode`)        | unset                |
| `FLOWGUARD_REVIEWER_MODEL`  | Reviewer model reference; OpenCode V2 preserves native `provider/model#variant` | unset (host default) |
| `FLOWGUARD_REVIEWER_EFFORT` | Claude reviewer effort; explicitly rejected for OpenCode V2 and Codex           | unset                |

Log level is sourced exclusively from `config.logging.level` (see the
**logging** section above). There is no `FLOWGUARD_LOG_LEVEL` env override at
runtime; setting it has no effect.

### Reviewer Transport Tuning (operative layer)

`FLOWGUARD_REVIEWER_MODEL` and `FLOWGUARD_REVIEWER_EFFORT` adapt only the
**operative reviewer transport** (which model runs the review and how hard it
reasons). They are applied as frontmatter directives when the reviewer agent is
written during installation. They do **not** change any governance
mandate, prompt body, or risk logic — the mandate body is byte-identical
regardless of these values (governance stays model-invariant).

Values are validated fail-closed at install time:

- OpenCode `FLOWGUARD_REVIEWER_MODEL` uses native `provider/model` with an
  optional `#variant`. The exact reference is YAML-quoted; newlines, whitespace
  within the reference and malformed separators are rejected. No model-family,
  provider or variant allowlist is imposed, and omitted selection stays native.
- OpenCode rejects any nonempty `FLOWGUARD_REVIEWER_EFFORT` rather than emitting
  the removed V1 `reasoningEffort:` passthrough. Select the model's native
  `#variant` using `FLOWGUARD_REVIEWER_MODEL`, or leave both unset. This configures
  a preference; it does not prove actual reviewer execution/effort fidelity.
- Claude model IDs retain the character validation; Claude effort accepts `low`,
  `medium`, `high`, `xhigh` or `max`. Invalid values abort installation.

Per-host support matrix (the injected frontmatter key differs by host):

| Host          | `model:` injection | Effort frontmatter key | Notes                                                          |
| ------------- | ------------------ | ---------------------- | -------------------------------------------------------------- |
| `opencode`    | yes                | native `#variant`      | No effort translation; exact native reference or host default. |
| `claude-code` | yes                | `effort:`              | Effort values: `low`/`medium`/`high`/`xhigh`/`max`.            |
| `codex`       | no                 | unsupported            | See limitation below.                                          |

**Codex limitation:** FlowGuard ships the Codex reviewer as a markdown subagent,
which does not honor `model`/`model_reasoning_effort` directives. Codex configures
those natively via TOML custom agents under `.codex/agents/`. To avoid silently
dropping operator intent, setting either env var while installing for Codex
**fails closed** with an explicit error. Unset the variables for the Codex
install, or configure the Codex custom agent directly.

### Reviewer Output Budget (OpenCode)

FlowGuard does not configure a reviewer output-token cap. The native host and
the selected model/variant own the output budget, including for smaller or
locally hosted models; no requested value is clamped and no model or variant is
substituted. The former `reviewer.outputTokenMax` key and the V1
`chat.params`/`maxOutputTokens` workaround are removed.

**Breaking change:** all four retired reviewer keys are rejected, including the
defaults written by earlier installers. Only `reviewer.executionTimeoutMs` is
accepted. No old key is normalized, ignored or removed at read time.

### Breaking Change: Manual Configuration Recovery

This applies to FlowGuard's `flowguard.json`, not the host's `opencode.json(c)`.
The configuration's own `schemaVersion: "v1"` remains current; do not rename it
to match the OpenCode host generation.

1. Back up each affected file before editing. Check the repository's
   `.opencode/flowguard.json` and the global `flowguard.json` under
   `OPENCODE_CONFIG_DIR` (otherwise `~/.config/opencode/`). Ordinary reads select
   repository config before global config; archive policy also validates the
   global file, so a valid repository file does not make an invalid global file safe.
2. Move the chosen `presentation.opencode.glyphProfile` value to
   `presentation.glyphProfile`, then remove `presentation.opencode`. If both
   forms exist, keep only `presentation.glyphProfile`; choose explicitly when
   the values disagree. Preserve unrelated presentation settings supported by
   the current schema.
3. Remove `reviewer.outputTokenMax`, `reviewer.toolTimeoutMs`,
   `reviewer.reviewTimeoutMs` and `reviewer.serializationTimeoutMs`, even if they
   equal their former defaults. Preserve a valid existing
   `reviewer.executionTimeoutMs` and all unrelated current settings. There is
   **no numeric conversion** from the old watchdog sub-budgets to the execution
   deadline. Native model/variant configuration owns output budgets.
4. Retry the failed installation or authorized operation after saving valid
   JSON. The reader reports `SCHEMA_VALIDATION_FAILED` with the file path and
   rejected fields; ACTIVE OpenCode operations report `CONFIG_INVALID`.
   `npx --package ./flowguard-core-{version}.tgz flowguard install --host opencode --install-scope <repo|global> --core-tarball ./flowguard-core-{version}.tgz --checksums-file ./checksums.sha256 --force`
   is **not** a migration command: it validates the existing config and fails
   without rewriting unsupported keys. Correct the file manually first.

Current affected fields, inside an otherwise valid configuration:

```json
{
  "schemaVersion": "v1",
  "presentation": { "glyphProfile": "ascii" },
  "reviewer": { "executionTimeoutMs": 600000 }
}
```

Do not delete the entire configuration, reset activation, edit canonical
session-state/audit files or manufacture a new session as configuration recovery.
Config correction does not change an existing session's frozen policy.

### Reviewer Execution Deadline (OpenCode)

```json
{
  "reviewer": {
    "executionTimeoutMs": 600000
  }
}
```

`executionTimeoutMs` (1,000-1,800,000 ms, default 600,000) is the absolute deadline
from reviewer dispatch authorization through evidence binding. If it has
elapsed when the same-child capture reaches the canonical evidence recorder, no
evidence is bound and the review is blocked. The native V2 adapter has no
watchdog that interrupts a running reviewer; safe unknown-outcome recovery is
open Finding 6 work (**NOT_VERIFIED**). The former V1 watchdog sub-budgets
`toolTimeoutMs`, `reviewTimeoutMs` and `serializationTimeoutMs` are rejected,
including their former defaults; use the manual recovery above.

An unreadable or invalid `flowguard.json` blocks every ACTIVE FlowGuard
operation of the worktree with `CONFIG_INVALID`; logging alone falls back to
defaults so the failure can be reported. INACTIVE sessions are not affected.

The productive OpenCode reviewer may use `read` and
`flowguard_observe_repository`; `glob` and `grep` are denied. The prepared
review context and observation authority must supply the required evidence. A
missing-evidence review blocks rather than silently searching the repository.

#### Historical V1 reference-suite results (not V2 acceptance)

The removed V1 hook changed the request cap, not the internal compaction
reservation. Its final provider-request capture was the acceptance authority,
since later plugins could overwrite the cap. This is historical evidence only;
the V2 adapter does not claim equivalent headroom or wire behavior.

This was a **conditional baseline**, not a statistical validation. Evidence is the
reviewer reference suite: 65K single-review matrix 9/9 expected, full-loop B 3/3
bound `changes_requested`, and full-loop R 3/3 `accept` in the targeted
three-repetition run (3/4 accept including the earlier R-B false positive). The
historical 32K arm does not authorize a V2 numeric override. The R-B counterexample
interpretation remains a documented residual semantic risk.

The reference-suite runner may additionally set `FLOWGUARD_REFERENCE_SUITE=1`
and `FLOWGUARD_REVIEWER_STEPS=16` to test a larger step budget. That override is
test-only; the product default remains 10. The live hard-gate run uses 16 because
the 22 Oct 2026 plan reviewer reached 10 steps before emitting a verdict.

## Examples

### Minimal Config

```json
{
  "schemaVersion": "v1"
}
```

### Full Config

```json
{
  "schemaVersion": "v1",
  "logging": {
    "level": "debug"
  },
  "policy": {
    "defaultMode": "regulated"
  },
  "profile": {
    "defaultId": "typescript"
  },
  "archive": {
    "redaction": {
      "allowedModes": ["none", "basic", "pseudonymous"],
      "allowRawExport": true
    }
  }
}
```
