# Installation

Published FlowGuard releases are pre-built proprietary artifacts distributed
via GitHub Releases. This page describes the unreleased `develop` documentation
snapshot and its command surface; it does not document the published
`v2.0.0-tp.3` artifact. Release publication is tag-driven (`v*`), and a
`develop` snapshot has no matching published release tarball.

The published `v2.0.0-tp.3` artifact is historical and **not recommended for
new installations or rollback**. It contains older security-relevant dependency
versions; use a matching `develop` build for evaluation or the corrected
successor release once published. For reference and existing installations, use
the [version-bound v2.0.0-tp.3 installation guide](./release-v2.0.0-tp.3.md); the
later `develop` options and safety guarantees on this page do not apply to that
artifact. See [Documentation Channels](./documentation-channels.md) for the
boundary.

## Prerequisites

- Node.js `^22.19.0 || ^24.0.0` (22.19+ within 22.x, or 24.x; Node 20, 23, 25 and 26 are not supported)
- npm 10.x or 11.x
- OpenCode V2 for the official reference scope: OpenCode CLI/Server `2.2.5` on
  macOS arm64 (recorded reference environment: Node.js `22.22.2`, npm `10.9.7`).
  The native API package baseline and native CLI candidate are pinned in
  `.sdk-baselines/opencode/`; see the
  [Host Support Scope](./support-model.md) and
  [Native OpenCode Host Baseline](./native-host-baseline.md). Other OpenCode
  versions and platforms are compatible-unverified unless separately recorded.

Choose the installation path that matches your use case: the host plugin
installation below installs FlowGuard for OpenCode or the experimental Claude
Code and Codex integrations; to embed `@flowguard/core` in your own
Node.js/TypeScript program, use
[Programmatic / Library Integration](#programmatic--library-integration).

## Installation Steps

All commands invoke FlowGuard through `npx` with the verified tarball
(`--package <tarball>`); installation does not add the `flowguard` binary to
PATH. For repository scope, change
into the target repository root first: relative target paths (`.opencode/`,
`.claude/`, `.agents/plugins/flowguard/`) and relative artifact paths resolve against
the current working directory. Keep the tarball and `checksums.sha256` in that
directory or pass absolute paths.

```bash
cd /path/to/your-repository
```

### 1. Obtain the Matching Develop Build Artifact

Use the `flowguard-core-{version}.tgz` tarball and its matching
`checksums.sha256` built from the same `develop` commit; see
[Dogfood installation from source](./development/debugging.md#10-dogfood-installation-from-source).
Do not download the published `v2.0.0-tp.3` artifact from GitHub Releases for
these develop instructions: that historical artifact is not recommended for
new installations or rollback, and it predates the `develop` surface described
here (including `--dry-run`, `doctor --strict`, and mandatory `--install-scope`).
GitHub Releases hosts only published, version-bound release artifacts; the
[version-bound v2.0.0-tp.3 installation guide](./release-v2.0.0-tp.3.md) remains
available for reference and existing installations. Keep the matching tarball
and `checksums.sha256` in the target repository root (or note absolute paths).

The installer verifies the tarball by default. Keep `checksums.sha256` next to
the tarball, or pass its location with `--checksums-file`. Missing or mismatched
checksum evidence blocks installation before any FlowGuard artifacts are written.

Verify the checksum manually **before the first execution of `npx` or the
installer**. `npx` may resolve/cache the local package before the FlowGuard CLI
starts, so the installer's own check protects artifact writes but is not the
first boundary:

```bash
TARBALL=./flowguard-core-{version}.tgz
CHECKSUMS=./checksums.sha256
EXPECTED_SHA256="$(node -e 'const fs=require("fs"),path=require("path");const [t,m]=process.argv.slice(1);const name=path.basename(t);const lines=fs.readFileSync(m,"utf8").split(/\r?\n/).filter(l=>l.trim().length>0);const entries=lines.map(l=>{const x=/^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(l.trim());return x?{hash:x[1].toLowerCase(),file:x[2]}:null});if(entries.some(e=>e===null))process.exit(1);const target=entries.filter(e=>path.basename(e.file)===name);if(target.length!==1)process.exit(1);process.stdout.write(target[0].hash);' "$TARBALL" "$CHECKSUMS")" &&
ACTUAL_SHA256="$(sha256sum "$TARBALL" | cut -d' ' -f1)" &&
test "$ACTUAL_SHA256" = "$EXPECTED_SHA256"
```

On macOS replace `sha256sum "$TARBALL"` with `shasum -a 256 "$TARBALL"`; on
Windows compare `Get-FileHash .\flowguard-core-{version}.tgz -Algorithm SHA256`
with the single well-formed manifest entry and reject malformed or duplicate
entries. Do not run the installer when manual verification fails.

For automated integrity verification with an explicit checksum path, use the
`--checksums-file` flag:

```bash
npx --package ./flowguard-core-{version}.tgz flowguard install \
  --host opencode --install-scope repo \
  --core-tarball ./flowguard-core-{version}.tgz \
  --checksums-file ./checksums.sha256
```

If `--checksums-file` is omitted, FlowGuard uses `checksums.sha256` in the same
directory as `flowguard-core-{version}.tgz`.

The explicit supply-chain opt-out is `--allow-unverified-tarball`. It is not
recommended; the installer warns and logs the opt-out. Use it only when an
operator has verified the artifact through another controlled channel.

## Host Selection Matrix

Before installing, choose the host platform. Enforcement and activation guarantees
differ per host.

| Host        | Enforcement   | Global Target                 | Repo Target                    | Activation                                                              | Key Limitation                                                                 |
| ----------- | ------------- | ----------------------------- | ------------------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| OpenCode V2 | `synchronous` | `~/.config/opencode/`         | `./.opencode/`                 | Installer verifies/restarts the running host; not governance activation | Accepted scope: CLI `2.2.5` on macOS arm64; Desktop/other platforms unverified |
| Claude Code | `hook_gated`  | `~/.claude/`                  | `./.claude/`                   | Restart Claude                                                          | Experimental; native end-to-end `NOT_VERIFIED`; Hook timeout = tool proceeds   |
| Codex       | `hook_gated`  | `~/.codex/plugins/flowguard/` | `./.agents/plugins/flowguard/` | Restart Codex                                                           | Experimental; `NOT_VERIFIED_NATIVE_LOAD`; native end-to-end `NOT_VERIFIED`     |

OpenCode provides the strongest enforcement path through its synchronous plugin
and is the official primary reference integration. Its recorded native
end-to-end acceptance is bound to OpenCode CLI/Server `2.2.5` on macOS arm64
(reference environment Node.js `22.22.2`, npm `10.9.7`). Other OpenCode versions,
OpenCode Desktop, and other operating systems or architectures are
`compatible-unverified` for that claim unless separately recorded.

Claude Code and Codex are experimental integrations: installer, doctor, packaging
and validation surfaces exist through MCP, hooks, and native packaging, but
native end-to-end governance acceptance remains `NOT_VERIFIED`. They are not part
of the official supported scope. See the
[Host Support Scope](./support-model.md) and
[Platform Limitations](./platform-limitations.md) for details.

The native V2 installer is an implementation checkpoint, not a support
certification. The V2 port is merged. Installed INACTIVE parity, interactive and
authorized autonomous activation, policy-required human origin, reviewer
assurance and recovery acceptance are tracked in #1196. Installation does not
authorize either start path.
V1 capabilities/governance guarantees and policy-permitted fully automatic
operation must be preserved; see [ADR-010](./decisions/010-host-neutral-opt-in-governance.md#explicit-parity-and-autonomous-activation-amendment-2026-11-02).

### Native V2 layout and fresh-install boundary

The installer writes the server plugin at `plugins/flowguard/index.ts`, an
optional TUI companion at `plugins/flowguard/tui.ts`, and an optional prebuilt
Desktop GUI bundle at `plugins/flowguard/gui-experimental.cjs` under the selected
OpenCode directory. The server plugin owns native tool registrations; the TUI
and Desktop companions are progressive-enhancement surfaces and never a
governance authority. The Desktop bundle adds `/choose-workflow`,
`/flowguard-ui-probe` and `/flowguard-inline`; the latter two are experimental
and depend on optional Desktop APIs. See
[Desktop GUI Companion](./desktop.md).
No `tools/flowguard.ts` or V1 plugin wrapper is installed. Existing OpenCode
JSON/JSONC, comments, instructions, model/variant selection and permissions are
preserved byte-for-byte. An absent config remains absent.
`flowguard-mandates.md` is a passive managed artifact, **not** registered in
`instructions[]`; installing files does not activate a session. A host without
TUI/Desktop support or without the companion wrapper uses the complete Markdown
chooser. Desktop GUI acceptance is bound to the installed OpenCode Desktop
2.2.6 artifact and bundle hash recorded in the
[Desktop GUI Companion](./desktop.md); a rebuilt package with a changed
server-side command catalogue does not extend that artifact acceptance.
Independent screenreader, zero-restart and live-profile uninstall gates remain
open.

The installer publishes the watched native plugin entrypoint only after its
dependency tree is live. This prevents a running host from importing the fresh
entrypoint before `@flowguard/core` is available; publication failures still
restore the previous dependency tree and managed artifacts.

OpenCode watches configuration/plugin changes; use `/reload` for normal
rediscovery. Installation additionally verifies the **actual running service**:
it reads the loopback service record at `~/.local/state/opencode/service.json`,
checks the installed target's location-scoped `/api/plugin` state and
`/api/command` for native `/start`.

- After an applied install, the installer restarts the exact running service
  and verifies the replacement even when the previously loaded plugin still
  reports `active`; an active module can be stale after package files change.
  Non-interactive installs restart by default. `--no-restart-host` opts out and
  keeps verification read-only.
- If the installer runs inside the service (for example an agent-hosted
  terminal), it schedules a detached restart of the exact service executable
  after the installer exits. The current host session is interrupted; a failed
  schedule is reported as `HOST_RESTART_FAILED`.
- If automatic restart is disabled (`--no-restart-host`) or the installer cannot
  prove it is outside the service, it reports `HOST_RESTART_REQUIRED` with the
  exact `'<service-executable>' service restart` command.
- Only a loopback `http(s)` service URL, a live `opencode`/`opencode-cli`
  process whose command is `serve --service`, and the PID from the service
  record are accepted. Malformed, stale or non-loopback records never authorize
  a process kill or receive the service password.
- If no service is running or its loopback API is unreachable, artifacts remain
  installed and host verification is `NOT_VERIFIED`; no restart is guessed. A
  restart failure does not roll back installed artifacts.
- Host lifecycle verification and restart are implemented for macOS and Linux
  when the service runs a native `opencode`/`opencode-cli` executable. A
  Node-launched service is reported stale and is never signalled because the
  exact restart target cannot be proven. Windows reports that automatic host
  lifecycle verification is unsupported and leaves the restart to the operator.

The retained-import failure in older installations is thus handled by the
installer when it can safely identify and replace the service process. If the
installer is hosted by that process, finish active work and run the reported
command from an external terminal. Do not delete configuration, databases or
governance evidence. Verify plugin status `active` and native `/start`
availability afterwards. Do not create `start.md` or use `/hydrate` as an
activation substitute. See the official [plugin reload caveat](https://opencode.ai/v2/docs/plugins/#reload)
for changes to unwatched local dependencies.

Old FlowGuard wrappers, global mandate registrations, duplicate configured
FlowGuard plugins and obsolete installer ownership manifests are rejected before
artifact writes, including with `--force`. There is no format migration or V1
fallback. Archive the old installation, configuration, state and evidence
byte-for-byte; verify archive integrity; remove only confirmed obsolete FlowGuard
registrations, preserving customer settings, then install fresh. Do not delete
audit evidence or use the new uninstaller to migrate an obsolete manifest.
Current ownership manifests use `schemaVersion: 2`; unsupported formats fail
explicitly. `--force` only reinstalls the current format and does not prove
ownership of a modified plugin file.

**Breaking configuration change:** earlier `flowguard.json` files containing
`presentation.opencode` or retired reviewer keys now fail validation, including
with their former default values. Back up and correct them using
[Manual Configuration Recovery](./configuration.md#breaking-change-manual-configuration-recovery)
before retrying installation. `--force` does not migrate unsupported keys or
authorize resetting session state, activation or audit evidence.

### 2. Initialize OpenCode Integration (Standard)

> **CLI contract:** `--install-scope repo|global` is required for `install` and
> `uninstall`; omitting it fails before any file or host change. Use `--dry-run`
> to preview an install without writing files, configuration, dependencies, or
> touching the host. Any npm/npx cache activity before the FlowGuard CLI starts
> is outside this installer guarantee. Dry-run uses console logging only; a
> persistent `--log-mode file` or `file+console` is rejected before logger
> initialization. Duplicate or conflicting scope, host/platform, and
> policy-mode flags fail closed. Reuse the same scope for `doctor` and
> `uninstall`.

The approved local tarball is the authoritative package source. npm/npx may use an internal cache, but no global installation is required.

```bash
npx --package ./flowguard-core-{version}.tgz flowguard install \
  --host opencode --install-scope repo \
  --core-tarball ./flowguard-core-{version}.tgz \
  --checksums-file ./checksums.sha256 --no-restart-host

# Verify
npx --package ./flowguard-core-{version}.tgz flowguard doctor --host opencode --install-scope repo
```

### 2b. Initialize Experimental Claude Code Or Codex Plugin

Claude Code and Codex are experimental and not part of the official supported
scope. For detailed installation, activation, trust, verification, and uninstall
guidance, see [Host Installation](./host-installation.md). Native end-to-end
governance acceptance for both hosts remains `NOT_VERIFIED`.

### 3. Verify Installation

```bash
npx --package ./flowguard-core-{version}.tgz flowguard doctor --host opencode --install-scope repo
npx --package ./flowguard-core-{version}.tgz flowguard doctor --host claude-code --install-scope repo
npx --package ./flowguard-core-{version}.tgz flowguard doctor --host codex --install-scope repo
```

`doctor --host opencode|claude-code|codex` reports host-specific installation files plus a projection-only trust/capability report. This report is diagnostic evidence only; it does not create a new runtime, approval, review, policy, or risk authority. File presence can mean `configured`, but it never proves native plugin load, active governance, trust approval, or review approval.

Read a doctor result in four separate readiness levels. `doctor` prints them
under `Readiness levels:` so installation, configuration, native host load, and
operational readiness cannot be conflated:

1. **Installed:** managed files, dependencies, and shipped executable checks
   (`INSTALLED`, `INCOMPLETE`, or `NOT_VERIFIED`). A missing, modified,
   unmanaged, version-mismatched, or error check is a failure.
2. **Configured:** `flowguard.json` validation, configuration scope, and policy
   resolution (`CONFIGURED`, `CONFIGURED_WITH_WARNINGS`, `INVALID`, or
   `NOT_VERIFIED`).
3. **Native host loaded:** plugin/marketplace/command registration is reported
   as configured artifacts, but this level stays `NOT_VERIFIED` unless a runtime
   probe proves native load (`BLOCKED` when required artifacts are missing or
   invalid); files do not prove that the host loaded them.
4. **Operational readiness:** the running host actually loaded the plugin, the
   required hooks/trust are active, and a session has been explicitly started.
   Doctor never infers this from installed files; it stays `NOT_VERIFIED` or
   `BLOCKED`. Use the host checks in
   [Host Installation](./host-installation.md) and start governance explicitly
   only when you intend to govern a session.

An installed repository without a session is valid and does not require
governance activation to clear a diagnostic. Do not start governance solely to
clear a diagnostic. Recovery commands printed by
`doctor` preserve the selected host and scope; execute the reported command only
for its stated condition, then rerun `doctor` and verify all four levels.

Default `doctor` exits `0` when the status is `HEALTHY` or
`HEALTHY_WITH_WARNINGS`; `NOT_VERIFIED` and actionable failures exit non-zero.
For CI use `npx --package ./flowguard-core-{version}.tgz flowguard doctor --strict`,
which keeps the same status vocabulary and requires every
installation/configuration check to pass; any
installation/configuration warning fails the gate. Operational runtime/trust
warnings remain explicitly `NOT_VERIFIED` and do not fail the strict
installation gate. This is an exit-criterion flag only, not a new status or a
claim that the host became ready.

```bash
npx --package ./flowguard-core-{version}.tgz flowguard doctor \
  --host opencode --install-scope repo --strict
```

`doctor` also validates the shipped executable surface: every command declared in the package `bin` map (`flowguard`, `flowguard-mcp`, and the `flowguard-hook-*` binaries) must exist, be a regular file, and carry the Node shebang. A missing or corrupt runtime binary — or a missing/invalid `bin` manifest — is reported as a failure and makes `doctor` exit non-zero (fail-closed).

The trust report surfaces:

- Expected host capability shape and enforcement level from FlowGuard's Host Adapter contract.
- Runtime activation as `NOT_VERIFIED_RUNTIME` unless a runtime probe has actually executed.
- Claude/Codex reviewer agents/subagents as transport/isolation only.
- Approval primitive as FlowGuard `/review-decision` / `flowguard_decision` with validated obligation-bound `ReviewFindings`.
- Receipt-preservation fields, explicitly marking values not preserved by host transport instead of fabricating them.

For Codex, `doctor --host codex` also reports `NOT_VERIFIED_NATIVE_LOAD`, requires `[features].plugin_hooks = true`, reminds operators to review `/hooks` trust prompts, and calls out that `PreToolUse` is a guardrail for `Bash` and `apply_patch`, not a complete security boundary. Codex remains an experimental integration with native end-to-end acceptance `NOT_VERIFIED`.

Expected output (truncated):

```
  Installation and configuration checks:
    [ok] ~/.config/opencode/flowguard-mandates.md
    [ok] ~/.config/opencode/plugins/flowguard/index.ts
    [ok] ~/.config/opencode/commands/hydrate.md
    ...
    [ok] flowguard.json — config valid (defaults only)
  Host registration, capabilities, and trust projection:
    [NOTE] ... configured / NOT_VERIFIED_NATIVE_LOAD / NOT_VERIFIED_RUNTIME
  Operational readiness checks:
    [warn] OpenCode V2 runtime load, INACTIVE parity, operator UI and reviewer assurance NOT_VERIFIED
  Policy resolution:
    [NOTE] policy.configured — defaultMode=... configScope=... file=...
    [NOTE] policy.resolved — requested=... effective=... resolutionSource=... gate=... configScope=... file=...
    [NOTE] policy.session — session-effective ... or NOT_VERIFIED

  Status: HEALTHY_WITH_WARNINGS
  M/N actionable checks passed
  Readiness levels:
    Installed: INSTALLED
    Configured: CONFIGURED
    Native host loaded: NOT_VERIFIED
    Operational readiness: NOT_VERIFIED
  Readiness: installation/configuration checks do not prove native host registration, plugin load, or governance activation.
```

`/start` is registered natively by the FlowGuard plugin and is never installed as
a command file. Install and `doctor` refuse a target that contains
`commands/start.md`, whoever owns it, with `MANAGED_ARTIFACT_CONFLICT`: such a
file would collide with the native command. Move or rename it, then retry;
`--force` does not remove it.

## Programmatic / Library Integration

Use this path when importing `@flowguard/core` in your own Node.js/TypeScript
application or library. The host plugin installer above places
`@flowguard/core` under the host configuration directory (for example
`.opencode/node_modules/@flowguard/core`); it does not add the package to your
project root's dependencies, so a root-level `import ... from '@flowguard/core'`
fails with `ERR_MODULE_NOT_FOUND`. Library consumers install the matching
build tarball directly into their own project, using the same artifact path the
`public-api-examples` CI gate verifies.

### 1. Obtain and Verify the Matching Build Artifact

For the `develop` snapshot, use the `flowguard-core-{version}.tgz` tarball and
`checksums.sha256` built from the same commit (see
[Dogfood installation from source](./development/debugging.md#10-dogfood-installation-from-source));
for a published release, use its version-bound release guide and GitHub Release
artifact. Put both files in the same directory (for example `vendor/`). Run
verification from that directory before installing or executing any package
code:

```bash
(cd vendor &&
TARBALL=./flowguard-core-{version}.tgz
CHECKSUMS=./checksums.sha256
EXPECTED_SHA256="$(node -e 'const fs=require("fs"),path=require("path");const [t,m]=process.argv.slice(1);const name=path.basename(t);const lines=fs.readFileSync(m,"utf8").split(/\r?\n/).filter(l=>l.trim().length>0);const entries=lines.map(l=>{const x=/^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(l.trim());return x?{hash:x[1].toLowerCase(),file:x[2]}:null});if(entries.some(e=>e===null))process.exit(1);const target=entries.filter(e=>path.basename(e.file)===name);if(target.length!==1)process.exit(1);process.stdout.write(target[0].hash);' "$TARBALL" "$CHECKSUMS")" &&
ACTUAL_SHA256="$(sha256sum "$TARBALL" | cut -d' ' -f1)" &&
test "$ACTUAL_SHA256" = "$EXPECTED_SHA256"
)
```

On macOS replace `sha256sum "$TARBALL"` with `shasum -a 256 "$TARBALL"`; on
Windows compare `Get-FileHash .\vendor\flowguard-core-{version}.tgz -Algorithm SHA256`
with the single well-formed entry in `vendor\checksums.sha256` and reject
malformed or duplicate entries. Do not install when verification fails.

### 2. Install as a Project Dependency

The package is ESM-only (`"type": "module"`) and ships TypeScript declarations
through NodeNext-compatible subpath exports. In your consumer project:

```bash
# package.json must declare "type": "module"
npm install --ignore-scripts --no-audit --no-fund ./vendor/flowguard-core-{version}.tgz
npm install --save-dev typescript
```

The `public-api-examples` gate uses the same local-tarball dependency install
(`npm install --ignore-scripts --no-audit --no-fund --no-package-lock <tarball>`)
in an isolated consumer project before strict NodeNext typechecking. No host
plugin installation or global installation is required.

### 3. Configure TypeScript and ESM

Use `module: "NodeNext"` and `moduleResolution: "NodeNext"` so TypeScript
resolves the package's `exports` map. For example, `tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "exactOptionalPropertyTypes": true,
    "verbatimModuleSyntax": true,
    "skipLibCheck": true,
    "rootDir": "src",
    "outDir": "dist"
  },
  "include": ["src/**/*.ts"]
}
```

### 4. Compile and Run a Public API Example

Create `src/example.ts`:

```ts flowguard-example flowguard-run
import { getPolicyPreset, type FlowGuardPolicy } from '@flowguard/core';

const policy: FlowGuardPolicy = getPolicyPreset('team');
console.log(policy.mode);
```

Compile and execute it:

```bash
npx tsc
node dist/example.js
```

Expected output:

```
team
```

This example is compiled and executed against the packed artifact by the
`public-api-examples` CI gate. For all exported entry points (including
`@flowguard/core/testing` and `@flowguard/core/tsa`), see the package table in
[README](../README.md#canonical-import-paths).

## Install from Local Source Checkout

Dogfood installation from a source checkout is owned by the
[Development and Debugging guide](./development/debugging.md#10-dogfood-installation-from-source).
Use `npm ci` there for reproducible installation from the committed lockfile;
use `npm install` only when intentionally changing dependencies.

## Project-Bound Installation (Recommended for Teams)

For teams that want FlowGuard integrated into their project workflow:

```json
{
  "scripts": {
    "flowguard:install": "npx --yes --package ./vendor/flowguard-core-{version}.tgz flowguard install --host opencode --install-scope repo --core-tarball ./vendor/flowguard-core-{version}.tgz --checksums-file ./vendor/checksums.sha256 --no-restart-host",
    "flowguard:doctor": "npx --yes --package ./vendor/flowguard-core-{version}.tgz flowguard doctor --host opencode --install-scope repo"
  }
}
```

For non-interactive or CI use, the scripts above use `npx --yes`; without it npx
can wait for an install prompt.

Then run:

```bash
npm run flowguard:install
npm run flowguard:doctor
```

## Installation Options

| Option                                         | Description                                                                                         |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `--install-scope global`                       | Required choice for global target `~/.config/opencode/` (deliberate opt-in)                         |
| `--install-scope repo`                         | Required choice for project-local `.opencode/` (recommended for evaluation)                         |
| `--host opencode\|claude-code\|codex`          | Host alias for `--platform` during install; runtime host for headless `run`/`serve`                 |
| `--platform opencode\|claude-code\|codex`      | Select host integration target                                                                      |
| `--policy-mode solo\|team\|team-ci\|regulated` | Explicitly set default policy mode (persisted to `flowguard.json`); fresh install default is `team` |
| `--allow-policy-downgrade`                     | Explicitly authorize a weaker or incomparable policy-mode change (requires `--policy-mode`)         |
| `--dry-run`                                    | Preview install operations without changing files, config, dependencies, or host processes          |
| `--core-tarball <path>`                        | **Required.** Path to `flowguard-core-{version}.tgz`                                                |
| `--checksums-file <path>`                      | Optional explicit checksum file. Defaults to `checksums.sha256` next to tarball                     |
| `--allow-unverified-tarball`                   | Explicit supply-chain opt-out; not recommended and logged                                           |
| `--restart-host`                               | Restart the exact running OpenCode service after an applied install (default)                       |
| `--no-restart-host`                            | Verify read-only; never restart the host automatically                                              |

## Malformed JSON Recovery

Malformed OpenCode JSON/JSONC blocks installation without changing the file.
For installer-managed `package.json` recovery, FlowGuard writes a timestamped
`.flowguard-backup-*` before replacement; a failed backup blocks the write.
`--dry-run` uses the same package planning logic and reports malformed or
shape-invalid `package.json` as a planned backup-backed overwrite, never as a
merge.

Inspect the backup, repair the malformed JSON if needed, then rerun from the
repository root:

```bash
npx --package ./flowguard-core-{version}.tgz flowguard install \
  --host opencode --install-scope repo \
  --core-tarball ./flowguard-core-{version}.tgz \
  --checksums-file ./checksums.sha256 --force
```

## Headless Runtime Host Selection

Headless host selection, wrapper status, and direct-host operation are owned by
[Distribution Model](./distribution-model.md#headless-operation).

## How It Works

In OpenCode chat, use the normal product sequence `/start`, `/task`, `/plan`,
`/approve`, `/implement`, and `/export`. FlowGuard runs validation automatically;
use `/check` only for manual recovery or explicit evidence recording.

The complete user-command, compatibility, and internal-tool reference is
[Commands](./commands.md). It is the canonical command surface.

### User-Facing Commands (OpenCode Workflow)

See [Commands](./commands.md#daily-workflow) for the normal workflow and its
complete product-command reference.

### Internal Tool Bindings (OpenCode Infrastructure)

See [Command Surface](./commands.md#command-surface) for the installed internal
tool bindings.

### Active-host and unproven-configuration safeguards

An uninstall deletes provably managed files; it does **not** guarantee that
an already running OpenCode service has unloaded its prior plugin instance.
If a native plugin entry was removed, the CLI prints an explicit next-step
notice: finish active work, reload that location or restart the service, and
verify the live plugin list no longer contains FlowGuard. Never interpret
file deletion alone as proof of host unload.

When a valid, scope-matched ownership manifest is absent, an existing
`flowguard.json` is preserved byte-for-byte instead of being deleted:
its ownership cannot be inferred from its filename. A partial/orphaned
installation may therefore require explicit operator cleanup after the
remaining artifacts are independently verified.

## Uninstall

```bash
npx --package ./flowguard-core-{version}.tgz flowguard uninstall \
  --host opencode --install-scope repo
```

Uninstall removes the proven managed OpenCode entrypoint and restores recorded
package-declaration changes. Removing an installer-created `package.json` does
not prove ownership of the contents of `node_modules`: a nonempty dependency
directory is preserved and reported, including any later-added files inside
`@flowguard/core`. Symlinks and non-directory dependency roots are also preserved;
only an empty directory is removed. Retained dependency bytes do not register the
removed plugin. Inspect them before any manual cleanup; do not delete a shared
dependency tree merely because FlowGuard was installed there.

## Local Development

Use the [Development Guide](./development/index.md) for contributor setup,
debugging, and dogfooding. `npm ci` installs exactly from the lockfile for a
reproducible checkout. Use `npm install` when deliberately changing
dependencies; it is the repository's required lockfile update command.

## Headless Operation

Headless operation is available through the selected host's native CLI. The
complete OpenCode, Claude Code, Codex, wrapper, and ACP guidance is in
[Distribution Model](./distribution-model.md#headless-operation).

### Non-Interactive Mode (opencode run)

Use the [central headless guide](./distribution-model.md#headless-operation)
for the host CLI commands and their fail-closed input behavior.

### HTTP API Mode (opencode serve)

Use the [central headless guide](./distribution-model.md#http-api-mode-opencode-serve)
for OpenCode server authentication, session creation, and message examples.

### ACP Mode (Experimental)

Use the [central headless guide](./distribution-model.md#acp-mode-experimental)
for ACP's experimental STDIN/STDOUT integration path.

## Troubleshooting

### --core-tarball required

```
ERROR: --core-tarball is required.
Usage: npx --package ./flowguard-core-{version}.tgz flowguard install --host opencode --install-scope repo --core-tarball ./flowguard-core-{version}.tgz --checksums-file ./checksums.sha256
Download from: https://github.com/koeppben23/governed-runtime/releases
```

Ensure you have downloaded `flowguard-core-{version}.tgz` from the releases page.

### Tools not discovered

```bash
# Reinstall tools (requires --core-tarball again)
npx --package ./flowguard-core-{version}.tgz flowguard install \
  --host opencode --install-scope repo \
  --core-tarball ./flowguard-core-{version}.tgz \
  --checksums-file ./checksums.sha256 --force

# Check the host version and plugin discovery
opencode --version
opencode plugin list
```

### Permission errors

```bash
# Check write permissions
ls -la ~/.config/opencode/

# Fix permissions if needed
chmod 755 ~/.config/opencode/
```
