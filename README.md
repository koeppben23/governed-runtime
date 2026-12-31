# FlowGuard

Host-aware governance runtime for AI-assisted software delivery.

**Technical Preview** · **TypeScript** · **Proprietary**

AI coding agents can generate code. That alone does not show what was reviewed,
which checks passed, or who approved the change. FlowGuard makes those steps
explicit through deterministic workflows, policy-bound decisions, and evidence
gates in AI coding host environments.

## Choose your path

- **Use FlowGuard:** start with [Installation](./docs/installation.md) and
  [Quick Start](./docs/quick-start.md) for a matching `develop` build. The
  published artifact
  [v2.0.0-tp.3](https://github.com/koeppben23/governed-runtime/releases/tag/v2.0.0-tp.3)
  remains available as a historical, version-bound
  [artifact guide](./docs/release-v2.0.0-tp.3.md), but is **not recommended**
  for new installations or rollback.
- **Contribute to FlowGuard:** start with the
  [Development Guide](./docs/development/index.md), then
  [Your First Change](./docs/development/first-change.md) and
  [CONTRIBUTING.md](./CONTRIBUTING.md).

## Green checks are not enough

In a Java reference demonstration with a controlled positive and negative run,
build and tests passed in both cases.
In the positive run, the required adversarial assertion passed, the critical
claim was `PROVEN`, and FlowGuard completed the workflow with a verified export.
In the negative run, the adversarial assertion was skipped, the claim stayed
`NOT_VERIFIED`, and FlowGuard refused approval. No export was produced.

[Explore the reference evidence](docs/case-studies/java-governed-delivery.md) ·
This experiment used `develop@ede07f02`. The published Technical Preview is a
separate, version-bound artifact.

## Explore the Java demo

See how FlowGuard governs AI-assisted software delivery in a Java Spring Boot
application, from architectural decisions through implementation and independent
peer review.

- Independent AI reviews
- Policy-bound human approvals
- Automated baseline and implementation validation
- Verifiable evidence and tamper-evident audit trails

[Demo overview](demos/java-task-manager/README.md) ·
[Demo walkthrough](demos/java-task-manager/DEMO_SCRIPT.md) ·
[Evidence verification](demos/java-task-manager/EVIDENCE_PACKAGE.md) ·
[Reference evidence](docs/case-studies/java-governed-delivery.md)

This is a reading path through the demo documentation, not an executable quick
start.

## Request a hands-on evaluation

FlowGuard is proprietary software. The public repository is available for
read-only evaluation. Hands-on use requires prior written permission from the
copyright holder.

[Contact the author via LinkedIn](https://www.linkedin.com/in/benjamin-fuchs-ba6986190/)
to request an authorized technical evaluation or discuss your organization's
governance requirements.

## Core Capabilities

Each capability states the problem it addresses, the mechanism FlowGuard uses,
and where the technical contract is documented.

### Deterministic Governance

**Problem:** Agentic delivery is probabilistic. Prompt instructions alone cannot
guarantee gate order, prevent skipped approvals, or keep a policy stable for the
duration of a session.

**Mechanism:** Explicit phases and transitions, canonical state, fail-closed
gates, and an immutable policy snapshot bound at session creation. Four policy modes
cover different governance needs; a running session cannot switch policy arbitrarily.

| Mode          | Default behavior                                          |
| ------------- | --------------------------------------------------------- |
| **Solo**      | Policy-authorized automatic approvals                     |
| **Team**      | Human-gated, **default**                                  |
| **Team-CI**   | CI automation with local degradation controls             |
| **Regulated** | Mandatory independent review and actor-assurance controls |

**Reference:** [Phases](./docs/phases.md), [Policies](./docs/policies.md), and
[Architecture Principles](#architecture-principles).

### Independent Review

**Problem:** Self-review by the same agent or session is not independent
evidence, even when the text sounds convincing.

**Mechanism:** FlowGuard requires an independent `flowguard-reviewer` review for
`/plan`, `/architecture`, and `/implement`. Reviewer sessions are separated,
findings are bound to a review obligation, and enforcement fails closed at four
layers: reviewer invoked, session ID match, prompt context, and findings
integrity. Human approval remains a separate, policy-bound control. Structured
Plan Review Cards, Architecture Review Cards, and Review Report Cards are derived
presentation artifacts; `session-state.json` remains the SSOT. Content-Aware /review
accepts text, PR number, branch name, or URL input with subagent-attested content
analysis.

**Reference:** [Independent Review](./docs/independent-review.md) and
[Security Assurance](./docs/security-assurance.md).

### Evidence & ProofGraph

**Problem:** A passing test or a confident summary does not show which claim it
supports, whether the evidence is fresh, or whether a required proof is missing.

**Mechanism:** ProofGraph keeps claims, evidence, verification, independent
review, and approval distinct.

| Layer                  | Question it answers                             |
| ---------------------- | ----------------------------------------------- |
| **Claim**              | What exactly is asserted about the change?      |
| **Evidence**           | Which revision-bound artifact demonstrates it?  |
| **Verification**       | Does the required evidence establish the claim? |
| **Independent Review** | Does a separate reviewer accept the reasoning?  |
| **Approval**           | Who may approve under the frozen policy?        |

Critical plan-certified `fact` claims cannot reach evidence approval while
required revision-bound positive and adversarial evidence is missing. `PROVEN`
means the policy-required evidence succeeded; it does not mean the change is
free of defects. Residual uncertainty remains visible as `UNPROVEN`,
`CONTRADICTED`, `STALE`, `BLOCKED`, or `NOT_VERIFIED`.

**Reference:** [ProofGraph](./docs/proofgraph.md) and
[Security Assurance](./docs/security-assurance.md).

### Verifiable Auditability

**Problem:** Mutable logs and detached summaries cannot show which policy
governed a session, what was decided, or whether records changed afterwards.

**Mechanism:** Hash-chained, append-only audit events, decision receipts,
policy provenance, content-digested evidence artifacts, and offline-verifiable
evidence packages. Tamper detection operates within the documented trust model;
integrity verification is distinct from cryptographic identity attestation.
Actor assurance is policy-bound.

**Reference:** [Archive](./docs/archive.md),
[Enterprise Readiness](./docs/enterprise-readiness.md), and
[ProofGraph](./docs/proofgraph.md).

### Supported engineering environments

Profiles auto-detect TypeScript, Java, and Angular projects, and recognize
root-level Python, Rust, and Go ecosystem signals plus database engines
(PostgreSQL, MySQL, MariaDB, MongoDB, Redis, H2, SQLite, Oracle, SQL Server).
Bounded code-surface analysis detects endpoints, authentication, data, and
integration touchpoints. Archive exports are redacted by default, and derived
evidence artifacts preserve `sourceStateHash` provenance. See
[Profiles](./docs/profiles.md) and [Archive](./docs/archive.md).

## How FlowGuard Works

The diagram shows the standard full-ceremony, human-gated ticket lifecycle,
including baseline validation before implementation, fresh verification after
it, independent review loops, revision and error paths, and persisted export
evidence. It is not completed V2 acceptance. Installed Desktop acceptance is
tracked separately. Three governed flows are available after `/start`;
policy-authorized autonomy and reduced ceremony are separate paths.

![FlowGuard's intended human-gated ticket lifecycle: independent plan review, approval, baseline validation, implementation, fresh verification, independent implementation review, evidence approval and persisted export.](./docs/assets/development-lifecycle.svg)

### Ticket flow

1. `/start` — start governance and bootstrap the session
2. `/task "description"` — capture your governed task
3. `/plan` — generate an implementation plan (subagent-reviewed iteratively)
4. `/approve` — approve the plan (or `/request-changes` to revise)
5. `/implement` — execute the approved plan; FlowGuard runs the baseline validation automatically, then the post-implementation validation and the iterative subagent review
6. `/approve` — approve the implementation evidence (advances to EXPORT_READY)
7. `/export` — materialize the required verifiable export; the workflow reaches COMPLETE only after export evidence is persisted

### Architecture flow

1. `/start`
2. `/architecture title="..." adrText="..."` — record the ADR (MADR format,
   subagent-reviewed iteratively for Context completeness, Decision concreteness,
   Consequences honesty, MADR structure)
3. `/approve` — accept the ADR

### Peer / Content review flow

1. `/start`
2. `/review` — plain peer review report (no external content)
   OR `/review prNumber=42` / `branch=feature` / `url=https://...` /
   `text="diff"` → blocked with `requiredReviewAttestation` (obligation UUID)
3. With active plugin orchestration and verified native review transport,
   FlowGuard authorizes an independent reviewer and binds its structured findings
   to the review obligation. Free-form reviewer text is never accepted as a
   verdict. See [Independent Review](./docs/independent-review.md) for
   host-specific guarantees and acceptance status.
4. `/review prNumber=42 reviewFindings=<complete object>` →
   PEER_REVIEW_COMPLETE, receives structured `reviewCard`

### Command surface

**Diagnostic commands:** `/help` — context-sensitive next action and relevant commands.
`/commands` — currently available commands (`--all` for the complete reference).
`/status` — current phase, next action, evidence summary. `/why` — explain and resolve blockers.

**Advanced/canonical commands** (`/hydrate`, `/ticket`, `/review-decision`,
`/validate`, `/architecture`, `/review`, `/export`, `/archive`, `/abort`,
`/continue`, `/reconcile-mutation-episode`,
`/resolve-implementation-challenge`) remain fully supported for scripts, CI,
and power users.

**Native operator/diagnostic commands:** `/check`, `/debug-export`,
`/diagnostics`, `/recover-capacity`, `/end-governance`.

**Companion commands:** the optional TUI companion adds `/choose-workflow`. The
optional Desktop GUI adds `/choose-workflow`, `/flowguard-ui-probe` and
`/flowguard-inline`. Desktop-only commands are never reported as available on
TUI, headless or MCP hosts; without trusted Desktop capability evidence they
remain `not_verified`. See [Desktop GUI Companion](./docs/desktop.md) for the
read-only ComposerPill, optional API degradation and installed evidence scope.

See [docs/commands.md](./docs/commands.md) for the complete command reference and
[docs/independent-review.md](./docs/independent-review.md) for review obligations,
subagent attestation, and the `/review` evidence model.

## Current Release Status

> **Version:** 2.0.0-tp.2 | TypeScript | Host-aware | OpenCode synchronous enforcement path (develop snapshot)

| Status                           | Meaning                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Released Technical Preview**   | [`2.0.0-tp.3`](https://github.com/koeppben23/governed-runtime/releases/tag/v2.0.0-tp.3), published 2026-11-26 as a GitHub Release artifact. Later `develop` changes are not part of that artifact.                                                                                                                                              |
| **Current Development Snapshot** | The `develop` branch contains changes after the published artifact and is not a new release. Its `VERSION`/`package.json` metadata is `2.0.0-tp.2`; that is snapshot metadata, not the published release version.                                                                                                                               |
| **Installed Host Acceptance**    | Official supported scope: OpenCode CLI/Server `2.2.5` on macOS arm64 (reference Node.js `22.22.2`). Claude Code and Codex are experimental; native end-to-end acceptance is `NOT_VERIFIED`. Other OpenCode versions/platforms are compatible-unverified. Tracked in #1196 and host-probe records; command availability alone is not acceptance. |
| **Production Readiness**         | Not complete. The published artifact is a technical preview, not a GA release.                                                                                                                                                                                                                                                                  |

> **Published predecessor (historical):** [`v2.0.0-tp.3`](https://github.com/koeppben23/governed-runtime/releases/tag/v2.0.0-tp.3)
> was published on 2026-11-26 as a GitHub Release artifact. The `develop`
> snapshot remains `2.0.0-tp.2` until the next release cut synchronizes the
> version metadata. The release remains a prerelease, so GitHub's
> `/releases/latest` link stays on the last non-prerelease release
> (`v1.2.0-tp.2`); use the direct release link above. `v2.0.0-tp.3` is **not
> recommended as an installation or rollback target**; use a matching
> `develop` build for evaluation or the corrected successor once published.
> For executable steps bound to that historical artifact, use the
> [v2.0.0-tp.3 version-bound installation guide](./docs/release-v2.0.0-tp.3.md).
> See [Documentation Channels](./docs/documentation-channels.md) for the release
> vs `develop` documentation boundary.

> **OpenCode V2 status:** the V2-only port (#1169/#1190) and the native Desktop
> Workbench (#1207) are merged on `develop`. Remaining #1196 product and
> accessibility gates are tracked separately. Desktop commands and the
> read-only ComposerPill are documented in the command surface; the GUI artifact
> evidence remains bound to its installed bundle hash. Command availability
> alone is not installed-host acceptance, and this is not a GA release claim.

V2 must preserve V1 capabilities and governance guarantees, including
policy-permitted autonomous workflows and fully automatic independent AI review.
Explicit interactive and authorized autonomous activation are separate required
paths; human approvals remain policy-dependent. See
[ADR-010](./docs/decisions/010-host-neutral-opt-in-governance.md), amendment of 2026-11-02.

FlowGuard provides deterministic workflow control, evidence gates, audit trails,
and policy-bound decisions around AI-assisted engineering hosts. OpenCode is the
official primary reference integration and provides the strongest enforcement
path through its synchronous plugin, with recorded native end-to-end acceptance
scoped to OpenCode CLI/Server `2.2.5` on macOS arm64. Claude Code and Codex are
experimental integrations with MCP, hooks, and native packaging and
hook-gated, platform-limited guarantees; their native end-to-end acceptance
remains `NOT_VERIFIED` and they are not part of the official supported scope.
See the [Host Support Scope](./docs/support-model.md).

### Enforcement boundaries

- Installed Desktop product and accessibility acceptance is tracked in #1196;
  command availability alone is not acceptance.
- OpenCode's public APIs do not currently guarantee the integrity of the final
  tool-result bytes consumed by the reviewer (R4, `NOT_SUPPORTED`). See
  [Platform Limitations](./docs/platform-limitations.md) for the trusted-plugin
  boundary and host-specific guarantees. Untrusted co-installed plugins are
  outside the supported boundary, and a native command alone does not prove
  human identity.
- `/start` activates governance; `/hydrate` does not.
- The standalone CLI wrappers (`flowguard run`, `flowguard serve`) are
  experimental. For production headless workflows, use OpenCode directly
  (`opencode run`, `opencode serve`).
- In headless or non-interactive execution, FlowGuard does not rely on follow-up
  questions: missing safety-critical inputs fail closed with explicit blocked
  reasons.
- FlowGuard is filesystem-first and offline-capable by default. Network-dependent
  surfaces are explicit: `/review url=...` HTTPS content loading, remote JWKS via
  `jwksUri`, and Claude Code HTTP hook mode's localhost listener.

## Installation & Licensing

### Installation

FlowGuard has two separate installation entry paths. Choose the path that
matches the artifact you are using; the unreleased `develop` safety behavior is
not part of the published `v2.0.0-tp.3` artifact.

#### Path A — Published release artifact (`v2.0.0-tp.3`)

> **Not recommended for new installations or rollback.** This historical
> artifact contains older dependency versions and is retained for reference and
> existing-installation guidance. Use a matching `develop` build for evaluation
> or the corrected successor release once published.

The published predecessor is
[`v2.0.0-tp.3`](https://github.com/koeppben23/governed-runtime/releases/tag/v2.0.0-tp.3),
distributed via GitHub Releases as `flowguard-core-2.0.0-tp.3.tgz` with
`checksums.sha256`. Follow
the [version-bound installation guide for v2.0.0-tp.3](./docs/release-v2.0.0-tp.3.md)
for the complete checksum-first procedure for that exact artifact. Keep the
tarball and `checksums.sha256` in the same directory (or pass absolute paths);
missing or mismatched checksum evidence blocks installation.

The published `v2.0.0-tp.3` artifact does **not** include the unreleased
`develop` safety changes: it rejects `--dry-run`, `doctor --strict`, and
`--allow-policy-downgrade`, does not require an explicit `--install-scope`, and
its `--force` reinstall overwrites `policy.defaultMode` with the CLI value
(default `team`) instead of preserving the existing policy. Do not rely on
those Wave 1/2B guarantees with this artifact; pass the existing policy mode
explicitly (and back up `flowguard.json`) if reinstalling with `--force`.

```bash
TARBALL=./flowguard-core-2.0.0-tp.3.tgz
CHECKSUMS=./checksums.sha256
EXPECTED_SHA256="$(node -e 'const fs=require("fs"),path=require("path");const [t,m]=process.argv.slice(1);const name=path.basename(t);const lines=fs.readFileSync(m,"utf8").split(/\r?\n/).filter(l=>l.trim().length>0);const entries=lines.map(l=>{const x=/^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(l.trim());return x?{hash:x[1].toLowerCase(),file:x[2]}:null});if(entries.some(e=>e===null))process.exit(1);const target=entries.filter(e=>path.basename(e.file)===name);if(target.length!==1)process.exit(1);process.stdout.write(target[0].hash);' "$TARBALL" "$CHECKSUMS")" &&
ACTUAL_SHA256="$(sha256sum "$TARBALL" | cut -d' ' -f1)" &&
test "$ACTUAL_SHA256" = "$EXPECTED_SHA256" &&
npx --package ./flowguard-core-2.0.0-tp.3.tgz flowguard install \
  --host opencode --install-scope repo \
  --core-tarball ./flowguard-core-2.0.0-tp.3.tgz \
  --checksums-file ./checksums.sha256 --no-restart-host
```

On Windows PowerShell, the same fail-closed sequence is:

```powershell
$TARBALL = '.\flowguard-core-2.0.0-tp.3.tgz'
$lines = @(Get-Content .\checksums.sha256 | Where-Object { $_.Trim().Length -gt 0 })
$entries = @($lines | ForEach-Object {
  if ($_ -match '^([0-9a-fA-F]{64})\s+\*?(.+)$') {
    [pscustomobject]@{ Hash = $Matches[1].ToLowerInvariant(); File = $Matches[2] }
  } else { throw 'Malformed checksum manifest line' }
})
$target = @($entries | Where-Object {
  [System.IO.Path]::GetFileName($_.File) -eq [System.IO.Path]::GetFileName($TARBALL)
})
if ($target.Count -ne 1) {
  throw 'Checksum manifest must contain exactly one entry for the target tarball'
}
$expected = $target[0].Hash
$actual = (Get-FileHash $TARBALL -Algorithm SHA256).Hash.ToLowerInvariant()
if ($actual -eq $expected) {
  npx --package ./flowguard-core-2.0.0-tp.3.tgz flowguard install `
    --host opencode --install-scope repo `
    --core-tarball ./flowguard-core-2.0.0-tp.3.tgz `
    --checksums-file ./checksums.sha256 --no-restart-host
} else {
  throw 'Checksum verification failed'
}
```

Use the same `--host` and `--install-scope` for verification:
`npx --package ./flowguard-core-2.0.0-tp.3.tgz flowguard doctor --host opencode --install-scope repo`.
The full guide also covers prerequisites, verification status, reinstall, and
uninstall for this artifact. The published tag is immutable; the version-bound
guide is a documentation supplement on `develop` and is not rewritten by the
version generator.

#### Path B — Develop snapshot (unreleased, not `v2.0.0-tp.3`)

Use [Installation](./docs/installation.md) and
[Quick Start](./docs/quick-start.md) only with a FlowGuard build from the
matching `develop` commit (tarball name `flowguard-core-{version}.tgz` and its
matching `checksums.sha256`). Those documents describe the unreleased `develop`
command surface, including `--dry-run`, `doctor --strict`, the mandatory
`--install-scope`, policy-preserving `--force`, and
`--allow-policy-downgrade`. Those behaviors were added after `v2.0.0-tp.3` was
published and do not apply to that artifact.

`flowguard` is invoked through `npx --package <tarball>` and is not added to
PATH by installation. For repository scope, change into the target repository
root first: relative target paths and relative artifact paths resolve against
the current working directory.

`doctor` checks installation/configuration integrity separately from native
host registration and operational readiness: installed files do not prove that
the host loaded the plugin or that governance was activated. See
[docs/installation.md](./docs/installation.md) and
[docs/host-installation.md](./docs/host-installation.md) for develop-snapshot
host-specific install, upgrade, recovery, and uninstall commands.

### Developer / Dogfood Install from Source

For a local checkout, use the release-equivalent package path in the canonical
[Dogfood Installation Guide](./docs/development/debugging.md).
It uses an isolated playground and `--install-scope repo`, rather than changing
the developer's global host configuration.

### Licensing

FlowGuard is proprietary software. The repository is public for evaluation, but
the [LICENSE](./LICENSE) grants viewing rights for evaluation only. It does not
grant a general right to use, copy, modify, or distribute the Work; prior
written permission from the copyright holder is required. Distribution and
support terms are documented in
[docs/distribution-model.md](./docs/distribution-model.md).

## Documentation & Architecture

### Documentation

| Document                                                             | Description                                                            |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| [Installation](./docs/installation.md)                               | Install and configure FlowGuard                                        |
| [Quick Start](./docs/quick-start.md)                                 | First governed OpenCode session and command walkthrough                |
| [Commands](./docs/commands.md)                                       | Command reference                                                      |
| [Desktop GUI Companion](./docs/desktop.md)                           | Desktop commands, Workbench and read-only ComposerPill                 |
| [Phases](./docs/phases.md)                                           | Workflow phases and gates                                              |
| [Policies](./docs/policies.md)                                       | Solo, Team, Team-CI, Regulated modes                                   |
| [Independent Review](./docs/independent-review.md)                   | Review obligations, subagent attestation, and `/review` evidence model |
| [ProofGraph](./docs/proofgraph.md)                                   | Claims, evidence relations, and residual uncertainty                   |
| [Profiles](./docs/profiles.md)                                       | Tech stack profiles                                                    |
| [Archive](./docs/archive.md)                                         | Session archiving                                                      |
| [Enterprise Readiness](./docs/enterprise-readiness.md)               | Consolidated threat model and control boundaries                       |
| [Security Assurance](./docs/security-assurance.md)                   | Executable security gates, evidence, and explicit limits               |
| [Configuration](./docs/configuration.md)                             | Configuration reference                                                |
| [Troubleshooting](./docs/troubleshooting.md)                         | FAQ and error handling                                                 |
| [Architecture](./docs/architecture/architecture-diagram.md)          | Architecture layers, three governed flows, SSOT, proof surfaces        |
| [Development Guide](./docs/development/index.md)                     | Contributor navigation, setup, debugging, and architecture guidance    |
| [Developer Architecture Map](./docs/development/architecture-map.md) | Where a change belongs, owning modules, and enforced checks            |
| [Testing Strategy](./docs/testing-strategy.md)                       | Test tiers, CI jobs, performance budgets                               |
| [API Reference](https://koeppben23.github.io/governed-runtime/)      | TypeScript API reference (TypeDoc, GitHub Pages)                       |

### Product Documentation

| Document                                     | Audience         | Notes                                                                                                                                                                                              |
| -------------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [PRODUCT_IDENTITY.md](./PRODUCT_IDENTITY.md) | Product overview | Architecture, capabilities, limitations                                                                                                                                                            |
| [AGENTS.md](./AGENTS.md)                     | Development repo | Local contributor notes for this repository. NOT the source of installed mandates — end users receive `flowguard-mandates.md`, which is rendered from `src/templates/mandates.ts` at install time. |

### Architecture Principles

1. **Fail-closed** — ambiguity blocks, never guesses
2. **Deterministic** — same state + input = same result
3. **Pure machine** — no side effects in transition logic
4. **Evidence-first** — every phase produces verifiable artifacts
5. **LLM-agnostic** — works with any model
6. **Zero-bridge** — same process, no subprocess shell-out
7. **Tamper-evident audit** — hash-chained, append-only, within the documented trust boundary
8. **Policy-bound** — every decision traced to a policy version

### Canonical Import Paths

| Entry Point                                  | Purpose                                                                 |
| -------------------------------------------- | ----------------------------------------------------------------------- |
| `@flowguard/core`                            | Core schemas, machine/policy APIs, audit/archive verification, logging  |
| `@flowguard/core/integration`                | Host integration surfaces and named tool definitions                    |
| `@flowguard/core/integration/tools`          | Individual tool definitions and shared integration helpers              |
| `@flowguard/core/integration/plugin`         | Native OpenCode V2 plugin definition                                    |
| `@flowguard/core/integration/governance-rpc` | Typed governance RPC contract schemas and `FlowGuardGovernance` methods |
| `@flowguard/core/integration/tui-plugin`     | Optional OpenCode TUI workflow chooser plugin                           |
| `@flowguard/core/testing`                    | Test utilities (`createTestContext`)                                    |
| `@flowguard/core/tsa`                        | RFC 3161 timestamp authority providers                                  |

> Some exports, such as `SessionState`, are runtime Zod schemas.
> Use `z.infer<typeof SessionState>` for the corresponding TypeScript type
> unless a separate exported type exists.

### Policy Resolution APIs

| Use Case                                | API                                                 |
| --------------------------------------- | --------------------------------------------------- |
| Static preset lookup                    | `getPolicyPreset(mode)`                             |
| Runtime-aware with CI degradation       | `resolvePolicyWithContext(mode, ciContext?).policy` |
| Snapshot-based authoritative resolution | `resolvePolicyFromSnapshot(snapshot)`               |
| Hydrate lifecycle (full pipeline)       | `resolvePolicyForHydrate(opts)`                     |

## Development & Engineering Assurance

New to the codebase? Start with the
[Development Guide](./docs/development/index.md). It routes to the
[Developer Architecture Map](./docs/development/architecture-map.md), which maps
change types to owning modules and checks, and to
[Your First Change](./docs/development/first-change.md), an additive walkthrough.
Public versus internal extension boundaries and contribution paths are in
[Contributor Extension Points](./docs/development/extension-points.md).
Setup, debugging, and command selection are owned there and by
[docs/testing-strategy.md](./docs/testing-strategy.md); `package.json` is the
executable script authority.

### CI Jobs

The required `ci-gate` check aggregates the merge-blocking jobs: `unit` (unit,
scripts, and assertion-conformance tests), `scripts-windows`, `critical-windows`,
`coverage`, `integration-perf`, `provider-conformance`, `regulated-e2e`,
`doc-drift`, `runtime-compat`, `onboarding-smoke`, `cross-version-rollback`,
`smoke`, and `public-api-examples`. Branch protection additionally requires `typecheck`,
`lint`, `format`, `architecture`,
`build`, `build-clean`, `actionlint`, `secrets-scan`,
`security-policy`, `independent-review-e2e`, the cross-platform `install-verify`
jobs, `Validate Commit Messages`
(`.github/workflows/conventional-commits.yml`), and `audit` and `codeql-sast`
(`.github/workflows/security.yml`). What each security gate proves, and what it
does not, is documented in
[Security Assurance](./docs/security-assurance.md).

The test-focused job-to-script table lives in
[Testing Strategy](./docs/testing-strategy.md); the PR-CI workflow definition is
[`.github/workflows/ci.yml`](./.github/workflows/ci.yml), and the full
required-check contract is
[`.github/BRANCH-PROTECTION.md`](./.github/BRANCH-PROTECTION.md).

### Releases

`main` is the canonical release authority and is protected. Releases are
PR-first: a `v*` tag must point at a commit already contained in `origin/main`.
The full release process, artifact contents, integrity verification, and support
lifecycle are owned by [docs/release-policy.md](./docs/release-policy.md); see
[CONTRIBUTING.md](./CONTRIBUTING.md) for release branch conventions.

See [CONTRIBUTING.md](./CONTRIBUTING.md) for authorized-contributor guidelines.
