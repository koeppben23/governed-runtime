# Distribution Model

This document describes how FlowGuard is distributed, installed, and updated.

---

## Overview

FlowGuard uses **Option A1: Pre-built proprietary GitHub Release distribution** with installer-managed local runtime materialization and offline-resolvable file-based dependencies.

| Aspect                 | Value                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------ |
| **Distribution Model** | Pre-built npm pack output (`.tgz`)                                                               |
| **Artifact**           | `flowguard-core-{version}.tgz`                                                                   |
| **Acquisition**        | Operator downloads from approved release distribution point (GitHub Releases or internal mirror) |
| **Runtime Resolution** | Installer-managed local vendoring                                                                |
| **Offline Compatible** | Yes — all dependencies resolved locally                                                          |

---

## Delivery Scope

| Category                    | Description                             | Example                                               |
| --------------------------- | --------------------------------------- | ----------------------------------------------------- |
| **Technically Enforced**    | Properties guaranteed by implementation | Fail-closed, Hash-Chain integrity, Phase gates        |
| **Currently Delivered**     | Available in current release            | 18 phases (3 flows), 4 profiles, archive verification |
| **Optional**                | Can be enabled, not default             | Regulated mode, in-process custom profiles            |
| **Not Covered**             | Intentionally not implemented           | Multi-user, CI-native, compliance certification       |
| **Customer Responsibility** | Customer must handle                    | Backup, network segmentation, compliance mapping      |

Release publication is tag-driven (`v*`). If no release tag has been published yet, the GitHub Releases page can be empty for that snapshot.

---

## Artifact Contents

The `flowguard-core-{version}.tgz` contains:

| Component       | Description                                                           |
| --------------- | --------------------------------------------------------------------- |
| **CLI**         | `flowguard` command (install, uninstall, doctor, run, serve, inspect) |
| **Core**        | State machine, rails, adapters, audit, config                         |
| **Integration** | OpenCode tools, plugin, command prompts                               |
| **Templates**   | Package.json, opencode.jsonc, mandates                                |

Each tagged release on GitHub Releases additionally publishes the following
companion artifacts alongside the tarball:

| Companion artifact | Purpose                                                                        |
| ------------------ | ------------------------------------------------------------------------------ |
| `checksums.sha256` | SHA-256 of `flowguard-core-{version}.tgz`; consumed by the FlowGuard installer |
| `sbom.cdx.json`    | CycloneDX 1.6 SBOM enumerating runtime dependencies                            |
| Build provenance   | SLSA-style provenance attestation via `actions/attest-build-provenance`        |
| `LICENSE`          | Plain-text copy of the FlowGuard license accompanying the release              |

---

## Headless Operation

FlowGuard operates within the selected host runtime. Headless modes are achieved via the selected host's native CLI interface:

### Host Headless Modes

| Host            | Non-interactive command                          | Serve support                                                                                          |
| --------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| **OpenCode**    | `opencode run "prompt"`                          | `opencode serve --port 4096`                                                                           |
| **Claude Code** | `claude -p "prompt" --output-format stream-json` | Not verified; `npx --package ./flowguard-core-{version}.tgz flowguard serve --host claude-code` blocks |
| **Codex**       | `codex --non-interactive --prompt "prompt"`      | Not verified; `npx --package ./flowguard-core-{version}.tgz flowguard serve --host codex` blocks       |

### FlowGuard Headless Wrapper (EXPERIMENTAL)

FlowGuard provides a CLI wrapper for headless operation. Run it through the
verified tarball rather than relying on a PATH-installed `flowguard` binary:

```bash
# Execute FlowGuard commands non-interactively (EXPERIMENTAL)
npx --package ./flowguard-core-{version}.tgz flowguard run --host opencode -- "Inspect the project without activating FlowGuard"
npx --package ./flowguard-core-{version}.tgz flowguard run --host claude-code -- "Run /validate"
npx --package ./flowguard-core-{version}.tgz flowguard run --host codex -- "Run /status"

# Start a verified native server (OpenCode only)
npx --package ./flowguard-core-{version}.tgz flowguard serve --host opencode --port 4096
```

Host resolution is strict: CLI `--host` overrides `host.defaultHost` in `.opencode/flowguard.json`, which overrides the built-in default `opencode`. Invalid config and missing host binaries fail explicitly; FlowGuard never falls back to another host.

`npx --package ./flowguard-core-{version}.tgz flowguard serve --host claude-code` and `npx --package ./flowguard-core-{version}.tgz flowguard serve --host codex` fail closed with `HOST_SERVE_UNSUPPORTED` until a verified native long-running serve/session mode exists for those hosts.

**Status:** This feature is being refined. For production CI, use the official host commands directly:

```bash
# Direct host usage (recommended)
opencode run "Inspect the project without activating FlowGuard"
opencode serve --port 4096
claude -p "Run /validate" --output-format stream-json
codex --non-interactive --prompt "Run /status"
```

**Note:** Selecting `codex` or `claude-code` for `flowguard run` selects the host process and argument shape only. It does not prove native plugin load, hook trust, MCP activation, or governance enforcement unless those checks are verified separately.

OpenCode prompt text (including "Run /start" or "Run /hydrate") is not activation
authority. Activate through the actual native `/start [mode]` command callback,
or a canonically authorized `StartGovernance` RPC request. The examples above
are ungoverned host invocations, not evidence of headless governance acceptance.

**Headless ambiguity handling:** In non-interactive automation (`flowguard run`, `flowguard serve`, `opencode run`, API-driven execution), operators must provide all required inputs up front. Missing safety-critical input returns `BLOCKED`; there is no follow-up question loop in headless mode.

### HTTP API Mode (opencode serve)

Start the OpenCode HTTP server for API access, optionally with basic auth:

```bash
OPENCODE_SERVER_PASSWORD=secret opencode serve --port 4096
```

Create a session and send an ungoverned message through the API:

```bash
curl -u opencode:secret -X POST http://localhost:4096/session \
  -H "Content-Type: application/json" \
  -d '{"title": "flowguard-session"}'

curl -u opencode:secret -X POST http://localhost:4096/session/{sessionId}/message \
  -H "Content-Type: application/json" \
  -d '{"parts": [{"type": "text", "text": "Inspect the project without activating FlowGuard"}]}'
```

This text-message request does not activate governance. Native OpenCode V2
activation requires the actual `/start [mode]` command callback or a canonically
authorized `StartGovernance` request; sending either name as prompt text is not
equivalent. This example is not evidence of governed HTTP/API acceptance.

See the [OpenCode Server Documentation](https://opencode.ai/docs/server/) for
the full API reference.

### ACP Mode (Experimental)

The Agent Client Protocol (ACP) provides STDIN/STDOUT-based communication:

```bash
opencode acp
```

**Status:** Experimental — ACP is treated as a compatibility surface for editor/IDE integration.

For CI/headless automation, use the host CLI directly:
opencode run "prompt"
opencode serve --port 4096
claude -p "prompt" --output-format stream-json
codex --non-interactive --prompt "prompt"

FlowGuard wrappers are experimental convenience commands.

See [docs/experimental-acp.md](./experimental-acp.md) for research findings.

---

## Installation Flow

### 1. Download Artifact

```bash
# Download from your approved release source
#    (e.g., GitHub Releases, internal artifact store)

# Required before the first npx execution. The strict manifest check rejects
# malformed lines and requires exactly one entry for the executed tarball.
TARBALL=./flowguard-core-{version}.tgz
CHECKSUMS=./checksums.sha256
EXPECTED_SHA256="$(node -e 'const fs=require("fs"),path=require("path");const [t,m]=process.argv.slice(1);const name=path.basename(t);const lines=fs.readFileSync(m,"utf8").split(/\r?\n/).filter(l=>l.trim().length>0);const entries=lines.map(l=>{const x=/^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(l.trim());return x?{hash:x[1].toLowerCase(),file:x[2]}:null});if(entries.some(e=>e===null))process.exit(1);const target=entries.filter(e=>path.basename(e.file)===name);if(target.length!==1)process.exit(1);process.stdout.write(target[0].hash);' "$TARBALL" "$CHECKSUMS")" &&
ACTUAL_SHA256="$(sha256sum "$TARBALL" | cut -d' ' -f1)" &&
test "$ACTUAL_SHA256" = "$EXPECTED_SHA256"
```

### 2. Initialize OpenCode Integration (Standard)

Run repository-scoped commands from the target repository root; relative target
and artifact paths resolve against the current working directory. The approved
local tarball is the authoritative package source. No global installation is
required, and `flowguard` is invoked through `npx --package <tarball>` rather
than PATH.

```bash
npx --package ./flowguard-core-{version}.tgz flowguard install \
  --host opencode --install-scope repo \
  --core-tarball ./flowguard-core-{version}.tgz \
  --checksums-file ./checksums.sha256 --no-restart-host
```

By default the installer verifies the tarball against `checksums.sha256` in the
same directory as the tarball. Use `--checksums-file <path>` for a non-adjacent
checksum file. Missing or mismatched checksum evidence blocks installation.

**Trust basis:** `checksums.sha256` is an integrity manifest published alongside
the exact release artifact. Obtain both from the same approved release source
(such as the matching GitHub Release, internal artifact store, or an approved
mirror) and verify the source itself against the release record, tag, and
provenance attestation when available. A manifest from an untrusted mirror only
proves consistency with that mirror; it does not independently establish
authenticity. FlowGuard binds verification to the exact filename and SHA-256
entry before package execution, but does not replace release-signature or
distribution-channel trust.

The installer:

1. Requires an explicit `--install-scope repo|global`; missing scope fails before any change
2. Materializes the release artifact into `vendor/flowguard-core-{version}.tgz`
3. Writes `package.json` with `file:`-based dependency
4. Installs the native OpenCode plugin, commands, reviewer agent, and passive mandates
5. Validates `flowguard.json` strictly; reinstall preserves existing settings/policy unless an explicit authorized change is requested

Existing OpenCode JSON/JSONC, comments, instructions, model/variant selection and
permissions are preserved byte-for-byte. `flowguard-mandates.md` is passive and
is not registered in `instructions[]`. `--dry-run` previews operations without
changing files, configuration, dependencies, or host processes; any npm/npx
cache activity before the CLI starts is outside that installer guarantee.

---

## Dependency Resolution

### file:-Based Dependencies

FlowGuard uses `file:`-based npm dependencies for offline resolution:

```json
{
  "dependencies": {
    "@flowguard/core": "file:./vendor/flowguard-core-{version}.tgz"
  }
}
```

**Installer-managed:** The installer writes a `file:` dependency. For A1 distribution, the operator downloads the artifact and provides it to the installer. Registry-based resolution is not supported in A1 mode.

### Offline-Capable Runtime

After installation, FlowGuard's package dependencies resolve from the local
`vendor/` directory and the default workflow is offline-capable. Outbound
runtime network access only occurs when an operator explicitly invokes or
configures one of the following network-dependent surfaces:

- `/review url=...` — HTTPS content loading for content-aware review.
- `policy.identityProvider.mode = 'jwks'` with `jwksUri` — remote JWKS refresh.
- `policy.audit.timestampAssurance.mode = 'tsa_critical'` with `tsaUrl` — RFC
  3161 timestamp authority requests on critical audit events.
- `policy.audit.timestampAssurance.mode = 'ntp_check'` with `ntpServers` —
  NTP drift checks against the configured servers.
- Claude Code HTTP hook mode (`flowguard-hook-server`) — bound to `127.0.0.1`
  by default but still starts a local listener.

---

## Upgrade & Rollback

### Upgrade

```bash
# Acquire the artifact from your organization's approved release distribution point.
# Verify the SHA-256 checksum against the published release record before installation.

# Reinstall with new tarball from the target repository root (use original host/scope)
npx --package ./flowguard-core-{new}.tgz flowguard install \
  --host opencode --install-scope repo \
  --core-tarball ./flowguard-core-{new}.tgz \
  --checksums-file ./checksums.sha256 --no-restart-host --force
```

Keep the matching release `checksums.sha256` next to the new tarball, or pass it
with `--checksums-file <path>`.

### Rollback

```bash
# Reinstall with previous tarball (use original host/scope)
npx --package ./flowguard-core-{old}.tgz flowguard install \
  --host opencode --install-scope repo \
  --core-tarball ./flowguard-core-{old}.tgz \
  --checksums-file ./checksums.sha256 --force
```

Rollback requires the checksum evidence for the previous tarball as well.

**Customer Responsibility:** Maintain archives of previous `flowguard-core-{version}.tgz` artifacts for rollback capability.

---

## Uninstall

To remove FlowGuard from an environment:

```bash
# Remove OpenCode integration
npx --package ./flowguard-core-{version}.tgz flowguard uninstall --host opencode --install-scope repo
```

The uninstall command removes all FlowGuard-owned files from `~/.config/opencode/` (or `./.opencode/` for repo scope) and cleans up the `opencode.jsonc` instruction entries. `flowguard-mandates.md` is also removed. Your `AGENTS.md` is never touched.

---

## Air-Gapped Environments

FlowGuard is designed for air-gapped deployment:

1. Download `flowguard-core-{version}.tgz` and `checksums.sha256` on a connected machine
2. Transfer both files to air-gapped environment (USB, internal artifact store)
3. Install from the target repository root: `npx --package ./flowguard-core-{version}.tgz flowguard install --host opencode --install-scope repo --core-tarball ./flowguard-core-{version}.tgz --checksums-file ./checksums.sha256 --no-restart-host`

No network access is required during installation or default runtime workflows
when local artifacts are used and network-dependent features are not configured
or invoked.

---

## Integrity Verification

| Check                     | Mechanism                                                    | Enforced By                                                         |
| ------------------------- | ------------------------------------------------------------ | ------------------------------------------------------------------- |
| Artifact integrity        | SHA-256 checksum in `checksums.sha256`                       | FlowGuard installer                                                 |
| Supply chain transparency | CycloneDX 1.6 SBOM (`sbom.cdx.json`)                         | Released alongside `.tgz`                                           |
| Build provenance          | SLSA-style attestation via `actions/attest-build-provenance` | Released alongside `.tgz` (verifiable with `gh attestation verify`) |
| Content digest            | SHA-256 in `flowguard-mandates.md`                           | FlowGuard runtime                                                   |
| Dependency resolution     | `file:` path validation                                      | npm                                                                 |
| State integrity           | Zod schema validation                                        | FlowGuard runtime                                                   |
| Audit chain integrity     | SHA-256 hash chain                                           | FlowGuard runtime                                                   |

---

## Customer Responsibilities

| Area                      | Responsibility                                                                  |
| ------------------------- | ------------------------------------------------------------------------------- |
| **Artifact procurement**  | Download from GitHub Releases                                                   |
| **Checksum verification** | Verify SHA-256 before installation                                              |
| **Artifact archival**     | Maintain rollback copies                                                        |
| **Network isolation**     | Disable or avoid network-dependent features where outbound access is prohibited |
| **Backup**                | Archive `.opencode/` directory for disaster recovery                            |
| **Compliance mapping**    | Map FlowGuard controls to regulatory requirements                               |

---

FlowGuard Version: 2.0.0-tp.4
_Last Updated: 2026-04-15_
