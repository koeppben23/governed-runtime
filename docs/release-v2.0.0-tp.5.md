# FlowGuard v2.0.0-tp.5 — Technical Preview Release Guide

> **Version-bound release guide.** This guide describes the `v2.0.0-tp.5`
> Technical Preview artifact. The immutable artifact and checksums are published
> by the protected `v*` tag workflow; until that workflow completes, `v2.0.0-tp.3`
> remains the last published artifact and is retained only as historical
> reference. The immutable tag `v2.0.0-tp.4` is an unpublished candidate whose
> release gate failed; it is not a published release or rollback target.

## Release Facts

| Item       | Value                                                                                                                                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Version    | `2.0.0-tp.5` — Technical Preview (GitHub prerelease)                                                                                                                                                                               |
| Tag        | [`v2.0.0-tp.5`](https://github.com/koeppben23/governed-runtime/releases/tag/v2.0.0-tp.5)                                                                                                                                           |
| Tarball    | `flowguard-core-2.0.0-tp.5.tgz`                                                                                                                                                                                                    |
| Checksums  | `checksums.sha256` published with the same GitHub Release                                                                                                                                                                          |
| Host scope | Official reference integration: OpenCode CLI/Server `2.2.5` on macOS arm64 (recorded reference environment: Node.js `22.22.2`, npm `10.9.7`). Claude Code and Codex are experimental; native end-to-end acceptance `NOT_VERIFIED`. |
| Supersedes | `v2.0.0-tp.4` (failed release-gate candidate, unpublished; immutable tag retained)                                                                                                                                                 |
| Historical | `v2.0.0-tp.3` (historical; not recommended for new installations or rollback)                                                                                                                                                      |

See [Host Support Scope](./support-model.md) for the canonical host support
projection. OpenCode is the official primary reference integration. Claude Code
and Codex are experimental and are not part of the official supported scope.
OpenCode Desktop, other OpenCode versions/platforms and Desktop acceptance
remain outside this recorded scope unless separately evidenced. R2 remains
`NOT_VERIFIED`, R4 remains `NOT_SUPPORTED`, and this release is a Technical
Preview, not a GA claim.

## Prerequisites

- Node.js `^22.19.0 || ^24.0.0` (22.19+ within 22.x, or 24.x; Node 20, 23, 25 and 26 are not supported). Node.js `22.22.2` is the recorded reference environment.
- npm 10.x or 11.x
- OpenCode CLI/Server `2.2.5` on macOS arm64 for the official reference scope
- `git` (FlowGuard requires a git worktree; missing git blocks `/start`)

## Security Notes

`v2.0.0-tp.5` uses the corrected `cross-spawn` `7.1.2` production dependency.
The `tar` advisory set in the production dependency tree remains covered only by
the time-boxed exception expiring **2027-01-15** in
[Security Assurance](./security-assurance.md); it is not a vulnerability-free
statement and does not auto-renew. The published historical `v2.0.0-tp.3`
artifact is not recommended for new installations or rollback.

## Install and Verify

The commands below use only supported options. The CLI is invoked through
`npx --package <tarball>`; installation does not add `flowguard` to `PATH`.
Run from the target repository root for repository scope.

### 1. Download and Verify Before Any `npx` Execution

Download `flowguard-core-2.0.0-tp.5.tgz` and `checksums.sha256` from the
[`v2.0.0-tp.5` GitHub Release](https://github.com/koeppben23/governed-runtime/releases/tag/v2.0.0-tp.5)
into the target repository root. Verify the checksum manually **before the first `npx` execution**; the installer re-checks the same checksum evidence before writing artifacts. Pass `--checksums-file <path>` when the manifest is not next to the tarball.

```bash
TARBALL=./flowguard-core-2.0.0-tp.5.tgz
CHECKSUMS=./checksums.sha256
EXPECTED_SHA256="$(node -e 'const fs=require("fs"),path=require("path");const [t,m]=process.argv.slice(1);const name=path.basename(t);const lines=fs.readFileSync(m,"utf8").split(/\r?\n/).filter(l=>l.trim().length>0);const entries=lines.map(l=>{const x=/^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(l.trim());return x?{hash:x[1].toLowerCase(),file:x[2]}:null});if(entries.some(e=>e===null))process.exit(1);const target=entries.filter(e=>path.basename(e.file)===name);if(target.length!==1)process.exit(1);process.stdout.write(target[0].hash);' "$TARBALL" "$CHECKSUMS")" &&
ACTUAL_SHA256="$(sha256sum "$TARBALL" | cut -d' ' -f1)" &&
test "$ACTUAL_SHA256" = "$EXPECTED_SHA256" &&
npx --package ./flowguard-core-2.0.0-tp.5.tgz flowguard install \
  --host opencode --install-scope repo \
  --core-tarball ./flowguard-core-2.0.0-tp.5.tgz \
  --checksums-file ./checksums.sha256 --no-restart-host
```

On macOS replace `sha256sum "$TARBALL"` with `shasum -a 256 "$TARBALL"`.
On Windows compare `Get-FileHash .\flowguard-core-2.0.0-tp.5.tgz -Algorithm SHA256`
with the single well-formed entry for that tarball and reject malformed or
duplicate entries. The same fail-closed PowerShell sequence is:

```powershell
$TARBALL = '.\flowguard-core-2.0.0-tp.5.tgz'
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
  npx --package ./flowguard-core-2.0.0-tp.5.tgz flowguard install `
    --host opencode --install-scope repo `
    --core-tarball ./flowguard-core-2.0.0-tp.5.tgz `
    --checksums-file ./checksums.sha256 --no-restart-host
} else {
  throw 'Checksum verification failed'
}
```

### 2. Verify Installation and Readiness

Use the same host and scope for `doctor` and `uninstall`:

```bash
npx --package ./flowguard-core-2.0.0-tp.5.tgz flowguard doctor \
  --host opencode --install-scope repo
npx --package ./flowguard-core-2.0.0-tp.5.tgz flowguard doctor \
  --host opencode --install-scope repo --strict
```

`doctor --strict` requires every installation/configuration check to pass;
runtime/trust readiness remains explicitly `NOT_VERIFIED` unless a runtime probe
proves it. Installation does not activate governance.

### 3. Activate Governance and Complete the First Governed Workflow

Start the native OpenCode session and follow the governed flow:

```text
/start
/task Add a short README note explaining how to run the test suite
/plan
/approve
/implement
/approve
/export
```

`/start` activates governance; `/hydrate` only reloads an already authorized
session and cannot activate a new session. `/plan` and `/implement` run the
independent review obligations; human approval gates remain explicit under the
active policy. `/export` materializes the verifiable export and completes the
session only after export evidence persists.

### 4. Verify a Session

```bash
npx --package ./flowguard-core-2.0.0-tp.5.tgz flowguard inspect
# Replace with the persisted OpenCode host-session ID shown by the list
SESSION_ID='paste-session-id-from-the-list'
npx --package ./flowguard-core-2.0.0-tp.5.tgz flowguard inspect --session "$SESSION_ID"
```

For native OpenCode sessions, this is the persisted OpenCode host-session ID,
not the internal FlowGuard session UUID.

### 5. Reinstall, Recover and Uninstall

Reinstall with the same host/scope and `--force`; existing policy mode is
preserved unless a policy change is explicitly authorized:

```bash
npx --package ./flowguard-core-2.0.0-tp.5.tgz flowguard install \
  --host opencode --install-scope repo \
  --core-tarball ./flowguard-core-2.0.0-tp.5.tgz \
  --checksums-file ./checksums.sha256 --force
```

Uninstall removes only provably managed OpenCode artifacts and preserves
customer configuration and nonempty dependency directories:

```bash
npx --package ./flowguard-core-2.0.0-tp.5.tgz flowguard uninstall \
  --host opencode --install-scope repo
```

See [Installation](./installation.md), [Quick Start](./quick-start.md),
[Host Installation](./host-installation.md) and
[Documentation Channels](./documentation-channels.md) for the complete
version-bound and `develop` documentation boundary.
