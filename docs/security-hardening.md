# Security Hardening

This document provides recommendations for securing FlowGuard deployments.

---

## Overview

FlowGuard is designed to run locally and is offline-capable by default. Security
hardening focuses on host-level controls, operational practices, and explicit
controls for optional network-dependent features.

---

## Delivery Scope

| Category                 | Description                  | Example                                  |
| ------------------------ | ---------------------------- | ---------------------------------------- |
| **Technically Enforced** | Guarantees by implementation | Fail-closed, hash chain, phase gates     |
| **Currently Delivered**  | Available in current release | CLI, state validation, audit             |
| **Not Covered**          | Customer implements          | OS hardening, encryption, access control |

---

## Host-Level Hardening

### Filesystem Permissions

FlowGuard's runtime workspaces live under the OpenCode user-config root
(`~/.config/opencode/` on Linux/macOS, `%USERPROFILE%\.config\opencode\` on
Windows). Session-scoped state, audit, and review-report files are written
under the workspace fingerprint directory, NOT directly under `.opencode/` in
your repository:

```
~/.config/opencode/
└── workspaces/
    └── <workspace-fingerprint>/
        └── sessions/
            └── <sessionId>/
                ├── session-state.json     ← canonical state SSOT
                ├── audit.jsonl            ← hash-chained audit trail
                ├── review-report.json     ← raw review report (when present)
                └── artifacts/             ← evidence artifacts
```

The repository-local `.opencode/` directory only contains _installed_ files
(mandates, plugin, tools, agents, commands, `flowguard.json`) — it does not
contain session state.

| Path                                                            | Recommended Permissions | Notes                                                               |
| --------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------- |
| `~/.config/opencode/`                                           | 700 (owner only)        | OpenCode user-config root; contains installed assets and workspaces |
| `~/.config/opencode/workspaces/`                                | 700 (owner only)        | Contains all session directories                                    |
| `~/.config/opencode/workspaces/*/sessions/*/session-state.json` | 600 (owner read/write)  | Canonical session state SSOT — fail-closed on corruption            |
| `~/.config/opencode/workspaces/*/sessions/*/audit.jsonl`        | 600 (owner read/write)  | Hash-chained audit trail; append-only by convention                 |
| `~/.config/opencode/workspaces/*/sessions/*/review-report.json` | 600 (owner read/write)  | Raw review-report (excluded from exports by default)                |
| Repo-local `.opencode/` (when `--install-scope repo`)           | 700 (owner only)        | Installed assets only — does NOT contain session state              |

**Write locks.** `session-state.json.lock` and `audit.jsonl.lock` serialize
writes within one session directory. Each lock record names its owner (PID,
host, boot reference and, where the platform exposes it, process start
identity). Stale reclamation is bounded as follows:

- An owner is only considered gone when that is positively proven: the PID is
  not running, or the live PID has a different start identity (PID reuse). The
  boot reference is never a staleness proof on its own, because a wall-clock
  adjustment moves it for a running process too. Anything unknown — unreadable
  lock, foreign host, underivable start identity — is treated as alive and the
  acquisition fails closed with `LOCK_TIMEOUT`.
- Reclamation is serialized through `<lock>.reclaim/`, a directory whose
  deletion is conditional on emptiness. A reclaimer therefore cannot delete a
  lock that another process created after its stale verdict, and a release only
  ever unlinks its own `owner.<token>` entry.
- `npm run perf:lock-exclusivity` is the independent-process acceptance for
  exclusivity, SIGKILL recovery and previous-boot reclaim.

**Customer Responsibility:**

- Set appropriate filesystem permissions
- Audit permissions regularly
- Restrict access to authorized users only

### Installation Directory

| Path                    | Purpose             | Hardening               |
| ----------------------- | ------------------- | ----------------------- |
| `~/.config/opencode/`   | Global installation | User-owned, not shared  |
| `vendor/`               | Vendored artifacts  | Read-only after install |
| `flowguard-mandates.md` | Managed mandates    | Content-digested        |

---

## Operational Security

### Session Isolation

| Practice                      | Recommendation                              |
| ----------------------------- | ------------------------------------------- |
| **One session per workspace** | Avoid concurrent sessions in same directory |
| **Clean completion**          | Archive and close sessions when done        |
| **State protection**          | Don't modify `.opencode/` files directly    |

### Access Control

| Resource                | Control                             |
| ----------------------- | ----------------------------------- |
| **FlowGuard execution** | OS user permissions                 |
| **Session state**       | Filesystem permissions              |
| **Audit trail**         | Filesystem permissions              |
| **Archives**            | Archive permissions, storage access |

---

## CI Supply-Chain Hardening

FlowGuard CI workflows and local composite actions treat external GitHub Actions as
supply-chain dependencies. Every external `uses:` reference in `.github/workflows/`
and `.github/actions/` is pinned to an immutable full-length commit SHA rather than a
mutable branch or version tag.

### Workflow Action Policy

| Reference type       | Policy                                                          |
| -------------------- | --------------------------------------------------------------- |
| External action      | Must use `owner/repo@<40-character lowercase commit SHA>`       |
| External action path | Must use `owner/repo/path@<40-character lowercase commit SHA>`  |
| Local action         | Allowed only under `./`; internal `uses:` refs are also checked |
| Docker action        | Allowed only with `docker://...@sha256:<64-character digest>`   |

Mutable refs such as `@v4`, `@main`, `@master`, semantic version tags, and Docker
image tags are blocked by `npm run check:actions-pinned` and the CI
`actions-pinning` job. Local actions are trusted as repository code and must not
contain unpinned external `uses:` references. Inline comments may carry the
human-readable upstream version, but they are documentation only and never the
execution authority.

Dependabot is configured for the `github-actions` ecosystem so pinned action refs can
be updated through reviewed dependency PRs instead of mutable workflow execution.

---

## Network Security

### Air-Gapped Deployment

| Step | Action |
| ---- | ----------------------------------------------------- | --- |
| 1 | Operator downloads artifact from release source |
| 2 | Verify checksum |
| 3 | Transfer to air-gapped environment |
| 4 | Install via `npx --package ./flowguard-core-{version}.tgz flowguard install --host <host> --install-scope global --core-tarball ./flowguard-core-{version}.tgz --checksums-file ./checksums.sha256` | |

**Customer Responsibility:**

- Verify network isolation
- Configure firewall rules
- Monitor for unauthorized connections

### Offline-Capable Default

FlowGuard runs offline by default. Network-dependent surfaces are explicit and
must each be disabled (or explicitly pinned) for true offline operation:

- `/review url=...` — HTTPS content loading when invoked.
- `policy.identityProvider.mode = 'jwks'` with `jwksUri` — HTTPS JWKS refresh
  from the configured URI. Redirects are rejected and the response body is
  limited to 1 MiB (`IDP_JWKS_FETCH_FAILED` is fail-closed under
  `identityProviderMode: required`).
- Claude Code HTTP hook mode (`flowguard-hook-server`) — starts a localhost
  listener bound to `127.0.0.1` by default.
- `policy.audit.timestampAssurance.mode = 'tsa_critical'` with `tsaUrl` — RFC
  3161 timestamp authority requests on every critical audit event.
- `policy.audit.timestampAssurance.mode = 'ntp_check'` with `ntpServers` —
  NTP drift checks against the configured servers.

For `/review url=...`, FlowGuard validates every resolved DNS target and pins
the HTTPS connection to one validated IP. The original hostname remains the
HTTP host, TLS SNI value, and certificate-validation subject; connection-time
DNS lookup is not permitted. DNS failures, empty answers, malformed addresses,
private/reserved A or AAAA records, mixed public/private answers, peer-address
mismatches, and redirects are blocked fail-closed. Response limits apply after
streaming `identity`, `gzip`, `deflate`, or `br` decoding. Firewall, proxy, or
sandbox egress controls remain defense in depth for outbound network policy.

**Verification:**

```bash
# Monitor for network activity during default FlowGuard execution.
# No outbound calls are expected unless /review URL loading, remote JWKS,
# or other host/operator network-dependent features are configured or invoked.
```

---

## Data Security

### Encryption at Rest

FlowGuard stores session data as plaintext JSON. If encryption is required:

**Customer Responsibility:**

- Enable filesystem-level encryption (LUKS, BitLocker, etc.)
- Use encrypted storage volumes
- Manage encryption keys separately

### Backup Security

| Asset                      | Security Measure                    |
| -------------------------- | ----------------------------------- |
| **Session archives**       | Encrypt before off-site storage     |
| **Installation artifacts** | Store in secure artifact repository |
| **Configuration**          | Version control with access control |

---

## Operational Practices

### Secure Development

| Practice              | Recommendation                                     |
| --------------------- | -------------------------------------------------- |
| **Minimize exposure** | Don't share `.opencode/` directories               |
| **Clean up**          | Archive completed sessions, remove temporary files |
| **Audit access**      | Log who accesses session directories               |

### Incident Response

| Phase             | Action                                          |
| ----------------- | ----------------------------------------------- |
| **Detect**        | Monitor for unauthorized access to `.opencode/` |
| **Respond**       | Isolate affected sessions, revoke access        |
| **Recover**       | Restore from verified archive                   |
| **Post-incident** | Review access logs, update permissions          |

---

## Audit Chain Verification

`verifyChain` has no strict-vs-legacy mode and no legacy tolerance. Every record
must satisfy the canonical `audit-chain.v3` event envelope. Anything that is not
a valid v3 record fails closed with reason `AUDIT_ENVELOPE_INVALID` and is never
handed to secondary assurance authorities (timestamp monotonicity, timestamp
evidence presence, TSA imprint). No records are skipped or counted as tolerated.

`verifyChain(events, options?)` accepts only:

| Option                       | Effect                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `strictTimestamps`           | Missing timestamp evidence, TSA imprint mismatch, and pending token verification become failures, not diagnostics. |
| `expectedFlowguardSessionId` | Binds the trail to the state-owned FlowGuard session identity; a mismatch is reported as `CHAIN_BREAK`.            |

Clock monotonicity is a property of the trail itself and is **always** enforced;
it is never gated by an option.

Failure reason priority: `CHAIN_BREAK` > `AUDIT_ENVELOPE_INVALID` > timestamp
reasons (`CLOCK_ANOMALY`, `TIMESTAMP_EVIDENCE_MISSING`,
`TSA_MESSAGE_IMPRINT_MISMATCH`, `TOKEN_VERIFICATION_REQUIRED`). A tampered chain
is a harder failure than an invalid envelope.

### Archive Verification Call-Site

Archive verification (`verifyArchive`) always verifies the chain fail-closed —
envelope validity is not mode-dependent. What the governed mode controls is
whether **timestamp** failures are fatal. Strictness is derived from the
**integrity-covered** `state.policySnapshot.mode` (the SSOT), **not** from the
mutable, unsigned `manifest.policyMode`. When the mode cannot be resolved from
state (missing/invalid `session-state.json`), verification **defaults to strict**
(fail-closed default-deny) — a resolvable non-regulated mode is never escalated.

The verifier additionally cross-checks `manifest.policyMode` against the governed state
mode and reports `manifest_policy_mode_mismatch` (error) when they disagree — this catches a
`regulated → team` flip aimed at weakening verification. Authority and completeness checks
run **before** the content digest so a mode/anchor tamper surfaces as an explicit finding
rather than only as a digest mismatch.

On chain failure, the verifier emits an `audit_chain_invalid` finding with error severity. The
finding message includes the chain verification reason (for example `CHAIN_BREAK` or
`AUDIT_ENVELOPE_INVALID`) and event counts for diagnosis.

### Archive Audit Completeness Anchor and Residual Risk

A truncated audit trail is still a valid hash-chain _prefix_, so `verifyChain` alone cannot
detect a removed tail. The manifest records `auditChainHead` and `auditEventCount` at archive
time, and the verifier recomputes both from the archived `audit.jsonl`, reporting
`audit_chain_truncated` (error) on mismatch. The same security-relevant metadata
(`policyMode`, `auditChainHead`, `auditEventCount`, `schemaVersion`, `sessionId`,
`fingerprint`, `discoveryDigest`) is also folded into `contentDigest`, so individual-field
mutation invalidates the digest. The truncation anchor **adds to** (does not replace)
`file_digest_mismatch` and `content_digest_mismatch`.

**Residual risk (`NOT_VERIFIED` as a full mitigation):** the completeness anchor and content
digest are **keyless**. An attacker who can rewrite `audit.jsonl` _and_ re-seal the manifest
(recomputing every file digest and the content digest) produces an internally consistent
archive that passes these checks. These controls raise the cost of and make casual tampering
detectable, but the cryptographic root of trust against a full re-write remains **external
timestamping (TSA / RFC 3161)** in regulated mode (see below). Do not treat folded-digest
coverage as a substitute for TSA anchoring.

### RFC 3161 Timestamp Assurance

When `audit.timestampAssurance.mode: 'tsa_critical'` is configured, critical audit events
(`decision` and `lifecycle` by default) request an RFC 3161 timestamp from `tsaUrl`.
The HTTP provider sends `application/timestamp-query` requests with SHA-256
`messageImprint` and `certReq: true`; the returned `TimeStampToken` is verified with
`pkijs`/`asn1js` against `trustAnchors`.

Strict mode is fail-closed: if `audit.timestampAssurance.strict: true` and a critical
event cannot obtain or verify a TSA token, FlowGuard still writes explicit timestamp
failure evidence to the audit trail and then persists `TSA_TIMESTAMP_ASSURANCE_FAILED`
on the session error state. With `strict: false`, Slice 1 behavior is preserved: the
event is recorded with `tsa_failed` or invalid TSA evidence, but the session is not
forced into ERROR.

Rollback is configuration-only: set `audit.timestampAssurance.strict: false` or remove
`tsaUrl` to return to non-strict timestamp assurance. Existing audit trails remain
readable because timestamp fields are additive.

| Manifest policyMode | Strict? | Legacy events tolerated? |
| ------------------- | ------- | ------------------------ |
| `regulated`         | Yes     | No — error finding       |
| `team`, `solo`, etc | No      | Yes — backward-compat    |
| `unknown`           | No      | Yes — backward-compat    |

### Regulated Archive Completion Guarantee

Regulated clean completion
(`EVIDENCE_REVIEW → APPROVE → EXPORT_READY → EXPORT_MATERIALIZED → COMPLETE`)
requires `/export` to materialize and persist export evidence and archive
creation **and** verification success. Approval at `EVIDENCE_REVIEW` stops at
`EXPORT_READY`; the export/completion path owns the synchronous archive
lifecycle for regulated sessions:

1. Terminal completion state recorded by `/export` with persisted export evidence
2. `regulatedArchiveStatus` set to `pending`; durable terminal decision receipt and `session_completed` audit event appended to trail (before archive)
3. `archiveRegulatedEvidence()` called synchronously (not fire-and-forget); status updated to `created`
4. `verifyRegulatedArchive()` validates archive integrity
5. State updated to `regulatedArchiveStatus: 'verified'` or `regulatedArchiveStatus: 'failed'`

The `session_completed` event is emitted **before** `archiveRegulatedEvidence()` so the archive
contains the terminal lifecycle event. The audit plugin detects `regulatedArchiveStatus` on the
persisted state and skips its own `session_completed` emission and auto-archive to avoid
duplication. The plugin's chain hash cache is invalidated for regulated completions to
prevent chain forks.

A regulated session with `phase: 'COMPLETE'` and `regulatedArchiveStatus !== 'verified'` (without
`error`) is NOT a clean regulated completion — it is a degraded terminal state.

**Checksum sidecar hardening:** In regulated mode, `.sha256` sidecar write failure is
fatal (`ARCHIVE_FAILED`). Non-regulated mode remains tolerant.

**Scope exclusions:** Aborted sessions (`error.code === 'ABORTED'`) do not trigger the
regulated archive lifecycle — abort is an emergency escape with no archive guarantee.
Solo sessions may use the fire-and-forget auto-archive path; team sessions require an
explicit `/export` and are never archived by completion auditing.

---

## Actor Identity

FlowGuard resolves actor identity at hydrate time for audit attribution. The `actorInfo` field carries both `source` (WHERE the identity came from) and `assurance` (HOW STRONG the verification is).

### Resolution Priority

| Source    | Assurance         | Description                                                                                                                                                                                                        |
| --------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `env`     | `best_effort`     | `FLOWGUARD_ACTOR_ID` env var — operator-provided, not verified                                                                                                                                                     |
| `git`     | `best_effort`     | `git config user.name` — git-derived, not verified                                                                                                                                                                 |
| `claim`   | `claim_validated` | `FLOWGUARD_ACTOR_CLAIMS_PATH` — schema + expiry validated                                                                                                                                                          |
| `oidc`    | `idp_verified`    | IdP token via static keys, local pinned JWKS, or remote JWKS — cryptographically verified. The `oidc` label is historical: no OIDC discovery is implemented; the runtime accepts only pre-pinned signing material. |
| `unknown` | `best_effort`     | No identity available                                                                                                                                                                                              |

### IdP Trust Modes

- `mode: 'static'` with pinned signing keys (`jwk` or `pem`)
- `mode: 'jwks'` with pinned local `jwksPath`
- `mode: 'jwks'` with HTTPS `jwksUri` + `cacheTtlSeconds` (TTL cache)
- JWT verification path uses `jose` `jwtVerify`; key resolution remains FlowGuard-owned (no `createRemoteJWKSet` in verifier path)

JWT `exp` enforcement: `exp` is **hard-required** by the verifier
(`src/identity/token-verifier.ts`). Tokens missing the `exp` claim fail closed
with `IDP_TOKEN_INVALID` (`"IdP token missing required exp claim"`); the
runtime does NOT derive a bounded default expiry. Operators do not need an
out-of-band policy gate to enforce expiry — it is enforced at the runtime
verification path.

This implementation explicitly excludes OIDC discovery and stale/last-known-good JWKS fallback.

### Policy Gate

In regulated mode, `minimumActorAssuranceForApproval` specifies the minimum required tier and defaults to `claim_validated`:

- `best_effort` — any actor may approve
- `claim_validated` — only claim-validated actors may approve (verified equivalent; regulated default)
- `idp_verified` — only IdP-verified actors may approve

Actors below the threshold are blocked with reason `ACTOR_ASSURANCE_INSUFFICIENT`. To satisfy the regulated default without IdP, set `FLOWGUARD_ACTOR_CLAIMS_PATH` to a valid claim file. For stronger assurance, configure an identity provider and provide `FLOWGUARD_ACTOR_TOKEN_PATH`.

### Fail-Closed Identity Behavior

- `identityProviderMode: 'required'` enforces IdP verification at mutating decision paths (approve/reject). Hydrate remains diagnostic/best-effort and does not block on IdP failures.
- `identityProviderMode: 'optional'` degrades only on typed IdP errors; claim/env/git/unknown resolution remains bounded by priority rules.
- Remote JWKS refresh failures after TTL expiry fail closed (`IDP_JWKS_FETCH_FAILED`).

Representative typed fail-closed IdP errors:

- `IDP_TOKEN_MISSING`, `IDP_TOKEN_INVALID`, `IDP_TOKEN_HEADER_INVALID`, `IDP_TOKEN_KID_MISSING`
- `IDP_SIGNATURE_INVALID`, `IDP_ISSUER_MISMATCH`, `IDP_AUDIENCE_MISMATCH`, `IDP_EXPIRED`, `IDP_NOT_YET_VALID`
- `IDP_JWKS_INVALID`, `IDP_JWKS_URI_INVALID`, `IDP_JWKS_FETCH_FAILED`, `IDP_JWKS_KEY_NOT_FOUND`, `IDP_JWKS_ALGORITHM_MISMATCH`

### Design Constraints

- **Not authentication.** `FLOWGUARD_ACTOR_ID` is an operator-provided identifier, not a
  verified login claim. No OIDC discovery, SAML, LDAP, or RBAC.
- **Resolved once.** Actor identity is resolved at `/hydrate` and immutable for the session
  lifecycle. Changing `FLOWGUARD_ACTOR_*` or git config after hydrate does not affect the
  current session. Re-run `/hydrate` to resolve a new actor.
- **Session ID != Actor.** `sessionId` remains the workflow/session identity.
  `actorInfo` is a separate, optional field for human attribution.
- **Hash-safe.** When absent, `actorInfo` is omitted from the event object — `JSON.stringify`
  excludes `undefined` keys. Chain hashes for pre-existing events remain identical.
- **Selective attribution.** `actorInfo` appears on human-influenced events (lifecycle,
  tool_call, decision) and on transition events when a session principal is resolved.
  Error events never carry `actorInfo`. Classification and identity context are
  orthogonal: a transition remains a machine-applied transition (`actor: 'machine'`)
  even when it names the resolved principal. A successful `flowguard_decision` tool
  call names the deciding actor from the persisted `decisionIdentity`; a blocked
  decision call carries no `actorInfo` instead of attributing the session initiator.
  The decision event and its receipt remain the decision attribution authority.

---

## Compliance Mapping

| Control               | Implementation                  |
| --------------------- | ------------------------------- |
| **Access control**    | OS permissions, filesystem ACLs |
| **Audit logging**     | FlowGuard audit trail           |
| **Data protection**   | Customer-managed encryption     |
| **Network isolation** | Customer-managed firewall       |

---

FlowGuard Version: 2.0.0-tp.5
_Last Updated: 2026-04-23_
