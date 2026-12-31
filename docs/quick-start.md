# Quick Start (OpenCode Reference Integration)

This Quick Start documents the `develop` command surface for OpenCode, the
official primary V2 synchronous reference integration. Official native
end-to-end acceptance is scoped to OpenCode CLI/Server `2.2.5` on macOS arm64
(recorded reference environment: Node.js `22.22.2`, npm `10.9.7`). Claude Code
and Codex are experimental integrations: their native end-to-end acceptance
remains `NOT_VERIFIED` and they are not part of the official support scope. See
[Host Support Scope](./support-model.md). This guide is bound to a development
build, not to the published Technical Preview artifact. Authorized evaluators
must use a FlowGuard build from the matching commit. The published artifact
`v2.0.0-tp.3` is historical and is **not recommended for new installations or
rollback**; its
[version-bound guide](./release-v2.0.0-tp.3.md) is retained for reference
alongside [Documentation Channels](./documentation-channels.md). The V2 port
and the native Desktop Workbench (#1207) are merged; remaining
product/accessibility acceptance is tracked in #1196. Desktop
commands and the read-only ComposerPill are documented in the
[Desktop GUI Companion](./desktop.md); GUI evidence remains bound to its
installed bundle hash. The bounded OpenCode 2.2.4 CLI/server parity matrix
remains historical evidence (65/65 on Linux, macOS and Windows); see the
[P0-00 evidence](./host-probes/opencode-v2/p0-00-inactive-parity.md). Current
native API baseline and CLI smoke candidate values are consolidated in
[Native OpenCode Host Baseline](./native-host-baseline.md).
R4 is a documented `NOT_SUPPORTED` trusted-plugin limitation: untrusted
co-installed plugins are outside the supported V2 security boundary, and no
receipt claims tool-result-byte attestation. Use this guide for evaluation, not
as a GA release claim.

## Prerequisites

- Node.js `^22.19.0 || ^24.0.0` (22.19+ within 22.x, or 24.x; Node 20, 23, 25 and 26 are not supported)
- npm 10.x or 11.x
- OpenCode CLI/Server `2.2.5` on macOS arm64 for the official reference scope
  (see [Host Support Scope](./support-model.md)); other
  OpenCode versions and platforms are compatible-unverified
- `git` (FlowGuard requires running inside a git worktree; missing git BLOCKs
  `/start`)

## Installation

This guide targets the `develop` build, not the published Technical Preview
artifact. Authorized evaluators must use a FlowGuard tarball and
`checksums.sha256` from the matching build. The published `v2.0.0-tp.3` artifact
is historical and **not recommended for new installations or rollback**; its
[version-bound guide](./release-v2.0.0-tp.3.md) and
[GitHub Releases](https://github.com/koeppben23/governed-runtime/releases) remain
available for reference and existing installations. Later `develop`
documentation does not describe the published artifact.

### 1. Verify the artifact before its first execution

All commands invoke FlowGuard through `npx` with the verified tarball
(`--package <tarball>`); installation does not add the `flowguard` binary to
PATH. Repository-scoped targets and relative artifact paths resolve against the
current working directory. Change into the repository you want to govern first:

```bash
cd /path/to/your-repository
```

Download `flowguard-core-{version}.tgz` and `checksums.sha256` from the same
approved build into that repository root (or note absolute paths for both files).
The examples below use `./flowguard-core-{version}.tgz` and `./checksums.sha256`
relative to the repository root. Verify the checksum **before the first `npx`
execution**, because `npx` starts package code while resolving the local
tarball:

```bash
TARBALL=./flowguard-core-{version}.tgz
CHECKSUMS=./checksums.sha256
EXPECTED_SHA256="$(node -e 'const fs=require("fs"),path=require("path");const [t,m]=process.argv.slice(1);const name=path.basename(t);const lines=fs.readFileSync(m,"utf8").split(/\r?\n/).filter(l=>l.trim().length>0);const entries=lines.map(l=>{const x=/^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(l.trim());return x?{hash:x[1].toLowerCase(),file:x[2]}:null});if(entries.some(e=>e===null))process.exit(1);const target=entries.filter(e=>path.basename(e.file)===name);if(target.length!==1)process.exit(1);process.stdout.write(target[0].hash);' "$TARBALL" "$CHECKSUMS")" &&
ACTUAL_SHA256="$(sha256sum "$TARBALL" | cut -d' ' -f1)" &&
test "$ACTUAL_SHA256" = "$EXPECTED_SHA256"
```

On macOS, replace `sha256sum "$TARBALL"` with `shasum -a 256 "$TARBALL"`.
On Windows, compare `Get-FileHash .\flowguard-core-{version}.tgz -Algorithm SHA256`
with the single well-formed manifest entry for that tarball and reject malformed
or duplicate entries. Do not continue if verification fails. The installer
re-checks the same checksum evidence before writing artifacts; pass
`--checksums-file <path>` when the checksum file is not next to the tarball.

### 2. Preview, install, and verify by host

Choose the host deliberately. `--install-scope repo` is recommended for an
isolated evaluation; use `--install-scope global` only for a deliberate
user-wide installation. The same scope and `--host` selection must be reused for
`doctor` and `uninstall`.

```bash
# OpenCode (repository scope; dry-run first is optional)
npx --package ./flowguard-core-{version}.tgz flowguard install \
  --host opencode --install-scope repo \
  --core-tarball ./flowguard-core-{version}.tgz \
  --checksums-file ./checksums.sha256 --no-restart-host --dry-run

npx --package ./flowguard-core-{version}.tgz flowguard install \
  --host opencode --install-scope repo \
  --core-tarball ./flowguard-core-{version}.tgz \
  --checksums-file ./checksums.sha256 --no-restart-host

# Claude Code (experimental; native end-to-end acceptance NOT_VERIFIED)
npx --package ./flowguard-core-{version}.tgz flowguard install \
  --host claude-code --install-scope repo \
  --core-tarball ./flowguard-core-{version}.tgz \
  --checksums-file ./checksums.sha256

# Codex (experimental; native end-to-end acceptance NOT_VERIFIED)
npx --package ./flowguard-core-{version}.tgz flowguard install \
  --host codex --install-scope repo \
  --core-tarball ./flowguard-core-{version}.tgz \
  --checksums-file ./checksums.sha256
```

Omit `--no-restart-host` for OpenCode when you want the installer to verify and
restart the exact running service; installation never activates a governance
session. Claude Code and Codex are experimental and require the host-specific
load/trust steps in [Host Installation](./host-installation.md).

### 3. Verify installation and readiness

```bash
npx --package ./flowguard-core-{version}.tgz flowguard doctor \
  --host opencode --install-scope repo
npx --package ./flowguard-core-{version}.tgz flowguard doctor \
  --host claude-code --install-scope repo
npx --package ./flowguard-core-{version}.tgz flowguard doctor \
  --host codex --install-scope repo

# CI installation gate: fail on installation/configuration warnings
npx --package ./flowguard-core-{version}.tgz flowguard doctor \
  --host opencode --install-scope repo --strict
```

The OpenCode path is the official supported path. The Claude Code and Codex
commands above are experimental and their native end-to-end acceptance remains
`NOT_VERIFIED`.

`doctor` separates four readiness levels that are easy to confuse and prints
them explicitly under `Readiness levels:`:

- **Installed:** installed files, checksums, dependencies, and shipped
  executable checks (`INSTALLED`, `INCOMPLETE`, or `NOT_VERIFIED`).
- **Configured:** config validation, policy resolution, and configuration scope
  (`CONFIGURED`, `CONFIGURED_WITH_WARNINGS`, `INVALID`, or `NOT_VERIFIED`).
- **Native host loaded:** whether plugin/marketplace artifacts are configured;
  `doctor` never reports a successful native load from file presence and keeps
  this level `NOT_VERIFIED` unless a runtime probe proves it (`BLOCKED` when
  required artifacts are missing or invalid).
- **Operational readiness:** the running host actually loaded the plugin, the
  required hooks/trust are active, and a session has been explicitly started
  with `/start` or authorized `StartGovernance`. File installation alone never
  proves this readiness; it remains `NOT_VERIFIED` or `BLOCKED`.

A successful install therefore proves installation, not native host
integration. An installed repository without a session is valid: do not start
governance solely to clear a diagnostic. `doctor` repairs by printing a
context-preserving recovery command; execute it only when its reported
condition applies, then rerun `doctor` and verify all four readiness levels.

Default `doctor` exits 0 for `HEALTHY` or `HEALTHY_WITH_WARNINGS`; `--strict`
requires every installation/configuration check to pass and fails on
installation/configuration warnings. Operational runtime/trust warnings remain
explicitly `NOT_VERIFIED` and do not fail the strict installation gate. Both
modes exit non-zero for `NOT_VERIFIED` status or any `missing`, `modified`,
`unmanaged`, `version_mismatch`, or `error` check.

### 4. Upgrade, recover, and uninstall

Run these commands from the target repository root for repository scope, keep
the referenced tarball/checksum files there (or use absolute paths), and use the
same `--host` (`opencode`, `claude-code`, or `codex`) and `--install-scope`
(`repo` or `global`) selected for installation.

- **Upgrade:** download and manually verify the new tarball, then reinstall with
  the same host/scope and `--force`; existing policy is preserved unless you
  explicitly authorize a change. See
  [Upgrade and Rollback](./upgrade-rollback.md).

  ```bash
  npx --package ./flowguard-core-{new}.tgz flowguard install \
    --host <host> --install-scope <repo|global> \
    --core-tarball ./flowguard-core-{new}.tgz \
    --checksums-file ./checksums.sha256 --force
  ```

- **Recover:** read the doctor check detail and recovery plan. Repair the
  reported condition, then rerun `doctor`; a real reinstall/repair using the
  verified `{version}` artifact uses:

  ```bash
  npx --package ./flowguard-core-{version}.tgz flowguard install \
    --host <host> --install-scope <repo|global> \
    --core-tarball ./flowguard-core-{version}.tgz \
    --checksums-file ./checksums.sha256 --force

  npx --package ./flowguard-core-{version}.tgz flowguard doctor \
    --host <host> --install-scope <repo|global>
  ```

  Invalid `flowguard.json` is never migrated: follow
  [Manual Configuration Recovery](./configuration.md#breaking-change-manual-configuration-recovery).

- **Uninstall:** use the same host and scope:

  ```bash
  npx --package ./flowguard-core-{version}.tgz flowguard uninstall \
    --host <host> --install-scope <repo|global>
  ```

  See [Host Installation](./host-installation.md) and
  [Installation](./installation.md#uninstall).

## Start a Session

Open OpenCode and start a governed session:

```
/start
```

`/start` is a native plugin command. Run it in the root session (not in a delegated
subagent session); it prepares the workflow and activates governance for that
session only. Until then OpenCode behaves natively. An optional single argument
selects a policy mode, for example `/start team`.

A fresh successful start enters the **READY** phase. Choose one of three flows.
Repeating `/start` in an ACTIVE root reuses its bound workflow; it does not reset
the phase or establish a new implementation baseline. `/hydrate` reloads an
already authorized session and cannot activate governance or repair missing
authority. Terminal workflows remain terminal: new work requires a distinct
host session and explicit activation, with a trustworthy pre-change worktree
when recovering implementation evidence.

A successful `/export` does not commit the implementation changes. If you start
another FlowGuard session on the same worktree, those uncommitted files are
captured as the new session's baseline and cannot become implementation
evidence, even if you clean and re-apply them. Commit or stash them outside the
session before a new `/start`, or use a clean worktree.

Upgrading an existing installation? Follow the
[manual configuration recovery](./configuration.md#breaking-change-manual-configuration-recovery)
for retired keys; `install --force` does not migrate them.

## Ticket Flow (Full Development Lifecycle)

### 1. Record the Task

```
/task Fix the authentication bug in the login flow
```

Or reference an external Jira ticket:

```
/task https://jira.example.com/browse/PROJ-123
```

The agent adopts the ticket content it can read: title, description and — only for an explicitly
named risk field such as `Risk` with a value of `TRIVIAL`, `STANDARD` or `HIGH-RISK` — that class as
its own `Risk:` line. A bare URL or issue ID is never ticket content, unreadable content (or an
unreadable explicit risk field) fails closed, and `Priority`/`Severity`/`Impact` are never
interpreted as risk classes. Comments, attachments and provider state are not part of this contract.

### 2. Generate a Plan

```
/plan
```

The LLM generates a detailed plan. **The plan then enters an iterative
independent-review loop**: the parent follows the returned invocation using the
native `subagent` tool. FlowGuard authorizes the exact pending dispatch, binds
the actual `flowguard-reviewer` child and validates same-child terminal findings
before they can satisfy review. The primary agent reads the findings and either submits an
`approve` verdict (no further changes), submits a `changes_requested` verdict
with a revised plan (next iteration), or — if the reviewer cannot critique the
plan — receives a BLOCKED `SUBAGENT_UNABLE_TO_REVIEW` and must produce a
substantially-new plan.

The loop converges when the reviewer approves and the plan digest is stable, OR
when the per-mode iteration limit is reached. On convergence, a **Plan Review
Card** is displayed with the full plan, the reviewer findings, and the
recommended next actions.

### 3. Approve the Plan

The Plan Review Card footer lists the available decision commands with short explanations:

- `/approve` — approve the plan if it is complete and acceptable
- `/request-changes` — send the plan back for revision
- `/reject` — stop this task

```
/approve
```

Use `/request-changes` to revise the plan or `/reject` to stop the task.

### 4. Validate (Automatic)

FlowGuard runs the baseline validation checks automatically when the plan is
approved and the phase advances. No command is required; `/check` remains
available as a compatibility surface if checks need to be re-run explicitly.

### 5. Implement

```
/implement
```

`/implement` is end-to-end: it records implementation evidence, auto-runs the
post-implementation validation checks (`IMPL_VALIDATION`), and enters the iterative
independent-review loop (parity with `/plan`): the reviewer subagent is invoked
against the recorded code changes; the agent revises and re-records on
`changes_requested`; convergence advances to `EVIDENCE_REVIEW` — ready for
approval.

### 6. Final Review

```
/approve
```

### 7. Export the Audit Package

```
/export
```

Materializes the required verifiable export and completes the workflow once
export evidence is persisted. Canonical verification requires an authorized raw
auditor package.

The workflow commands (`/ticket`, `/review-decision`, `/validate`,
`/architecture`, `/review`, `/export`, `/archive`, `/abort`, `/continue`) remain
supported for scripts, CI, and advanced workflows. `/hydrate` is a legacy
compatibility command; it is **not** a V2 activation path and must not be used
in place of `/start` or an authorized autonomous `StartGovernance` call.

## Architecture Flow (ADR Creation)

Create an Architecture Decision Record. The flow is symmetric to `/plan`: ADR
authoring runs through the same independent-subagent review loop (F13 parity).

```
/architecture title="Use PostgreSQL for primary storage" adrText="## Context
…
## Decision
…
## Consequences
…"
```

The ADR must include `## Context`, `## Decision`, and `## Consequences` sections
(MADR format). After submission, the reviewer subagent evaluates the ADR against
ADR-specific criteria (Context completeness, Decision concreteness, Consequences
honesty, MADR structure). The agent revises and re-submits on
`changes_requested`. On convergence, the workflow advances to `ARCH_REVIEW`,
where the approval authority selected by the frozen policy decides:

```
/approve
```

(`/approve` at `ARCH_REVIEW` accepts the ADR and writes the MADR artifact;
`/request-changes` returns to `ARCHITECTURE` for further revision; `/reject`
returns the session to `READY`.)

## Peer Review Flow

Generate a peer review report from READY:

```
/review
```

Or review a specific GitHub pull request:

```
/review https://github.com/my-org/my-repo/pull/42
```

## Next Steps

- [Learn about Phases](./phases.md)
- [Understand Policies](./policies.md)
- [Configure FlowGuard](./configuration.md)

## Common Commands

**Product surface (recommended for daily use):**

| Command               | Description                                       |
| --------------------- | ------------------------------------------------- |
| `/start`              | Activate governance for this root session → READY |
| `/task <text or URL>` | Record task (supports external URLs)              |
| `/approve`            | Approve at the current review gate                |
| `/request-changes`    | Request changes at the current review gate        |
| `/reject`             | Reject at the current review gate                 |
| `/check`              | Native scoped check/review turn                   |
| `/export`             | Materialize the verifiable export                 |
| `/why`                | Diagnostic: explain the current next-action       |
| `/status`             | Read-only session view                            |

**Canonical commands:**

| Command                              | Description                                            |
| ------------------------------------ | ------------------------------------------------------ |
| `/hydrate`                           | Reload authorized session; not activation or restart   |
| `/ticket <text or URL>`              | Record task (supports external URLs)                   |
| `/plan`                              | Generate plan                                          |
| `/architecture`                      | Create/revise ADR                                      |
| `/implement`                         | Execute approved plan                                  |
| `/validate`                          | Run validation                                         |
| `/review <PR-URL or branch>`         | Start peer review flow                                 |
| `/continue`                          | Read-only next-action routing                          |
| `/review-decision approve`           | Approve                                                |
| `/review-decision changes_requested` | Request changes                                        |
| `/review-decision reject`            | Reject                                                 |
| `/archive`                           | Archive completed session                              |
| `/abort`                             | Terminate session                                      |
| `/reconcile-mutation-episode`        | Resolve an unobservable host mutation episode          |
| `/resolve-implementation-challenge`  | Record evidence addressing an implementation challenge |

**Native operator/diagnostic commands:**

| Command             | Description                                            |
| ------------------- | ------------------------------------------------------ |
| `/check`            | Run the canonical scoped verification/review turn      |
| `/debug-export`     | Write a bounded, redacted diagnostic snapshot          |
| `/diagnostics`      | Read-only Explorer, review, log and notification views |
| `/recover-capacity` | Release a proven terminal reviewer capacity lock       |
| `/end-governance`   | End governance after safe workflow and audit closure   |

The optional TUI companion adds `/choose-workflow`.

**Desktop companion commands:**

| Command               | Description                                                                   |
| --------------------- | ----------------------------------------------------------------------------- |
| `/choose-workflow`    | Shared TUI/Desktop chooser for workflows and review decisions.                |
| `/flowguard-ui-probe` | Open the read-only Desktop Workbench. Experimental; requires `Panel`/`Slot`.  |
| `/flowguard-inline`   | Refresh the read-only composer status. Experimental; requires `ComposerPill`. |

The Desktop-only commands `/flowguard-ui-probe` and `/flowguard-inline` are not
available on TUI, headless or MCP hosts. See
[Desktop GUI Companion](./desktop.md) for the read-only ComposerPill, optional
API degradation and installed evidence scope.
