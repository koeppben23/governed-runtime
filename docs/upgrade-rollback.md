# Upgrade and Rollback

This document describes how to upgrade FlowGuard and how to rollback to a previous version.

---

## Overview

FlowGuard uses a pre-built proprietary distribution model. Upgrades involve downloading a new release artifact and reinstalling.

---

## Delivery Scope

| Category                    | Description                  | Example                                                |
| --------------------------- | ---------------------------- | ------------------------------------------------------ |
| **Technically Enforced**    | Guarantees by implementation | Zod validation, hash chain                             |
| **Currently Delivered**     | Available in current release | CLI install, uninstall, doctor                         |
| **Optional**                | Can be configured            | Version pinning                                        |
| **Not Covered**             | Intentionally not provided   | Automated upgrades, rollback automation                |
| **Customer Responsibility** | External to FlowGuard        | Artifact archival, testing, compatibility verification |

---

## Upgrade Procedure

### Policy mode preservation

A `--force` reinstall preserves the existing `flowguard.json` policy mode unless
`--policy-mode` is supplied explicitly. Lowering to a weaker or incomparable
protection level requires both `--policy-mode` and `--allow-policy-downgrade`;
a downgrade below a configured central minimum is always rejected. Central
minimum enforcement uses effective protection dimensions, including configured
overrides, and applies to preserved as well as changed policy configurations.

### Standard Upgrade

**OpenCode V2 fresh-install exception:** the installer does not migrate V1
FlowGuard wrappers, global mandate registrations or obsolete ownership
manifests. Before replacing them, archive the old installation/configuration and
governance evidence byte-for-byte and verify the archive. Remove only confirmed
obsolete FlowGuard registrations, preserving customer settings, then install
fresh. `--force` is not an old-format adapter, and the new uninstaller refuses
obsolete installations instead of cleaning them destructively. See the
[native installation boundary](./installation.md#native-v2-layout-and-fresh-install-boundary).
The standard reinstall below applies only to the current install format.

For a running OpenCode process that already reports a failed `@flowguard/core`
import, a successful file installation or `/reload` does not establish recovery.
Use the [native load recovery procedure](./installation.md#native-v2-layout-and-fresh-install-boundary)
after active work is safely stopped, then verify the affected Desktop server's
plugin and command APIs rather than a separate fresh CLI server.

Run these commands from the target repository root for repository scope (or
any directory for global scope); relative artifact paths resolve against the
current working directory. Keep the matching tarball and `checksums.sha256` in
that directory or pass absolute paths. FlowGuard is invoked through `npx
--package <tarball> flowguard ...`; installation does not add `flowguard` to
PATH. Replace `{current}` and `{new}` with the verified artifact versions used
for the upgrade.

```bash
# 0. Pre-upgrade preflight (read-only, workspace-scoped). Exits 1 when this
#    workspace is not upgrade-ready; historical archives are warnings only.
npx --package ./flowguard-core-{current}.tgz flowguard inspect --upgrade-check
```

Download the new release artifact and `checksums.sha256` into the working
directory from your approved release source. Then verify the checksum and
execute/verify the new artifact fail-closed in one chain:

```bash
TARBALL=./flowguard-core-{new}.tgz
CHECKSUMS=./checksums.sha256
EXPECTED_SHA256="$(node -e 'const fs=require("fs"),path=require("path");const [t,m]=process.argv.slice(1);const name=path.basename(t);const lines=fs.readFileSync(m,"utf8").split(/\r?\n/).filter(l=>l.trim().length>0);const entries=lines.map(l=>{const x=/^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(l.trim());return x?{hash:x[1].toLowerCase(),file:x[2]}:null});if(entries.some(e=>e===null))process.exit(1);const target=entries.filter(e=>path.basename(e.file)===name);if(target.length!==1)process.exit(1);process.stdout.write(target[0].hash);' "$TARBALL" "$CHECKSUMS")" &&
ACTUAL_SHA256="$(sha256sum "$TARBALL" | cut -d' ' -f1)" &&
test "$ACTUAL_SHA256" = "$EXPECTED_SHA256" &&
npx --package ./flowguard-core-{new}.tgz flowguard install \
  --host opencode --install-scope global \
  --core-tarball ./flowguard-core-{new}.tgz \
  --checksums-file ./checksums.sha256 --force &&
npx --package ./flowguard-core-{new}.tgz flowguard doctor \
  --host opencode --install-scope global --strict
```

On Windows PowerShell:

```powershell
$TARBALL = '.\flowguard-core-{new}.tgz'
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
  npx --package ./flowguard-core-{new}.tgz flowguard install `
    --host opencode --install-scope global `
    --core-tarball ./flowguard-core-{new}.tgz `
    --checksums-file ./checksums.sha256 --force
  if ($LASTEXITCODE -eq 0) {
    npx --package ./flowguard-core-{new}.tgz flowguard doctor `
      --host opencode --install-scope global --strict
  }
} else {
  throw 'Checksum verification failed'
}
```

`npx --package ./flowguard-core-{current}.tgz flowguard inspect --upgrade-check`
answers exactly one question: must this
workspace be cleaned up before the upgrade? Active sessions, incompatible or
unreadable state, missing state with a live audit trail, and invalid live audit
trails are reported as blockers. Historical archives are inventoried and
classified under the current contract, but never block the upgrade. Full
archive integrity verification remains the job of the archive verifier, not of
this preflight.

### Upgrade with Project Installation

Replace `<host>` with `opencode`, `claude-code`, or `codex` and use the same
host as the original repository-scoped installation.

```bash
cd /path/to/repository
# Keep the verified tarball and checksums.sha256 in this directory or use absolute paths.
npx --package ./flowguard-core-{new}.tgz flowguard install \
  --host <host> --install-scope repo \
  --core-tarball ./flowguard-core-{new}.tgz \
  --checksums-file ./checksums.sha256 --force
```

If the checksum file is not adjacent to the tarball, pass it explicitly with
`--checksums-file <path>`. Missing or mismatched checksum evidence blocks the
upgrade before managed artifacts are written.

### What Gets Updated

| Component         | Updated | Notes                       |
| ----------------- | ------- | --------------------------- |
| **CLI binary**    | Yes     | New `flowguard` command     |
| **Core package**  | Yes     | Via vendor tarball          |
| **Tools**         | Yes     | Re-installed from new core  |
| **Commands**      | Yes     | Updated prompts             |
| **Plugin**        | Yes     | Updated audit hook          |
| **Mandates**      | Yes     | Content-digested, versioned |
| **Configuration** | No      | Preserved                   |

### What Is Preserved

| Component         | Preserved | Notes                                         |
| ----------------- | --------- | --------------------------------------------- |
| **Session state** | Yes       | File-based; compatibility is release-specific |
| **Audit trails**  | Yes       | File-based                                    |
| **Archives**      | Yes       | File-based                                    |
| **Configuration** | Yes       | `flowguard.json` unchanged                    |

**Customer Responsibility:**

- Complete active sessions before upgrading; run `/export` only in
  `EXPORT_READY` and `/archive` only for terminal, non-aborted sessions (see the
  operator recovery tree below)
- Verify archives after upgrade
- Test upgrade in non-production

---

## Version Compatibility

### State Schema Compatibility

Current-contract policy hash mismatches are reported separately as
`POLICY_SNAPSHOT_INTEGRITY_MISMATCH` / `STATE_INTEGRITY_MISMATCH`. They are
integrity failures, not version incompatibilities. Preserve suspect evidence and
restore a trusted copy; never recompute a stored hash to accept modified policy.

FlowGuard is a prerelease product. The persisted session-state schema is
`schemaVersion: 'v11'`, `assurance-epoch.v3`, `state-digest.v2`,
`policy-digest.v4`, and audit records are strictly `audit-chain.v3`. Pre-v11
state is **hard-rejected** with `SESSION_STATE_INCOMPATIBLE` at the `readState`
preflight, and audit records that violate the canonical audit-chain.v3
envelope are rejected with `AUDIT_ENVELOPE_INVALID` at every audit persistence
and verification boundary — the trust boundary never classifies legacy
formats, and non-v3 artifacts are never migrated, reinterpreted, or re-sealed.
Complete active sessions (archive terminal ones) before crossing the epoch
boundary. See
[`docs/architecture/schema-migration.md`](./architecture/schema-migration.md)
for the superseded migration proposal.

| From Version                                                     | To Version                                | Compatibility                                                                                                                                                                                                      |
| ---------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Any prerelease                                                   | Later prerelease                          | No forward-compatibility guarantee. Complete active sessions (or archive terminal ones) with the release that wrote them before upgrading; see the operator recovery tree below.                                   |
| State `schemaVersion: v10`/earlier                               | Current state contract (`v11`)            | Incompatible by design. State is rejected with `SESSION_STATE_INCOMPATIBLE`; no migration path exists. Recover with the release that wrote the session per the operator recovery tree, then start a fresh session. |
| Audit trail `audit-chain.v2`/earlier, regardless of state schema | Current audit contract (`audit-chain.v3`) | Incompatible by design. Records are rejected with `AUDIT_ENVELOPE_INVALID`; no migration or re-seal path exists.                                                                                                   |
| `v1.2.0-tp.2` and earlier policy digests                         | A release requiring `policy-digest.v4`    | Incompatible by design. The current digest excludes removed policy authorities; recover with the release that wrote the session per the operator recovery tree, then start a new session.                          |

**FlowGuard validates state on read.** A release that requires an incompatible
schema or evidence contract rejects the state at hydrate time with an explicit
BLOCKED `SCHEMA_VALIDATION_FAILED` (or `SESSION_STATE_INCOMPATIBLE` at the
`readState` contract preflight for pre-v11 state).
Do not edit persisted state to bridge that boundary. Complete an active session
or archive a terminal one with the release that wrote it, then start a fresh
session after upgrading — see the operator recovery tree below.

**Customer Responsibility:**

- Complete every active session with the currently installed artifact before
  upgrading; archive terminal sessions per the operator recovery tree
- Test upgrade in non-production
- Treat every changed schema or required evidence contract as breaking —
  the Assurance epoch replaces migration with hard rejection
  (`docs/architecture/schema-migration.md`)

### Operator recovery for incompatible persisted state

One decision tree governs every hard-cut recovery. Do not edit persisted state,
and do not restore session files across a schema boundary — a restored
pre-boundary session is rejected again at the next read.

1. **Preflight (when the installed release supports it).** Run
   `npx --package ./flowguard-core-{current}.tgz flowguard inspect --upgrade-check`
   with the currently installed artifact and resolve every `blocker` before
   upgrading. A directory that is not a git worktree reports
   `WORKSPACE_UNRESOLVED`; a resolvable worktree without an initialized FlowGuard
   workspace reports `WORKSPACE_NOT_INITIALIZED` — install FlowGuard for that
   worktree first with
   `npx --package ./flowguard-core-{current}.tgz flowguard install --host <host> --install-scope repo --core-tarball ./flowguard-core-{current}.tgz --checksums-file ./checksums.sha256`.
   A freshly installed repo-scoped configuration without sessions is already
   upgrade-ready; do not activate a governance session solely to clear this
   diagnostic. Repository-config detection covers OpenCode (`.opencode/`),
   Claude Code (`.claude/`), and Codex (`.agents/plugins/flowguard/`). A worktree whose identity
   changed (for example a git remote was added or removed) reports
   `WORKSPACE_IDENTITY_CHANGED` while a session of the prior fingerprint still
   belongs to this worktree and is unresolved — active, or carrying a state or
   audit blocker. Fully resolved sessions and empty historical workspaces do
   not block. Resolve or repair the prior sessions with the release that wrote
   them, preserve all evidence, and do not create a new governance session
   solely to clear the diagnostic, then re-run the preflight. An unreadable
   inventory reports `INVENTORY_UNREADABLE`: check filesystem permissions and
   preserve the evidence rather than deleting session or archive directories.
   Historical archives are
   reported as warnings only. An archive member that is present but carries no
   audit record is classified `unknown` (reported as
   `ARCHIVE_CONTRACT_UNKNOWN`), never `compatible`: an empty trail cannot be
   verified, and it must not mask a legacy classification of the remaining
   members. A live session whose audit file is empty while its persisted state
   records audit evidence (outbox acknowledgements or a retired checkpoint) is
   a `blocker` with `AUDIT_EVIDENCE_MISSING`; an empty trail without such
   evidence is a legitimate fresh session. A release that predates
   `--upgrade-check` skips
   this step; the blockers below still apply. The preflight reports an active
   session as
   `ACTIVE_SESSION` and incompatible or unreadable state as `STATE_INCOMPATIBLE`
   or `STATE_UNREADABLE`, and exits 1 until every blocker is resolved. Manually
   accepting a residual risk is a documented operator decision, not a successful
   preflight: the classification and exit code stay unchanged, and preserving an
   incompatible session is evidence retention only.
2. **Recover each blocked session with the release that wrote it.** `/archive`
   requires a terminal phase, so the correct action depends on the session
   state:

   | Session state                                                  | Correct recovery                                                                                                                                                                                                                                                                                                     |
   | -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | **Active and readable under the matching release**             | Complete the workflow normally with that release. Do not archive an active session — `/archive` blocks with `COMMAND_NOT_ALLOWED` until the workflow reaches a terminal, non-aborted phase. Run `/export` only in `EXPORT_READY`; archive the finished evidence afterwards.                                          |
   | **Already terminal**                                           | Run `/archive` with the matching release for terminal, non-aborted phases (`COMPLETE`, `ARCH_COMPLETE`, `PEER_REVIEW_COMPLETE`, `REJECTED`). `/export` was admissible only in `EXPORT_READY` before terminal completion; an aborted session is retained for analysis only and is not verifiable as an audit package. |
   | **Not completable or incompatible under the matching release** | Leave the original evidence untouched. Document the remaining blocker explicitly and treat the conflict as accepted or unresolved; do not present it as a clean preflight result.                                                                                                                                    |
   | **Matching release artifact unavailable**                      | No migration, no state repair, no compatibility shim. Reinstall the matching release from the approved release source if it is needed to complete or archive the session; otherwise preserve the evidence and handle the hard-cut conflict explicitly.                                                               |

3. **Upgrade** with the new artifact (checksum-verified).
4. **Start new sessions** on the current contract and verify archives with the
   archive verifier. Archive restore re-creates evidence at the schema version
   that wrote it; it never produces a session readable across a hard cut.

`SESSION_STATE_INCOMPATIBLE` (readState contract preflight) and
`SCHEMA_VALIDATION_FAILED` (hydrate-time evidence contract) are the two
observable block codes on this path. Both are terminal for the affected
session and share the tree above.

### Reviewer Mandate Compatibility

Reviewer obligations bind both `criteriaVersion` and the reviewer-mandate digest. The
`p38-v1` mandate requires `changes_requested` whenever `blockingIssues` is non-empty.
The `p39-v1` mandate makes the reviewer tool-capability profile part of the attested
contract by denying direct and MCP-prefixed `flowguard_*` tools while preserving
read-only research tools. The `p40-v1` mandate additionally denies the reviewer's
`task` capability, preventing subagent cascades. Each version has its own digest.

Existing obligations remain bound to their persisted `p38-v1` or `p39-v1` criteria and
digest and are never reinterpreted as `p40-v1` evidence. Complete an in-flight
review (then export the finished evidence) before upgrading when its
attestation must remain reproducible; create
a new artifact review cycle to use p40. Rolling back to a p39 build likewise requires a
new review cycle for any p40-bound obligation. Do not edit obligation attestation values
or mandate digests to bridge the version boundary.

### Archive Compatibility

Archives are tar.gz files containing structured JSON and a manifest with the
current hard-cut schema `archive-manifest.v4`. Older manifest versions are
rejected fail-closed at verification with `manifest_parse_error`/schema
validation; there is no in-place migration or re-sealing of older archives. See
[Archive](./archive.md#manifest-schema-versions).

**Customer Responsibility:**

- Verify archive readability after upgrade
- Maintain archives in accessible storage

---

## Rollback Procedure

### Standard Rollback

Before starting a rollback, stop active host work: complete or abort/archive
active governed sessions and stop the OpenCode host that has FlowGuard loaded.
`--no-restart-host` only prevents the installer from restarting the host; it
does **not** stop an already running runtime or prove that the host is
inactive. Rollback and verification happen with the host stopped; reactivate
the host or governance only after all checks below have passed.

The examples fix `HOST=opencode`, `SCOPE=repo`, and `CONFIG=.opencode/flowguard.json`
in every step. For a global OpenCode installation, change all three consistently
to `--install-scope global` and `~/.config/opencode/flowguard.json`. Never mix
scopes or config paths. Keep the current and target artifacts each with its own
matching manifest, for example `checksums-current.sha256` and
`checksums-target.sha256`; both are verified independently before their
respective package code runs with the strict exact-entry rule (only well-formed
SHA-256 lines, no malformed or duplicate target entries, and the target hash
must match the artifact).

Rollback must preserve the **effective** protection level, not only the
configured `policy.defaultMode`. Before changing files, back up the complete
configuration, run the read-only preflight against the target artifact, and
verify that the target artifact accepts the complete configuration and does not
weaken or make incomparable the current runtime's effective protection level.
The preflight verifies the target tarball against its own manifest entry, checks
configuration compatibility with the target artifact schema, resolves the
current runtime baseline, and resolves the target runtime policy with the target
artifact's own resolver. Its success is a technical prerequisite for the
rollback in the same fail-closed chain. If `FLOWGUARD_POLICY_PATH` is set,
record its digest before the rollback preflight and mutation, and keep the
variable unchanged for every preflight and post-rollback check; both chains
below capture that digest before the target installer runs.

If `policy.defaultMode` is configured, that exact mode is passed to the target
installer and the configuration must remain unchanged. If an existing `policy`
section omits `policy.defaultMode` and relies on an implicit default that the
central minimum safely uplifts, the rollback derives the preflight's effective
`policy.target` mode and passes it explicitly to the target installer. That
single controlled postcondition is allowed: an absent `defaultMode` inside the
existing `policy` section may be materialized only to the preflight effective
target mode, every other configuration field must remain identical to the
backup, and the effective policy, gate, and central-minimum fields must remain
equal after rollback. Configured weaker policies are not auto-uplifted and remain
rejected by preflight. A configuration whose entire `policy` section is omitted
is explicitly unsupported for rollback: the preflight rejects it as
`CURRENT_CONFIG_INVALID` before backup, rollback mutation, or target installation.
The operator must repair the configuration through the documented configuration
recovery path before retrying the rollback.

#### 1. Preflight, backup, and rollback in one fail-closed chain

```bash
CONFIG=.opencode/flowguard.json
BACKUP="${CONFIG}.pre-rollback-backup"
CURRENT_TARBALL=./flowguard-core-{current}.tgz
CURRENT_CHECKSUMS=./checksums-current.sha256
TARGET_TARBALL=./flowguard-core-{old}.tgz
TARGET_CHECKSUMS=./checksums-target.sha256
assert_bound_manifest() {
  EXPECTED_SHA256="$(node -e 'const fs=require("fs"),path=require("path");const [t,m]=process.argv.slice(1);const name=path.basename(t);const lines=fs.readFileSync(m,"utf8").split(/\r?\n/).filter(l=>l.trim().length>0);const entries=lines.map(l=>{const x=/^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(l.trim());return x?{hash:x[1].toLowerCase(),file:x[2]}:null});if(entries.some(e=>e===null))process.exit(1);const target=entries.filter(e=>path.basename(e.file)===name);if(target.length!==1)process.exit(1);process.stdout.write(target[0].hash);' "$1" "$2")" &&
  ACTUAL_SHA256="$(sha256sum "$1" | cut -d' ' -f1)" &&
  test "$ACTUAL_SHA256" = "$EXPECTED_SHA256"
} &&
node -e 'const fs=require("fs");const c=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));if(!c||typeof c!=="object"||Array.isArray(c)||!Object.prototype.hasOwnProperty.call(c,"policy")||c.policy===null||typeof c.policy!=="object"||Array.isArray(c.policy)){console.error("Rollback requires an explicit policy section; a configuration with the policy section omitted is not supported for rollback.");process.exit(1);}' "$CONFIG" &&
cp "$CONFIG" "$BACKUP" &&
cmp "$CONFIG" "$BACKUP" &&
sha256sum "$BACKUP" > "$BACKUP.sha256" &&
sha256sum -c "$BACKUP.sha256" &&
if [ -n "${FLOWGUARD_POLICY_PATH:-}" ]; then
  sha256sum "$FLOWGUARD_POLICY_PATH" > rollback-central-policy.sha256 &&
  sha256sum -c rollback-central-policy.sha256
fi &&
assert_bound_manifest "$CURRENT_TARBALL" "$CURRENT_CHECKSUMS" &&
npx --package "$CURRENT_TARBALL" flowguard inspect --rollback-preflight \
  --host opencode --install-scope repo \
  --target-tarball "$TARGET_TARBALL" --checksums-file "$TARGET_CHECKSUMS" > rollback-preflight-before.txt &&
ROLLBACK_POLICY_MODE="$(node -e 'const fs=require("fs");const c=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const m=c?.policy?.defaultMode;if(typeof m==="string"&&m.length>0){process.stdout.write(m);process.exit(0);}const line=fs.readFileSync(process.argv[2],"utf8").split(/\r?\n/).find(l=>l.startsWith("policy.target \u2014 "));const match=line&&/\beffective=([^\s]+)/.exec(line);if(!match)process.exit(1);process.stdout.write(match[1]);' "$CONFIG" rollback-preflight-before.txt)" &&
test -n "$ROLLBACK_POLICY_MODE" &&
assert_bound_manifest "$TARGET_TARBALL" "$TARGET_CHECKSUMS" &&
npx --package "$TARGET_TARBALL" flowguard install \
  --host opencode --install-scope repo \
  --core-tarball "$TARGET_TARBALL" \
  --checksums-file "$TARGET_CHECKSUMS" \
  --policy-mode "$ROLLBACK_POLICY_MODE" --force --no-restart-host
```

On Windows PowerShell, the equivalent complete fail-closed chain is:

```powershell
$CONFIG = '.opencode\flowguard.json'
$BACKUP = '.opencode\flowguard.json.pre-rollback-backup'
$CURRENT_TARBALL = '.\flowguard-core-{current}.tgz'
$CURRENT_CHECKSUMS = '.\checksums-current.sha256'
$TARGET_TARBALL = '.\flowguard-core-{old}.tgz'
$TARGET_CHECKSUMS = '.\checksums-target.sha256'
function Assert-BoundManifest([string]$Tarball, [string]$Manifest) {
  $lines = @(Get-Content $Manifest | Where-Object { $_.Trim().Length -gt 0 })
  $entries = @($lines | ForEach-Object {
    if ($_ -match '^([0-9a-fA-F]{64})\s+\*?(.+)$') {
      [pscustomobject]@{ Hash = $Matches[1].ToLowerInvariant(); File = $Matches[2] }
    } else { throw 'Malformed checksum manifest line' }
  })
  $target = @($entries | Where-Object {
    [System.IO.Path]::GetFileName($_.File) -eq [System.IO.Path]::GetFileName($Tarball)
  })
  if ($target.Count -ne 1) {
    throw 'Checksum manifest must contain exactly one entry for the target tarball'
  }
  $actual = (Get-FileHash $Tarball -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $target[0].Hash) { throw 'Checksum verification failed' }
  return $actual
}
$configForRollback = Get-Content $CONFIG -Raw | ConvertFrom-Json
$policyProperty = $configForRollback.PSObject.Properties['policy']
if (-not $policyProperty -or $policyProperty.Value -isnot [pscustomobject]) {
  throw 'Rollback requires an explicit policy section; a configuration with the policy section omitted is not supported for rollback'
}
Copy-Item $CONFIG $BACKUP -ErrorAction Stop
if ((Get-FileHash $CONFIG -Algorithm SHA256).Hash -ne (Get-FileHash $BACKUP -Algorithm SHA256).Hash) {
  throw 'Backup copy verification failed'
}
$backupHash = (Get-FileHash $BACKUP -Algorithm SHA256).Hash.ToLowerInvariant()
$backupHash | Set-Content "$BACKUP.sha256"
if ((Get-Content "$BACKUP.sha256" -Raw).Trim().ToLowerInvariant() -ne $backupHash) {
  throw 'Backup digest verification failed'
}
if ($env:FLOWGUARD_POLICY_PATH) {
  $centralPolicyHash = (Get-FileHash $env:FLOWGUARD_POLICY_PATH -Algorithm SHA256).Hash.ToLowerInvariant()
  $centralPolicyHash | Set-Content rollback-central-policy.sha256
  if ((Get-Content rollback-central-policy.sha256 -Raw).Trim().ToLowerInvariant() -ne $centralPolicyHash) {
    throw 'Central policy digest verification failed'
  }
}
if (-not (Assert-BoundManifest $CURRENT_TARBALL $CURRENT_CHECKSUMS)) {
  throw 'Current artifact manifest verification failed'
}
$preflightBefore = & npx --package $CURRENT_TARBALL flowguard inspect --rollback-preflight `
  --host opencode --install-scope repo `
  --target-tarball $TARGET_TARBALL --checksums-file $TARGET_CHECKSUMS
if ($LASTEXITCODE -ne 0) { throw 'Rollback preflight failed; rollback not attempted' }
$preflightBefore | Set-Content rollback-preflight-before.txt
$ROLLBACK_POLICY_MODE = (Get-Content $CONFIG -Raw | ConvertFrom-Json).policy.defaultMode
if (-not $ROLLBACK_POLICY_MODE) {
  $targetPolicyLine = Get-Content rollback-preflight-before.txt | Where-Object { $_ -match '^policy\.target \u2014 ' } | Select-Object -First 1
  $modeMatch = if ($targetPolicyLine) { [regex]::Match($targetPolicyLine, '\beffective=([^\s]+)') } else { $null }
  if ($modeMatch -and $modeMatch.Success) {
    $ROLLBACK_POLICY_MODE = $modeMatch.Groups[1].Value
  } else {
    throw 'policy.defaultMode missing and effective target policy unavailable'
  }
}
if (-not (Assert-BoundManifest $TARGET_TARBALL $TARGET_CHECKSUMS)) {
  throw 'Target artifact manifest verification failed'
}
& npx --package $TARGET_TARBALL flowguard install `
  --host opencode --install-scope repo `
  --core-tarball $TARGET_TARBALL `
  --checksums-file $TARGET_CHECKSUMS `
  --policy-mode $ROLLBACK_POLICY_MODE --force --no-restart-host
if ($LASTEXITCODE -ne 0) { throw 'Rollback install failed' }
```

#### 2. Verify target-runtime policy, full configuration, and old-artifact health

Keep the host stopped while verifying. The backup itself must be intact, the
persisted configuration must equal the backup except for the single controlled
implicit-default materialization described above, any recorded central policy
file must retain its pre-rollback digest, the target artifact's current runtime
must resolve the same effective policy, gate, and central-minimum baseline after
rollback as before (requested/source provenance may change only for that
materialization), and the old artifact's own `doctor` must succeed. Verify each
artifact's manifest entry again immediately before its CLI runs.

```bash
CONFIG=.opencode/flowguard.json
BACKUP="${CONFIG}.pre-rollback-backup"
CURRENT_TARBALL=./flowguard-core-{current}.tgz
CURRENT_CHECKSUMS=./checksums-current.sha256
TARGET_TARBALL=./flowguard-core-{old}.tgz
TARGET_CHECKSUMS=./checksums-target.sha256
assert_bound_manifest() {
  EXPECTED_SHA256="$(node -e 'const fs=require("fs"),path=require("path");const [t,m]=process.argv.slice(1);const name=path.basename(t);const lines=fs.readFileSync(m,"utf8").split(/\r?\n/).filter(l=>l.trim().length>0);const entries=lines.map(l=>{const x=/^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(l.trim());return x?{hash:x[1].toLowerCase(),file:x[2]}:null});if(entries.some(e=>e===null))process.exit(1);const target=entries.filter(e=>path.basename(e.file)===name);if(target.length!==1)process.exit(1);process.stdout.write(target[0].hash);' "$1" "$2")" &&
  ACTUAL_SHA256="$(sha256sum "$1" | cut -d' ' -f1)" &&
  test "$ACTUAL_SHA256" = "$EXPECTED_SHA256"
} &&
node -e 'const fs=require("fs");for(const file of process.argv.slice(1)){const c=JSON.parse(fs.readFileSync(file,"utf8"));if(!c||typeof c!=="object"||Array.isArray(c)||!Object.prototype.hasOwnProperty.call(c,"policy")||c.policy===null||typeof c.policy!=="object"||Array.isArray(c.policy)){console.error("Rollback requires an explicit policy section; a configuration with the policy section omitted is not supported for rollback.");process.exit(1);}}' "$CONFIG" "$BACKUP" &&
sha256sum -c "$BACKUP.sha256" &&
ROLLBACK_EFFECTIVE_MODE="$(node -e 'const fs=require("fs");const line=fs.readFileSync(process.argv[1],"utf8").split(/\r?\n/).find(l=>l.startsWith("policy.target \u2014 "));const match=line&&/\beffective=([^\s]+)/.exec(line);if(!match)process.exit(1);process.stdout.write(match[1]);' rollback-preflight-before.txt)" &&
test -n "$ROLLBACK_EFFECTIVE_MODE" &&
node -e 'const fs=require("fs"),assert=require("assert"),isRecord=(v)=>v!==null&&typeof v==="object"&&!Array.isArray(v);const before=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));const after=JSON.parse(fs.readFileSync(process.argv[2],"utf8"));const expected=process.argv[3];let normalized=after;if(isRecord(before)&&isRecord(after)&&isRecord(before.policy)&&isRecord(after.policy)&&before.policy.defaultMode===undefined&&(after.policy.defaultMode===undefined||after.policy.defaultMode===expected)){normalized=JSON.parse(JSON.stringify(after));if(normalized.policy.defaultMode===expected)delete normalized.policy.defaultMode;}assert.deepStrictEqual(normalized,before);' "$BACKUP" "$CONFIG" "$ROLLBACK_EFFECTIVE_MODE" &&
if [ -f rollback-central-policy.sha256 ]; then
  sha256sum -c rollback-central-policy.sha256
fi &&
assert_bound_manifest "$CURRENT_TARBALL" "$CURRENT_CHECKSUMS" &&
npx --package "$CURRENT_TARBALL" flowguard inspect --rollback-preflight \
  --host opencode --install-scope repo \
  --target-tarball "$TARGET_TARBALL" --checksums-file "$TARGET_CHECKSUMS" > rollback-preflight-after.txt &&
node -e 'const fs=require("fs"),assert=require("assert");const read=(p)=>{const lines=fs.readFileSync(p,"utf8").split(/\r?\n/);const parse=(name)=>{const prefix=name+" \u2014 ";const line=lines.find(l=>l.startsWith(prefix));if(!line)throw new Error("missing "+name);const fields={};for(const token of line.slice(prefix.length).trim().split(/\s+/)){const i=token.indexOf("=");if(i>0)fields[token.slice(0,i)]=token.slice(i+1);}if(!fields.effective||!fields.gate)throw new Error("incomplete "+name);return {effective:fields.effective,gate:fields.gate,centralMinimum:fields.centralMinimum??null};};const comparison=lines.find(l=>l.startsWith("policyComparison:"));if(!comparison||!/^policyComparison:\s*(equal|stronger)\s*$/.test(comparison))throw new Error("unsafe or missing policyComparison");return {current:parse("policy.current"),target:parse("policy.target"),comparison:comparison.trim()};};assert.deepStrictEqual(read(process.argv[2]),read(process.argv[1]));' rollback-preflight-before.txt rollback-preflight-after.txt &&
assert_bound_manifest "$TARGET_TARBALL" "$TARGET_CHECKSUMS" &&
npx --package "$TARGET_TARBALL" flowguard doctor \
  --host opencode --install-scope repo
```

On Windows PowerShell:

```powershell
$CONFIG = '.opencode\flowguard.json'
$BACKUP = '.opencode\flowguard.json.pre-rollback-backup'
$CURRENT_TARBALL = '.\flowguard-core-{current}.tgz'
$CURRENT_CHECKSUMS = '.\checksums-current.sha256'
$TARGET_TARBALL = '.\flowguard-core-{old}.tgz'
$TARGET_CHECKSUMS = '.\checksums-target.sha256'
function Assert-BoundManifest([string]$Tarball, [string]$Manifest) {
  $lines = @(Get-Content $Manifest | Where-Object { $_.Trim().Length -gt 0 })
  $entries = @($lines | ForEach-Object {
    if ($_ -match '^([0-9a-fA-F]{64})\s+\*?(.+)$') {
      [pscustomobject]@{ Hash = $Matches[1].ToLowerInvariant(); File = $Matches[2] }
    } else { throw 'Malformed checksum manifest line' }
  })
  $target = @($entries | Where-Object {
    [System.IO.Path]::GetFileName($_.File) -eq [System.IO.Path]::GetFileName($Tarball)
  })
  if ($target.Count -ne 1) {
    throw 'Checksum manifest must contain exactly one entry for the target tarball'
  }
  $actual = (Get-FileHash $Tarball -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $target[0].Hash) { throw 'Checksum verification failed' }
  return $actual
}
$backupHash = (Get-FileHash $BACKUP -Algorithm SHA256).Hash.ToLowerInvariant()
if ((Get-Content "$BACKUP.sha256" -Raw).Trim().ToLowerInvariant() -ne $backupHash) {
  throw 'Backup checksum mismatch'
}
$beforeConfig = Get-Content $BACKUP -Raw | ConvertFrom-Json
$afterConfig = Get-Content $CONFIG -Raw | ConvertFrom-Json
if (-not $beforeConfig.PSObject.Properties['policy'] -or $beforeConfig.policy -isnot [pscustomobject] -or -not $afterConfig.PSObject.Properties['policy'] -or $afterConfig.policy -isnot [pscustomobject]) {
  throw 'Rollback requires an explicit policy section; backup or current configuration omits policy'
}
$beforePolicyLine = Get-Content rollback-preflight-before.txt | Where-Object { $_ -match '^policy\.target \u2014 ' } | Select-Object -First 1
$effectiveMatch = if ($beforePolicyLine) { [regex]::Match($beforePolicyLine, '\beffective=([^\s]+)') } else { $null }
if (-not $effectiveMatch -or -not $effectiveMatch.Success) { throw 'Effective target policy mode missing from preflight baseline' }
$ROLLBACK_EFFECTIVE_MODE = $effectiveMatch.Groups[1].Value
$beforeMode = $beforeConfig.policy.defaultMode
$afterMode = $afterConfig.policy.defaultMode
if (-not $beforeMode -and $afterMode) {
  if ($afterMode -ne $ROLLBACK_EFFECTIVE_MODE) {
    throw 'Persisted configuration did not materialize the effective target mode'
  }
  $afterConfig.policy.PSObject.Properties.Remove('defaultMode')
  $beforeConfig.policy | Add-Member -NotePropertyName defaultMode -NotePropertyValue $ROLLBACK_EFFECTIVE_MODE -Force
  $afterConfig.policy | Add-Member -NotePropertyName defaultMode -NotePropertyValue $ROLLBACK_EFFECTIVE_MODE -Force
}
if (($afterConfig | ConvertTo-Json -Compress -Depth 50) -ne ($beforeConfig | ConvertTo-Json -Compress -Depth 50)) {
  throw 'Persisted configuration changed beyond allowed effective-mode materialization'
}
if (Test-Path rollback-central-policy.sha256) {
  if (-not $env:FLOWGUARD_POLICY_PATH) { throw 'Central policy path missing during verification' }
  $recordedCentralPolicyHash = (Get-Content rollback-central-policy.sha256 -Raw).Trim().ToLowerInvariant()
  if (-not $recordedCentralPolicyHash) { throw 'Central policy digest missing' }
  $actualCentralPolicyHash = (Get-FileHash $env:FLOWGUARD_POLICY_PATH -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actualCentralPolicyHash -ne $recordedCentralPolicyHash) {
    throw 'Central policy changed during rollback'
  }
}
if (-not (Assert-BoundManifest $CURRENT_TARBALL $CURRENT_CHECKSUMS)) {
  throw 'Current artifact manifest verification failed'
}
$preflightAfter = & npx --package $CURRENT_TARBALL flowguard inspect --rollback-preflight `
  --host opencode --install-scope repo `
  --target-tarball $TARGET_TARBALL --checksums-file $TARGET_CHECKSUMS
if ($LASTEXITCODE -ne 0) { throw 'Post-rollback policy verification failed' }
$preflightAfter | Set-Content rollback-preflight-after.txt
function Get-PolicyBaseline([string]$Path) {
  $lines = @(Get-Content $Path)
  $result = @()
  foreach ($name in @('policy.current', 'policy.target')) {
    $prefix = $name + ' ' + [char]0x2014 + ' '
    $line = $lines | Where-Object { $_.StartsWith($prefix) } | Select-Object -First 1
    if (-not $line) { throw "Missing $name in $Path" }
    $fields = @{}
    foreach ($token in ($line.Substring($prefix.Length).Trim() -split '\s+')) {
      $parts = $token -split '=', 2
      if ($parts.Count -eq 2) { $fields[$parts[0]] = $parts[1] }
    }
    if (-not $fields.ContainsKey('effective') -or -not $fields.ContainsKey('gate')) {
      throw "Incomplete $name in $Path"
    }
    $central = if ($fields.ContainsKey('centralMinimum')) { $fields['centralMinimum'] } else { 'null' }
    $result += "$name|effective=$($fields['effective'])|gate=$($fields['gate'])|centralMinimum=$central"
  }
  $comparison = @($lines | Where-Object { $_ -match '^policyComparison:' })
  if ($comparison.Count -ne 1 -or $comparison[0] -notmatch '^policyComparison:\s*(equal|stronger)\s*$') {
    throw 'Policy comparison baseline missing or not safe'
  }
  $result += $comparison[0]
  return $result
}
if (Compare-Object (Get-PolicyBaseline rollback-preflight-before.txt) (Get-PolicyBaseline rollback-preflight-after.txt)) {
  throw 'Policy baseline changed during rollback'
}
if (-not (Assert-BoundManifest $TARGET_TARBALL $TARGET_CHECKSUMS)) {
  throw 'Target artifact manifest verification failed'
}
& npx --package $TARGET_TARBALL flowguard doctor --host opencode --install-scope repo
if ($LASTEXITCODE -ne 0) { throw 'Rolled-back artifact doctor failed' }
```

Use `--strict` only with rollback artifacts that support it (Wave 2B or later).
Artifacts from before Wave 2B reject unknown options, so older supported
artifacts must be verified with plain `doctor`. Plain `doctor` still exits
non-zero on missing, modified, or error checks. Only after all checks pass may
the host be restarted or governance activated again.

#### 3. Failure recovery from the backup

If any verification step fails—including a changed or unresolvable effective
policy, a protection regression relative to the current runtime, a changed
configuration (for example a dropped field), a missing central policy, or a
failing old-artifact doctor—the rollback must not be reported as successful.
Validate the backup **before any mutation**, verify the previous artifact
against its own manifest entry, restore through a validated temporary file with
an atomic rename, and reinstall the previous artifact without restarting the
host:

```bash
CONFIG=.opencode/flowguard.json
BACKUP="${CONFIG}.pre-rollback-backup"
CURRENT_TARBALL=./flowguard-core-{current}.tgz
CURRENT_CHECKSUMS=./checksums-current.sha256
assert_bound_manifest() {
  EXPECTED_SHA256="$(node -e 'const fs=require("fs"),path=require("path");const [t,m]=process.argv.slice(1);const name=path.basename(t);const lines=fs.readFileSync(m,"utf8").split(/\r?\n/).filter(l=>l.trim().length>0);const entries=lines.map(l=>{const x=/^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(l.trim());return x?{hash:x[1].toLowerCase(),file:x[2]}:null});if(entries.some(e=>e===null))process.exit(1);const target=entries.filter(e=>path.basename(e.file)===name);if(target.length!==1)process.exit(1);process.stdout.write(target[0].hash);' "$1" "$2")" &&
  ACTUAL_SHA256="$(sha256sum "$1" | cut -d' ' -f1)" &&
  test "$ACTUAL_SHA256" = "$EXPECTED_SHA256"
} &&
sha256sum -c "$BACKUP.sha256" &&
node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));' "$BACKUP" &&
assert_bound_manifest "$CURRENT_TARBALL" "$CURRENT_CHECKSUMS" &&
RESTORE_TMP="${CONFIG}.restore.$$" &&
cp "$BACKUP" "$RESTORE_TMP" &&
cmp "$BACKUP" "$RESTORE_TMP" &&
mv "$RESTORE_TMP" "$CONFIG" &&
npx --package "$CURRENT_TARBALL" flowguard install \
  --host opencode --install-scope repo \
  --core-tarball "$CURRENT_TARBALL" \
  --checksums-file "$CURRENT_CHECKSUMS" --force --no-restart-host &&
npx --package "$CURRENT_TARBALL" flowguard doctor \
  --host opencode --install-scope repo
```

On Windows PowerShell:

```powershell
$CONFIG = '.opencode\flowguard.json'
$BACKUP = '.opencode\flowguard.json.pre-rollback-backup'
$CURRENT_TARBALL = '.\flowguard-core-{current}.tgz'
$CURRENT_CHECKSUMS = '.\checksums-current.sha256'
function Assert-BoundManifest([string]$Tarball, [string]$Manifest) {
  $lines = @(Get-Content $Manifest | Where-Object { $_.Trim().Length -gt 0 })
  $entries = @($lines | ForEach-Object {
    if ($_ -match '^([0-9a-fA-F]{64})\s+\*?(.+)$') {
      [pscustomobject]@{ Hash = $Matches[1].ToLowerInvariant(); File = $Matches[2] }
    } else { throw 'Malformed checksum manifest line' }
  })
  $target = @($entries | Where-Object {
    [System.IO.Path]::GetFileName($_.File) -eq [System.IO.Path]::GetFileName($Tarball)
  })
  if ($target.Count -ne 1) {
    throw 'Checksum manifest must contain exactly one entry for the target tarball'
  }
  $actual = (Get-FileHash $Tarball -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -ne $target[0].Hash) { throw 'Checksum verification failed' }
  return $actual
}
$backupHash = (Get-FileHash $BACKUP -Algorithm SHA256).Hash.ToLowerInvariant()
$recordedBackupHash = (Get-Content "$BACKUP.sha256" -Raw).Trim().ToLowerInvariant()
if ($backupHash -ne $recordedBackupHash) { throw 'Backup checksum mismatch' }
$null = Get-Content $BACKUP -Raw | ConvertFrom-Json
if (-not (Assert-BoundManifest $CURRENT_TARBALL $CURRENT_CHECKSUMS)) {
  throw 'Current artifact manifest verification failed'
}
$tmp = "$CONFIG.restore.$PID"
Copy-Item $BACKUP $tmp -ErrorAction Stop
if ((Get-FileHash $tmp -Algorithm SHA256).Hash.ToLowerInvariant() -ne $backupHash) {
  Remove-Item $tmp -Force
  throw 'Restored temporary configuration verification failed'
}
Move-Item $tmp $CONFIG -Force
& npx --package $CURRENT_TARBALL flowguard install `
  --host opencode --install-scope repo `
  --core-tarball $CURRENT_TARBALL `
  --checksums-file $CURRENT_CHECKSUMS --force --no-restart-host
if ($LASTEXITCODE -ne 0) { throw 'Previous artifact reinstall failed' }
& npx --package $CURRENT_TARBALL flowguard doctor --host opencode --install-scope repo
if ($LASTEXITCODE -ne 0) { throw 'Restored artifact doctor failed' }
```

Then compare the restored policy baseline with `rollback-before-policy.txt`
before treating the previous state as restored.

### Rollback Verification

```bash
CONFIG=.opencode/flowguard.json
TARGET_TARBALL=./flowguard-core-{old}.tgz
TARGET_CHECKSUMS=./checksums-target.sha256
assert_bound_manifest() {
  EXPECTED_SHA256="$(node -e 'const fs=require("fs"),path=require("path");const [t,m]=process.argv.slice(1);const name=path.basename(t);const lines=fs.readFileSync(m,"utf8").split(/\r?\n/).filter(l=>l.trim().length>0);const entries=lines.map(l=>{const x=/^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(l.trim());return x?{hash:x[1].toLowerCase(),file:x[2]}:null});if(entries.some(e=>e===null))process.exit(1);const target=entries.filter(e=>path.basename(e.file)===name);if(target.length!==1)process.exit(1);process.stdout.write(target[0].hash);' "$1" "$2")" &&
  ACTUAL_SHA256="$(sha256sum "$1" | cut -d' ' -f1)" &&
  test "$ACTUAL_SHA256" = "$EXPECTED_SHA256"
} &&
assert_bound_manifest "$TARGET_TARBALL" "$TARGET_CHECKSUMS" &&
npx --package "$TARGET_TARBALL" flowguard doctor \
  --host opencode --install-scope repo &&
cat .opencode/node_modules/@flowguard/core/VERSION
```

On Windows PowerShell:

```powershell
$TARGET_TARBALL = '.\flowguard-core-{old}.tgz'
$TARGET_CHECKSUMS = '.\checksums-target.sha256'
function Assert-BoundManifest([string]$Tarball, [string]$Manifest) {
  $lines = @(Get-Content $Manifest | Where-Object { $_.Trim().Length -gt 0 })
  $entries = @($lines | ForEach-Object {
    if ($_ -match '^([0-9a-fA-F]{64})\s+\*?(.+)$') {
      [pscustomobject]@{ Hash = $Matches[1].ToLowerInvariant(); File = $Matches[2] }
    } else { throw 'Malformed checksum manifest line' }
  })
  $target = @($entries | Where-Object {
    [System.IO.Path]::GetFileName($_.File) -eq [System.IO.Path]::GetFileName($Tarball)
  })
  if ($target.Count -ne 1) {
    throw 'Checksum manifest must contain exactly one entry for the target tarball'
  }
  $actual = (Get-FileHash $Tarball -Algorithm SHA256).Hash.ToLowerInvariant()
  if ($actual -eq $target[0].Hash) {
    & npx --package $TARGET_TARBALL flowguard doctor --host opencode --install-scope repo
    if ($LASTEXITCODE -ne 0) { throw 'Rolled-back artifact doctor failed' }
  } else {
    throw 'Checksum verification failed'
  }
}
if (-not (Assert-BoundManifest $TARGET_TARBALL $TARGET_CHECKSUMS)) {
  throw 'Target artifact manifest verification failed'
}
```

---

## Artifact Management

### Artifact Archival

**Customer Responsibility:**

| Action                       | Frequency   | Storage                 |
| ---------------------------- | ----------- | ----------------------- |
| **Download artifacts**       | On release  | Internal artifact store |
| **Verify checksums**         | On download | Before use              |
| **Maintain rollback copies** | Continuous  | Last 2-3 versions       |

### Artifact Storage Recommendations

Maintain at least the current and previous two release tarballs alongside their
checksums:

```
/artifact-store/
├── flowguard-core-<current>.tgz   (current)
├── flowguard-core-<previous>.tgz  (previous)
├── flowguard-core-<rollback>.tgz  (rollback target)
└── checksums.sha256
```

---

## Upgrade Testing

### Pre-Upgrade Checklist

| Step | Action                                              | Verified |
| ---- | --------------------------------------------------- | -------- |
| 1    | Complete active sessions; archive terminal sessions | ☐        |
| 2    | Verify archives                                     | ☐        |
| 3    | Download new artifact                               | ☐        |
| 4    | Verify checksum                                     | ☐        |
| 5    | Test in non-production                              | ☐        |

### Non-Production Testing

```bash
# 1. Create test environment
mkdir /tmp/flowguard-test
cd /tmp/flowguard-test

# 2. Install new version into this isolated repo scope
#    (pass matching checksums.sha256 via --checksums-file or keep it beside the tarball)
npx --package /path/to/new/flowguard-core-{new}.tgz flowguard install \
  --host opencode --install-scope repo \
  --core-tarball /path/to/new/flowguard-core-{new}.tgz \
  --checksums-file /path/to/new/checksums.sha256

# 3. Test installation/configuration
npx --package /path/to/new/flowguard-core-{new}.tgz flowguard doctor \
  --host opencode --install-scope repo --strict

# 4. Clean up
cd /tmp && rm -rf flowguard-test
```

### Post-Upgrade Verification

```bash
# 1. Verify installation/configuration
npx --package ./flowguard-core-{new}.tgz flowguard doctor \
  --host opencode --install-scope global --strict

# 2. (Optional) Read the shipped VERSION file directly for OpenCode global scope
cat ~/.config/opencode/node_modules/@flowguard/core/VERSION
```

---

## Session State During Upgrade

Sessions in progress are stored as files in `.opencode/`. Upgrading FlowGuard reinstalls the CLI and core package but does not modify existing session files.

**Customer Responsibility:**

- Complete active sessions and archive terminal ones before every prerelease
  upgrade
- Verify archives after upgrade; do not expect an active pre-upgrade session to
  remain readable

---

## Troubleshooting

### Upgrade Fails

| Error               | Cause              | Solution                    |
| ------------------- | ------------------ | --------------------------- |
| `tarball not found` | Wrong path         | Verify path to artifact     |
| `checksum mismatch` | Corrupt download   | Re-download, verify         |
| `install failed`    | Permission issue   | Check directory permissions |
| `doctor fails`      | Incomplete install | Re-run install with --force |

### Rollback Fails

| Error                | Cause            | Solution                     |
| -------------------- | ---------------- | ---------------------------- |
| `artifact not found` | No rollback copy | Obtain from backups/releases |
| `doctor fails`       | Partial rollback | Re-run install               |

---

FlowGuard Version: 2.0.0-tp.4
_Last Updated: 2026-08-25_
