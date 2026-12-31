# Multi-Platform Deployment Guide

FlowGuard includes three host integration mechanisms. This guide covers
installation and configuration for each. OpenCode is the official primary
reference integration and the only host in the official supported scope;
recorded native end-to-end acceptance is bound to OpenCode CLI/Server `2.2.5` on
macOS arm64. Claude Code and Codex are experimental, hook-gated integrations:
native end-to-end governance acceptance remains `NOT_VERIFIED` and they are not
part of the official supported scope. See
[Host Support Scope](./support-model.md) and
[Platform Limitations](./platform-limitations.md) for the boundary conditions.

## Platform Comparison

| Capability        | OpenCode Plugin | Claude Code                 | Codex        |
| ----------------- | --------------- | --------------------------- | ------------ |
| Enforcement Level | `synchronous`   | `hook_gated`                | `hook_gated` |
| Hook Transport    | In-process      | HTTP or Command             | Command      |
| Arg Mutation      | Yes             | No                          | No           |
| Context Injection | Yes             | Yes (PreCompact)            | No           |
| Reviewer Spawn    | SDK-native      | LLM-driven                  | LLM-driven   |
| Latency           | <1ms            | <20ms (HTTP) / ~150ms (cmd) | ~150ms       |

## Distribution Reality

FlowGuard is **not** published to the npm registry and does **not** ship as
an OpenCode plugin-registry entry. The only supported install source is a
GitHub Release tarball named `flowguard-core-{version}.tgz`, consumed by the
FlowGuard installer CLI. See `docs/distribution-model.md` for the full
contract. All install commands in this guide use that tarball-driven flow.

## OpenCode Plugin (Primary)

### Installation

Download `flowguard-core-{version}.tgz` and `checksums.sha256` from
the [GitHub Releases page](https://github.com/koeppben23/governed-runtime/releases)
into the working directory (or pass absolute paths), then run from the target
repository root for repository scope or any directory for global scope. Invoke
FlowGuard through `npx --package <tarball>`; installation does not add
`flowguard` to PATH. Verify the checksum before the first `npx` execution.

```bash
# Required before any package code executes. The strict manifest check rejects
# malformed lines and requires exactly one entry for the executed tarball.
TARBALL=./flowguard-core-{version}.tgz
CHECKSUMS=./checksums.sha256
EXPECTED_SHA256="$(node -e 'const fs=require("fs"),path=require("path");const [t,m]=process.argv.slice(1);const name=path.basename(t);const lines=fs.readFileSync(m,"utf8").split(/\r?\n/).filter(l=>l.trim().length>0);const entries=lines.map(l=>{const x=/^([0-9a-fA-F]{64})\s+\*?(.+)$/.exec(l.trim());return x?{hash:x[1].toLowerCase(),file:x[2]}:null});if(entries.some(e=>e===null))process.exit(1);const target=entries.filter(e=>path.basename(e.file)===name);if(target.length!==1)process.exit(1);process.stdout.write(target[0].hash);' "$TARBALL" "$CHECKSUMS")" &&
ACTUAL_SHA256="$(sha256sum "$TARBALL" | cut -d' ' -f1)" &&
test "$ACTUAL_SHA256" = "$EXPECTED_SHA256" &&

# Install FlowGuard into the global OpenCode user-config
npx --package ./flowguard-core-{version}.tgz flowguard install \
  --host opencode \
  --core-tarball ./flowguard-core-{version}.tgz \
  --checksums-file ./checksums.sha256 \
  --install-scope global \
  --force
```

The installer writes the OpenCode plugin, custom tools, command prompts,
reviewer agent, and managed mandates under `~/.config/opencode/`. For a
repo-scoped install (committed to version control) replace
`--install-scope global` with `--install-scope repo`.

### Configuration

No additional configuration is needed — OpenCode loads the installed plugin
automatically. Hooks register in-process on plugin load; no separate hook
server is required.

### Verification

```bash
# FlowGuard's own doctor reports the installed assets and computed config.
npx --package ./flowguard-core-{version}.tgz flowguard doctor \
  --host opencode --install-scope global
```

Expected output (truncated):

```
  Installation and configuration checks:
    [ok] ~/.config/opencode/flowguard-mandates.md
    [ok] ~/.config/opencode/plugins/flowguard/index.ts
    [ok] ~/.config/opencode/agents/flowguard-reviewer.md
    [ok] ~/.config/opencode/commands/hydrate.md
    ... (installed command files)
    [ok] ~/.config/opencode/package.json
    [ok] flowguard.json — config valid
  Host registration, capabilities, and trust projection:
    [NOTE] ... configured / NOT_VERIFIED_NATIVE_LOAD / NOT_VERIFIED_RUNTIME
  Operational readiness checks:
    [warn] Native V2 runtime load, INACTIVE parity, operator UI and reviewer assurance NOT_VERIFIED
  Policy resolution:
    [NOTE] policy.configured — defaultMode=... configScope=... file=...
    [NOTE] policy.resolved — requested=... effective=... resolutionSource=... gate=... configScope=... file=...
    [NOTE] policy.session — ...
  Status: HEALTHY_WITH_WARNINGS
  M/N actionable checks passed
  Readiness: installation/configuration checks do not prove native host registration, plugin load, or governance activation.
```

OpenCode's own diagnostics do not emit a FlowGuard-specific status line —
rely on `npx --package ./flowguard-core-{version}.tgz flowguard doctor` for
FlowGuard-side verification.

---

## Claude Code (Experimental)

Claude Code reads `.claude/hooks.json` and `.claude/mcp.json` from the
workspace root. After installing FlowGuard via the OpenCode-global install
above (which puts the `flowguard-hook-*` binaries on PATH), wire the hooks
and MCP server using the installed binary names — **not** ad-hoc
`node dist/hooks/...` paths.

### Option A: HTTP Hooks (Recommended)

HTTP hooks provide sub-20ms latency via a persistent server process.

#### 1. Start the hook server

```bash
# Generate once per local deployment. Keep the token in the environment inherited
# by both Claude Code and the HTTP hook server; never commit it to hooks.json.
export FLOWGUARD_HOOK_TOKEN="$(openssl rand -hex 32)"

# Start the FlowGuard HTTP hook server (background).
flowguard-hook-server &

# Or with a custom port:
FLOWGUARD_HOOK_PORT=18462 flowguard-hook-server &

# Verify:
curl http://127.0.0.1:18462/health
# → {"status":"ok"}
```

`FLOWGUARD_HOOK_TOKEN` is mandatory, must contain at least 32 non-whitespace
characters, and is never logged by FlowGuard. Start Claude Code from the same
shell or service environment so it inherits this variable. The HTTP hook
configuration expands it only when it is listed in `allowedEnvVars` below.
`GET /health` is the sole unauthenticated endpoint. Every other request is
authenticated before FlowGuard evaluates its method or route.

The listener binds to `127.0.0.1` by default (`FLOWGUARD_HOOK_HOST`). Only
`127.0.0.1` and `::1` are accepted without explicit remote opt-in. Remote
binding requires `FLOWGUARD_HOOK_ALLOW_REMOTE=1` as well as the token. It does
not add TLS: use remote HTTP only behind a trusted network boundary or a
TLS-terminating reverse proxy, because bearer tokens sent over HTTP can be
observed on the network.

#### 2. Configure hooks.json

Place in `.claude/hooks.json` at workspace root:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "type": "http",
        "url": "http://127.0.0.1:18462/hooks/pre-tool-use",
        "headers": { "Authorization": "Bearer ${FLOWGUARD_HOOK_TOKEN}" },
        "allowedEnvVars": ["FLOWGUARD_HOOK_TOKEN"],
        "matcher": "Bash|Edit|Write",
        "timeout": 10000
      }
    ],
    "PostToolUse": [
      {
        "type": "http",
        "url": "http://127.0.0.1:18462/hooks/post-tool-use",
        "headers": { "Authorization": "Bearer ${FLOWGUARD_HOOK_TOKEN}" },
        "allowedEnvVars": ["FLOWGUARD_HOOK_TOKEN"],
        "matcher": "Bash|Edit|Write|mcp__flowguard__.*",
        "timeout": 30000
      }
    ],
    "SessionStart": [
      {
        "type": "http",
        "url": "http://127.0.0.1:18462/hooks/session-start",
        "headers": { "Authorization": "Bearer ${FLOWGUARD_HOOK_TOKEN}" },
        "allowedEnvVars": ["FLOWGUARD_HOOK_TOKEN"],
        "matcher": "startup"
      }
    ],
    "Stop": [
      {
        "type": "http",
        "url": "http://127.0.0.1:18462/hooks/stop",
        "headers": { "Authorization": "Bearer ${FLOWGUARD_HOOK_TOKEN}" },
        "allowedEnvVars": ["FLOWGUARD_HOOK_TOKEN"],
        "timeout": 15000
      }
    ]
  }
}
```

#### 3. Configure MCP server

Place in `.claude/mcp.json`:

```json
{
  "mcpServers": {
    "flowguard": {
      "command": "flowguard-mcp",
      "args": [],
      "env": {}
    }
  }
}
```

### Option B: Command Hooks

Command hooks spawn a new process per invocation (~150ms latency). They use
the same installed `flowguard-hook-*` binaries — no need for `dist/hooks/...`
paths.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "type": "command",
        "command": "flowguard-hook-pre",
        "matcher": "Bash|Edit|Write",
        "timeout": 10000
      }
    ],
    "PostToolUse": [
      {
        "type": "command",
        "command": "flowguard-hook-post",
        "matcher": "Bash|Edit|Write|mcp__flowguard__.*",
        "timeout": 30000
      }
    ],
    "SessionStart": [
      {
        "type": "command",
        "command": "flowguard-hook-session",
        "matcher": "startup"
      }
    ],
    "Stop": [
      {
        "type": "command",
        "command": "flowguard-hook-stop",
        "timeout": 15000
      }
    ]
  }
}
```

### Verification

```bash
# Test hook server health (HTTP mode)
curl -s http://127.0.0.1:18462/health | jq .

# Test pre-tool-use deny (investigation phase)
echo '{"tool_name":"Bash","tool_input":{"command":"rm -rf /"},"session_id":"test","cwd":"/project"}' \
  | curl -s -X POST http://127.0.0.1:18462/hooks/pre-tool-use \
      -H "Authorization: Bearer ${FLOWGUARD_HOOK_TOKEN}" \
      -H 'Content-Type: application/json' --data-binary @-

# Test MCP server
echo '{"jsonrpc":"2.0","method":"tools/list","id":1}' | flowguard-mcp
```

---

## Codex (Local, Experimental)

### Installation

Same tarball-driven install flow as OpenCode. The installer also seeds the
Codex host integration when `--host codex` is selected:

```bash
npx --package ./flowguard-core-{version}.tgz flowguard install \
  --host codex --install-scope global \
  --core-tarball ./flowguard-core-{version}.tgz \
  --checksums-file ./checksums.sha256 --force
```

`npm install -g flowguard` is **not** supported — there is no `flowguard`
package on the public npm registry.

### Configuration

#### hooks.json

Place in `.codex/hooks.json` at workspace root. Use the installed
`flowguard-hook-*` binaries (no `dist/...` paths):

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "type": "command",
        "command": "flowguard-hook-pre",
        "matcher": "^Bash$|^apply_patch$",
        "timeout": 10000
      }
    ],
    "PostToolUse": [
      {
        "type": "command",
        "command": "flowguard-hook-post",
        "matcher": "^Bash$|^apply_patch$|^mcp__flowguard__.*$",
        "timeout": 30000
      }
    ],
    "SessionStart": [
      {
        "type": "command",
        "command": "flowguard-hook-session",
        "matcher": "startup|resume|clear"
      }
    ],
    "Stop": [
      {
        "type": "command",
        "command": "flowguard-hook-stop",
        "timeout": 15000
      }
    ]
  }
}
```

#### MCP Server

Place in `.codex/mcp.json`:

```json
{
  "mcpServers": {
    "flowguard": {
      "command": "flowguard-mcp",
      "args": [],
      "env": {}
    }
  }
}
```

### Verification

```bash
# Confirm the FlowGuard MCP binary is resolvable
which flowguard-mcp

# Confirm the installed CLI version via doctor / the shipped VERSION file
npx --package ./flowguard-core-{version}.tgz flowguard doctor \
  --host opencode --install-scope global
# Or, without running the CLI (OpenCode global scope):
cat ~/.config/opencode/node_modules/@flowguard/core/VERSION

# Test phase gate (should deny in investigation phases)
echo '{"tool_name":"Bash","tool_input":{},"session_id":"s","cwd":"/project"}' \
  | flowguard-hook-pre
```

Codex is an experimental integration and is not part of the official supported
scope. Native end-to-end runtime support is **NOT_VERIFIED** in CI. See
[Host Support Scope](./support-model.md) and
`docs/platform-limitations.md` Gap 7 for the current scope of verified Codex
behavior.

---

## Codex (Cloud, Experimental)

Codex cloud tasks run in isolated containers. FlowGuard must be pre-installed
via the environment setup script.

### Setup

```bash
# In your Codex cloud environment setup:
FLOWGUARD_VERSION=2.0.0-tp.4 bash scripts/codex-cloud-setup.sh
```

The script downloads `flowguard-core-${FLOWGUARD_VERSION}.tgz` and
`checksums.sha256` from GitHub Releases, strictly verifies the exact tarball
before executing any package code, installs that verified artifact into
`FLOWGUARD_DIR`, symlinks the `flowguard*` and `flowguard-hook-*` binaries
into `FLOWGUARD_BIN`, and passes the same versioned tarball and checksum
manifest unchanged to the installer's host-wiring step (host `codex`, scope
`global`, with explicit `--core-tarball` and `--checksums-file` arguments).
Pass `FLOWGUARD_TARBALL=/path/to/flowguard-core-{version}.tgz` for a pre-staged image; a sibling
`checksums.sha256` (or `FLOWGUARD_CHECKSUMS`) is then mandatory. The tarball
filename must be `flowguard-core-<version>.tgz`, its embedded package version
must match that filename, and a set `FLOWGUARD_VERSION` must agree as well.
Remote tarball and checksum references must use HTTPS from the approved release
or internal artifact channel; insecure HTTP is rejected before download.
Missing, malformed, duplicate, version-mismatched or checksum-mismatched
evidence stops setup before `npm install` or the FlowGuard CLI runs.

### Environment Variables

| Variable                      | Default                       | Description                                                                                                                                                                                                                |
| ----------------------------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FLOWGUARD_VERSION`           | (required if no tarball)      | Release version to install (e.g. `2.0.0-tp.4`)                                                                                                                                                                             |
| `FLOWGUARD_TARBALL`           | (unset)                       | Local path or HTTPS URL to a pre-staged tarball named `flowguard-core-<version>.tgz`; if `FLOWGUARD_VERSION` is also set the versions must match; requires matching checksum evidence and package version before execution |
| `FLOWGUARD_CHECKSUMS`         | (unset)                       | Local path or HTTPS URL to the checksum manifest. Local tarballs default to a sibling `checksums.sha256`; URL/pre-staged tarballs require this or an adjacent HTTPS manifest URL                                           |
| `FLOWGUARD_REPO`              | `koeppben23/governed-runtime` | GitHub repo to download from                                                                                                                                                                                               |
| `FLOWGUARD_DIR`               | `/usr/local/lib/flowguard`    | Installation directory                                                                                                                                                                                                     |
| `FLOWGUARD_BIN`               | `/usr/local/bin`              | Binary symlink location                                                                                                                                                                                                    |
| `FLOWGUARD_SKIP_INSTALL_HOST` | `0`                           | If `1`, skip `npx --package <flowguard-core-tarball> flowguard install --host codex --install-scope global --core-tarball <flowguard-core-tarball>` (use when host config is mounted from outside)                         |

### Requirements

- Node.js `^22.19.0 || ^24.0.0` (22.19+ within 22.x, or 24.x); Node 20, 23, 25 and 26 are rejected
- `curl` for release/URL downloads (pre-installed in Codex containers)
- `npm` for local installation
- Mandatory SHA-256 manifest for every install path
- Write access to `FLOWGUARD_DIR` and `FLOWGUARD_BIN`
- Network access to GitHub Releases during setup, unless `FLOWGUARD_TARBALL` is
  set to a pre-staged path

### Verification

The setup script runs verification automatically (presence of all installed
binaries and a FlowGuard doctor run when host wiring is enabled). Manual
re-check:

```bash
which flowguard-mcp
npx --package ./flowguard-core-{version}.tgz flowguard doctor \
  --host codex --install-scope global
cat .codex/mcp.json
```

---

## Environment Variables (All Platforms)

| Variable                        | Default       | Description                                                                                                                                                                                              |
| ------------------------------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `FLOWGUARD_HOOK_PORT`           | `18462`       | HTTP hook server port (Claude Code)                                                                                                                                                                      |
| `FLOWGUARD_HOOK_HOST`           | `127.0.0.1`   | HTTP hook server bind address                                                                                                                                                                            |
| `FLOWGUARD_HOOK_TOKEN`          | Required      | Bearer token for all HTTP governance routes; never commit or log it                                                                                                                                      |
| `FLOWGUARD_HOOK_ALLOW_REMOTE`   | Unset         | Set exactly to `1` to permit a non-loopback HTTP bind; does not enable TLS                                                                                                                               |
| `FLOWGUARD_SESSION_DIR`         | (none)        | Canonical assertion for hook scripts (testing/CI): accepted only when the canonicalized path equals the authority-derived session directory; the MCP session resolver additionally containment-checks it |
| `FLOWGUARD_PROJECT_DIR`         | (none)        | Host-advertised project dir for MCP (Claude Code MCP template sets this from `${CLAUDE_PROJECT_DIR}`)                                                                                                    |
| `FLOWGUARD_MCP_TOOL_TIMEOUT_MS` | `30000` ms    | Per-call MCP response deadline; a timed-out execution is not cancelled and retains its slot until settlement                                                                                             |
| `FLOWGUARD_MCP_MAX_CONCURRENT`  | `10`          | Maximum active MCP tool executions shared by all tools in one MCP server process                                                                                                                         |
| `FLOWGUARD_MCP_MAX_PER_SECOND`  | `50` starts/s | Maximum tool starts in a rolling one-second window, shared by all tools in one MCP server process                                                                                                        |

> **MCP session resolution is fail-closed.** MCP `roots/list` is the sole
> repository authority. Every `file:` root and its Git worktree is resolved by
> real path; multiple worktrees require `FLOWGUARD_PROJECT_DIR` to select one
> already authorized worktree. `FLOWGUARD_SESSION_DIR` cannot select a
> repository and is accepted only below the bound workspace's session directory.
> There is no `cwd` fallback. Missing, changed, ambiguous, foreign, or symlink-
> escaped roots return `SESSION_UNRESOLVABLE`.

> **Hook session-directory override is fail-closed.** Hook transports resolve
> the canonical authority (worktree, fingerprint, host session id) from the
> payload `cwd` first; `FLOWGUARD_SESSION_DIR` is accepted only when its realpath
> equals that derived session directory. Foreign workspaces, wrong host
> sessions, symlink escapes, stale bindings, and unresolvable paths return
> `SESSION_OVERRIDE_MISMATCH`/`SESSION_OVERRIDE_UNRESOLVABLE`, and an
> unresolvable `cwd` fails closed even with an override set.

> **MCP execution limits are fail-closed.** All limit values must be positive,
> safe integers; invalid or timer-unsupported values prevent server startup.
> `MCP_TOOL_TIMEOUT` and `MCP_RATE_LIMITED` are structured non-error governance
> denials. Retry after active executions settle or the rolling one-second start
> window has advanced.

`FLOWGUARD_LOG_LEVEL` is **not** consumed by the runtime; the log level is
sourced exclusively from `config.logging.level` (see `docs/configuration.md`).

## Troubleshooting

### Hook not triggering

1. Verify the hook matcher regex matches the tool name.
2. Check the hook timeout is not set too low (minimum: 10000ms recommended).
3. Verify the hook binary is resolvable (`which flowguard-hook-pre`).

### MCP server not connecting

1. Verify `flowguard-mcp` is in `PATH`.
2. Check `.claude/mcp.json` or `.codex/mcp.json` syntax.
3. Test manually: `echo '{"jsonrpc":"2.0","method":"initialize","params":{"capabilities":{}},"id":1}' | flowguard-mcp`.

### HTTP hook server not responding

1. Check if the process is running: `curl http://127.0.0.1:18462/health`.
2. Check port conflicts: `lsof -i :18462`.
3. Check logs: the server writes to stderr.

### Phase gate denying unexpectedly

1. Run `flowguard_status` via MCP to check the current phase.
2. Verify the session is initialized (`flowguard_hydrate`).
3. Check if the phase allows the tool: investigation phases block mutating tools.
