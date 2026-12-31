# Host Installation

This guide contains the host-specific installation, activation, and trust
details. Start with [Installation](./installation.md) for release artifact
verification and the standard install path.

OpenCode is the official primary reference integration, with recorded native
end-to-end acceptance scoped to OpenCode CLI/Server `2.2.5` on macOS arm64. The
Claude Code and Codex sections below are **experimental** integrations: installer,
doctor, packaging and validation paths exist, but native end-to-end governance
acceptance remains `NOT_VERIFIED` and neither host is part of the official
supported scope. See [Host Support Scope](./support-model.md).

All commands invoke FlowGuard through `npx` with the verified tarball
(`--package <tarball>`); installation does not add the `flowguard` binary to
PATH. For repository scope, change into
the target repository root first: relative plugin/config paths and relative
artifact paths resolve against the current working directory. Keep the matching
tarball and `checksums.sha256` in that directory or pass absolute paths.

Before the first `npx` execution for any host, download the matching
`flowguard-core-{version}.tgz` and `checksums.sha256` and verify them manually
before the first `npx` execution. Reject a manifest unless every non-empty line
is a well-formed SHA-256 entry and it has exactly one entry for that exact
tarball, then compare the `sha256sum` (macOS `shasum -a 256`) digest with that
entry, or on Windows compare `Get-FileHash ... -Algorithm SHA256` with that
single entry. Keep both files beside each
other or pass `--checksums-file <path>`; a missing or mismatched checksum blocks
the install before writes. Use the same `--host` and `--install-scope` for
`install`, `doctor`, and `uninstall`, and use `doctor --strict` in CI to fail on
installation/configuration warnings while runtime/trust readiness remains
explicitly `NOT_VERIFIED`.

## Claude Code (Experimental)

Install the approved local artifact with the Claude Code target:

```bash
npx --package ./flowguard-core-{version}.tgz flowguard install \
  --host claude-code --install-scope repo \
  --core-tarball ./flowguard-core-{version}.tgz \
  --checksums-file ./checksums.sha256
```

The plugin is installed at `.claude/flowguard-plugin/` for repository scope or
`~/.claude/flowguard-plugin/` for global scope. Load it with the installer
output, for example:

```bash
claude --plugin-dir .claude/flowguard-plugin
```

When the Claude CLI is available, validate the installed plugin:

```bash
claude plugin validate .claude/flowguard-plugin --strict
```

If that CLI is unavailable in the verification environment, record the check as
`NOT_VERIFIED`. The plugin is packaging, instruction, MCP, hook, and transport
surface only; validated, obligation-bound `ReviewFindings` remain the review
completion authority.

## Codex (Experimental)

Install and register the local Codex plugin:

```bash
npx --package ./flowguard-core-{version}.tgz flowguard install \
  --host codex --install-scope repo \
  --core-tarball ./flowguard-core-{version}.tgz \
  --checksums-file ./checksums.sha256
```

Repository scope writes `.agents/plugins/marketplace.json` and
`.agents/plugins/flowguard/`. Global scope writes `~/.agents/plugins/marketplace.json`
and `~/.codex/plugins/flowguard/`. The FlowGuard-owned marketplace entry uses a
local path relative to the marketplace root. For a repository this is
`./.agents/plugins/flowguard`. FlowGuard leaves the project's lint settings,
scripts and ignore rules unchanged. Tools that explicitly scan hidden directories
may still see the plugin.

If your repository already has a FlowGuard installation at `plugins/flowguard/`,
uninstall it with the original installer before installing this layout. Check
for preserved customer files and rerun the project baseline. The new installer
does not own that directory.

Codex hook enforcement additionally requires native trust configuration outside
the installer:

```text
[features]
plugin_hooks = true
```

Review the Codex `/hooks` trust prompts after enabling hooks. `PreToolUse` is a
guardrail for `Bash` and `apply_patch`, not a complete security boundary;
`PostToolUse` audits after execution and cannot roll back mutations. The
installer reports `NOT_VERIFIED_NATIVE_LOAD` until it has real native-load
evidence. Codex cloud-only operation is out of scope because this integration
requires local plugin files, local MCP execution, and local hook trust.

## Verify And Uninstall

Use `doctor` for the installed host:

```bash
npx --package ./flowguard-core-{version}.tgz flowguard doctor --host claude-code --install-scope repo
npx --package ./flowguard-core-{version}.tgz flowguard doctor --host codex --install-scope repo

# CI installation gate: fail on installation/configuration warnings; runtime/trust remains NOT_VERIFIED
npx --package ./flowguard-core-{version}.tgz flowguard doctor --host claude-code --install-scope repo --strict
npx --package ./flowguard-core-{version}.tgz flowguard doctor --host codex --install-scope repo --strict
```

The report proves installed files and projects host capability/trust status; it
does not prove native plugin load, active enforcement, trust approval, or review
approval. Set `FLOWGUARD_HOST_PLATFORM=claude-code` or
`FLOWGUARD_HOST_PLATFORM=codex` for MCP/tool execution so FlowGuard renders the
appropriate pending-instruction guidance.

Recovery and upgrades keep the selected host and scope. For an installed
current-format plugin, rerun the install command with `--force` and the
matching checksum evidence:

```bash
npx --package ./flowguard-core-{new}.tgz flowguard install \
  --host claude-code --install-scope repo \
  --core-tarball ./flowguard-core-{new}.tgz \
  --checksums-file ./checksums.sha256 --force

npx --package ./flowguard-core-{new}.tgz flowguard install \
  --host codex --install-scope repo \
  --core-tarball ./flowguard-core-{new}.tgz \
  --checksums-file ./checksums.sha256 --force
```

For an interrupted dependency transaction, follow the CLI recovery plan with
the exact `--host`, `--install-scope`, and `--core-tarball`; it executes a real
install/repair without `--dry-run`. Malformed configuration is corrected
manually before retrying; it is never migrated by `--force`. Use the same
`--host`, `--install-scope`, and checksum evidence for rollback with the
previous tarball.

Uninstall removes only FlowGuard-owned plugin and registration surfaces:

```bash
npx --package ./flowguard-core-{version}.tgz flowguard uninstall --host claude-code --install-scope repo
npx --package ./flowguard-core-{version}.tgz flowguard uninstall --host codex --install-scope repo
```

For a global installation, pass `--install-scope global` consistently to
`install`, `doctor`, and `uninstall`. The Claude plugin then lives under
`~/.claude/flowguard-plugin/`; Codex uses the global paths described above.

See [Platform Limitations](./platform-limitations.md) for the host enforcement
model and residual risks.
