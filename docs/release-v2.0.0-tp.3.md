# FlowGuard v2.0.0-tp.3 — Published Artifact Guide

> **Not recommended for new installations or rollback.** This historical artifact
> is retained for reference and existing-installation guidance. It contains older
> security-relevant dependency versions and predates later safety changes. Use a
> matching `develop` build for evaluation or the corrected successor release once
> published. The published tag and artifact remain unchanged.

> **Version-bound documentation supplement.** This guide describes the immutable
> published artifact `v2.0.0-tp.3` (GitHub Releases, published 2026-11-26). It
> lives on `develop` so the published tag is not modified; the snapshot version
> generator excludes this file and never rewrites its fixed artifact version.

The published `v2.0.0-tp.3` tag source predates the publication metadata and
its quick-start describes a pre-publication development build. Use this guide
for the actual installed artifact contract instead of mixing it with
`develop` instructions.

## Release Facts

| Item       | Value                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------- |
| Tag        | [`v2.0.0-tp.3`](https://github.com/koeppben23/governed-runtime/releases/tag/v2.0.0-tp.3)                      |
| Tarball    | `flowguard-core-2.0.0-tp.3.tgz`                                                                               |
| Checksums  | `checksums.sha256` published with the same GitHub Release                                                     |
| Published  | 2026-11-26                                                                                                    |
| Channel    | Technical Preview (GitHub prerelease)                                                                         |
| Host scope | OpenCode V2 primary; this guide uses repository-scoped OpenCode installation and does not activate governance |

## What v2.0.0-tp.3 Does Not Include

The Wave 1 and Wave 2B safety improvements on `develop` were added after this
artifact was published. They are **not** available in `v2.0.0-tp.3`, and their
guarantees must not be assumed for this artifact:

- No `--dry-run` preview; the option is rejected as unknown.
- No `doctor --strict` installation gate; `--strict` is rejected as unknown.
- No mandatory `--install-scope` enforcement; the artifact defaults to `global`
  when the option is omitted. Always pass `repo` or `global` explicitly so the
  install, `doctor`, and uninstall target the same place.
- No effective-protection central minimum enforcement. This artifact compares
  central policy modes with the historical numeric rank; it does not reject
  `team-ci` in CI against a central `team` floor and does not re-check frozen
  policies by effective dimensions.
- No policy-preserving `--force` reinstall and no `--allow-policy-downgrade`
  guard. On `v2.0.0-tp.3`, a `--force` reinstall writes
  `policy.defaultMode = <--policy-mode value>` into the existing
  `flowguard.json`; because the CLI default is `team`, omitting `--policy-mode`
  can weaken a stricter existing policy. Pass the existing policy mode
  explicitly (and back up `flowguard.json`) before reinstalling.

## Prerequisites

- Node.js **22.22.2** is the recorded reference environment (the tag's
  `.node-version`). The historical `engines` field in `package.json` declares
  `^20.0.0 || ^22.0.0 || ^24.0.0`, but non-optional runtime dependencies in the
  tag lockfile (`@effect/platform-node` 4.1.0,
  `@effect/platform-node-shared` 4.1.0, and `undici` 8.13.1, pulled transitively
  through `@opencode/plugin` 2.3.2 and `@opencode/util` 2.3.2) require Node.js
  `>=22.19.0`. Do not use Node.js 20 or Node.js 22 below 22.19.0. Node.js 24.x
  is declared by the engines range, but runtime compatibility with this
  artifact is not independently verified beyond the 22.22.2 reference
  environment; other Node 22.x versions above the dependency floor are likewise
  not independently verified.
- npm 10.x.
- OpenCode V2. OpenCode 1.x is not supported by this artifact. The immutable
  `v2.0.0-tp.3` tag records its own host baseline under `.sdk-baselines/opencode/`
  (`@opencode/plugin` and `@opencode/client` 2.3.2; CLI smoke candidate
  `@opencode/cli` 2.2.5); do not substitute the newer `develop` baseline values
  from [Native OpenCode Host Baseline](./native-host-baseline.md).

## Install and Verify

The commands below use only options supported by `v2.0.0-tp.3`. The CLI is
invoked through `npx --package <tarball>`; installation does not add
`flowguard` to `PATH`. Run from the target repository root so the
repository-scoped target is `.opencode/`.

### 1. Download and Verify the Artifact Before Any `npx` Execution

Download `flowguard-core-2.0.0-tp.3.tgz` and `checksums.sha256` from the
[`v2.0.0-tp.3` GitHub Release](https://github.com/koeppben23/governed-runtime/releases/tag/v2.0.0-tp.3)
into the target repository root and keep both files together. Verify the
checksum manually **before the first `npx` execution**:

```bash
cd /path/to/your-repository &&
TARBALL=./flowguard-core-2.0.0-tp.3.tgz
CHECKSUMS=./checksums.sha256
EXPECTED_SHA256="$(node -e 'const fs=require("fs"),path=require("path");const [t,m]=process.argv.slice(1);const name=path.basename(t);const lines=fs.readFileSync(m,"utf8").split(/\r?\n/).filter(l=>l.trim().length>0);const entries=lines.map(l=>{const x=/^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(l.trim());return x?{hash:x[1].toLowerCase(),file:x[2]}:null});if(entries.some(e=>e===null))process.exit(1);const target=entries.filter(e=>path.basename(e.file)===name);if(target.length!==1)process.exit(1);process.stdout.write(target[0].hash);' "$TARBALL" "$CHECKSUMS")" &&
ACTUAL_SHA256="$(sha256sum "$TARBALL" | cut -d' ' -f1)" &&
test "$ACTUAL_SHA256" = "$EXPECTED_SHA256"
```

On macOS replace `sha256sum "$TARBALL"` with `shasum -a 256 "$TARBALL"`. On
Windows, compare `Get-FileHash .\flowguard-core-2.0.0-tp.3.tgz -Algorithm SHA256`
with the single well-formed manifest entry for that tarball and reject malformed
or duplicate entries. Stop if verification fails. The installer also verifies
the same checksum evidence before writing managed artifacts.

### 2. Install for Repository-Scoped OpenCode

```bash
npx --package ./flowguard-core-2.0.0-tp.3.tgz flowguard install \
  --host opencode --install-scope repo \
  --core-tarball ./flowguard-core-2.0.0-tp.3.tgz \
  --checksums-file ./checksums.sha256 --no-restart-host
```

`--no-restart-host` keeps verification read-only for an isolated evaluation.
Omit it only when you want the artifact to attempt restarting a running
OpenCode service. Installation writes files but does not activate governance.

### 3. Verify the Installed Artifact

```bash
npx --package ./flowguard-core-2.0.0-tp.3.tgz flowguard doctor \
  --host opencode --install-scope repo
```

Use the same host and scope as the install. For `v2.0.0-tp.3`, do not add
`--strict` (that option was introduced after this artifact). The command must
exit `0` and report `Status: HEALTHY` or `Status: HEALTHY_WITH_WARNINGS`.
`Status: NOT_VERIFIED` or a non-zero exit means the installation is not
verified. This artifact still reports runtime/trust readiness as
`NOT_VERIFIED`; file installation does not prove host plugin load or active
governance.

OpenCode V2 watches plugin/config changes; use `/reload` to force rediscovery.
Installed Desktop/product and accessibility acceptance remains tracked in
#1196 and is not claimed by this guide.

### 4. Activate Governance and Complete the First Governed Workflow

Installation does not activate governance. After the host has loaded the
installed plugin, open the repository root in OpenCode and activate governance
explicitly in the root session:

```text
/start
```

`/start` is the native activation command; an optional single argument selects a
policy mode supported by this artifact (for example `/start regulated`).
`/hydrate` only reloads an already authorized session and cannot activate
governance; do not use `/hydrate` as an activation substitute.

The first governed ticket workflow runs in this order:

`/start` → `/task` → `/plan` → `/approve` → `/implement` → `/approve` → `/export`.

1. `/start` — activate governance for this root session.
2. `/task` — record the governed task. A small concrete first task for most
   repositories is `/task Add a short README note explaining how to run the test suite`.
3. `/plan` — generate the plan and run its independent review loop.
4. `/approve` — approve the plan at `PLAN_REVIEW`.
5. `/implement` — implement the approved plan; FlowGuard runs validation and the
   independent implementation review.
6. `/approve` — approve the evidence gate at `EVIDENCE_REVIEW`; this advances
   only to `EXPORT_READY` and does not complete the workflow.
7. `/export` — materialize and persist the verifiable completion export. The
   workflow reaches `COMPLETE` only after `EXPORT_MATERIALIZED` evidence is
   persisted; in regulated mode the mandatory regulated archive is created and
   verified as part of that completion chain.

Verify completion after `/export`:

1. In OpenCode, `/status` must report `COMPLETE` with persisted export evidence.
2. From the repository root, list the workspace sessions with the same artifact:

```bash
npx --package ./flowguard-core-2.0.0-tp.3.tgz flowguard inspect
```

Copy the session identifier from the `SESSION ID` column for the session you
just completed, assign it to `SESSION_ID`, and run the single-session compliance
report. For native OpenCode sessions, this is the persisted OpenCode
host-session ID, not the internal FlowGuard session UUID.

```bash
SESSION_ID='paste-session-id-from-the-list'
npx --package ./flowguard-core-2.0.0-tp.3.tgz \
  flowguard inspect --session "$SESSION_ID"
```

The inspect report verifies the session audit chain and compliance evidence
read-only. A successful `/approve` at `EVIDENCE_REVIEW` alone is not workflow
completion.

## Reinstall and Uninstall

Before a `--force` reinstall, read `policy.defaultMode` from
`.opencode/flowguard.json` and pass the same value to `--policy-mode`
(`solo`, `team`, `team-ci`, or `regulated`). On `v2.0.0-tp.3` there is no
policy-preservation or downgrade guard; omitting `--policy-mode` resets the
policy to the CLI default `team`.

```bash
POLICY_MODE="$(node -p 'JSON.parse(require("fs").readFileSync(".opencode/flowguard.json","utf8")).policy.defaultMode')"
npx --package ./flowguard-core-2.0.0-tp.3.tgz flowguard install \
  --host opencode --install-scope repo \
  --core-tarball ./flowguard-core-2.0.0-tp.3.tgz \
  --checksums-file ./checksums.sha256 \
  --policy-mode "$POLICY_MODE" --force --no-restart-host
```

To remove the repository-scoped installation, use the same host and scope:

```bash
npx --package ./flowguard-core-2.0.0-tp.3.tgz flowguard uninstall \
  --host opencode --install-scope repo
```

For a `develop` build with the unreleased safety fixes, use
[Installation](./installation.md), [Quick Start](./quick-start.md), and
[Upgrade and Rollback](./upgrade-rollback.md) from the matching commit instead.
See [Documentation Channels](./documentation-channels.md) for the release vs
`develop` boundary.
