# Deployment Model

This document describes how FlowGuard is deployed, where it runs, and how it integrates with the host environment.

---

## Deployment Overview

| Aspect                  | Value                                                                                                                                                              |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Deployment Type**     | Self-hosted, locally installed                                                                                                                                     |
| **Runtime Environment** | OpenCode is the official primary reference integration (CLI/Server `2.2.5`, macOS arm64); Claude Code and Codex are experimental and not in official scope         |
| **Installation Target** | Host-specific install roots; see installation docs for OpenCode `.opencode` / `~/.config/opencode`, Claude plugin/config paths, and Codex marketplace/plugin paths |
| **Network Behavior**    | Offline-capable by default; optional features may use HTTPS or localhost hooks                                                                                     |
| **Multi-Instance**      | Not supported (single-machine, no built-in multi-user coordination)                                                                                                |

---

## Delivery Scope

| Category                    | Description                  | Example                                                |
| --------------------------- | ---------------------------- | ------------------------------------------------------ |
| **Technically Enforced**    | Guarantees by implementation | Fail-closed, phase gates, hash chain                   |
| **Currently Delivered**     | Available in current release | CLI installer, host packaging, OpenCode tools, archive |
| **Optional**                | Can be enabled               | `--policy-mode regulated`, project-scoped install      |
| **Not Covered**             | Intentionally not provided   | Multi-user, distributed, hosted                        |
| **Customer Responsibility** | Operational decisions        | Network isolation, access control                      |

---

## Supported Deployment Modes

### Global Installation (Default)

FlowGuard is installed system-wide in `~/.config/opencode/`:

```
~/.config/opencode/
├── flowguard-mandates.md   # Managed mandates with content digest
├── package.json            # With file:-based @flowguard/core dependency
├── agents/
│   └── flowguard-reviewer.md   # Independent-review subagent prompt
├── plugins/
│   └── flowguard/
│       └── index.ts        # One native V2 default-export plugin; owns tools
└── commands/
    ├── hydrate.md
    ├── ticket.md
    └── ...
```

**Currently Delivered:**

- Single installation available across all projects
- Updates affect all projects using global install
- Configuration via `~/.config/opencode/flowguard.json` (global) or `.opencode/flowguard.json` (repo-scoped; doctor fails on missing config)

### Project Installation

FlowGuard is installed per-repository in `.opencode/`:

```
repository/
├── .opencode/              # Committed to repo
│   ├── flowguard-mandates.md
│   ├── package.json
│   └── ...
└── ...
```

**Optional:**

- Must be explicitly enabled with `--install-scope repo`
- Allows per-project policy mode selection
- Installation committed to version control

Native V2 installation does not write OpenCode configuration, global instruction
entries or build-agent permission rules. Mandates remain passive until verified
activation. This layout is an implementation checkpoint; installed INACTIVE
parity, operator UI and reviewer acceptance remain NOT_VERIFIED. See
[the installation boundary and archival recovery](./installation.md#native-v2-layout-and-fresh-install-boundary).

---

## Environment Requirements

### Prerequisites

| Component      | Requirement                                                  | Status                  |
| -------------- | ------------------------------------------------------------ | ----------------------- |
| **Runtime**    | Selected host runtime                                        | Customer Responsibility |
| **Node.js**    | `^22.19.0 \|\| ^24.0.0` (Node 20, 23, 25 and 26 unsupported) | Customer Responsibility |
| **Filesystem** | Read/write access to installation directory                  | Customer Responsibility |

### Runtime Characteristics

| Characteristic | Description                                                                                                                                                                                                                                                                                                                                                                       |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Memory**     | Minimal (state machine is pure, no heavy computation)                                                                                                                                                                                                                                                                                                                             |
| **CPU**        | Negligible (evaluation is sub-millisecond)                                                                                                                                                                                                                                                                                                                                        |
| **Disk I/O**   | On state read/write only                                                                                                                                                                                                                                                                                                                                                          |
| **Network**    | None required for default workflows. Explicit network-dependent surfaces (must each be disabled for true air-gapped operation): `/review url=...`, remote JWKS via `policy.identityProvider.jwksUri`, Claude Code HTTP hook mode (`flowguard-hook-server`), RFC 3161 TSA via `policy.audit.timestampAssurance.tsaUrl`, NTP drift via `policy.audit.timestampAssurance.ntpServers` |

---

## Integration Architecture

FlowGuard is host-aware. OpenCode is the official primary reference integration
and uses the strongest synchronous plugin path. Claude Code and Codex are
experimental integrations using MCP, hooks, and native packaging with
hook-gated, platform-limited guarantees; their native end-to-end acceptance
remains `NOT_VERIFIED`. See [Host Support Scope](./support-model.md).

### OpenCode Integration

FlowGuard integrates with OpenCode via:

| Component           | Purpose                              | Installed By        |
| ------------------- | ------------------------------------ | ------------------- |
| **Custom Tools**    | Bridge between LLM and state machine | FlowGuard installer |
| **Command Prompts** | Phase-specific behavioral guidance   | FlowGuard installer |
| **Audit Plugin**    | Automatic event recording            | FlowGuard installer |
| **Mandates**        | FlowGuard rules for LLM              | FlowGuard installer |

### Adapter Layer

| Adapter         | Responsibility                                       |
| --------------- | ---------------------------------------------------- |
| **Persistence** | Read/write session state (JSON, Zod-validated)       |
| **Workspace**   | Discover repository files, manage workspace registry |
| **Git**         | Repository fingerprint, metadata                     |
| **Binding**     | Workspace-to-session binding                         |
| **Context**     | Host context (session ID, user info)                 |

---

## Security Boundaries

| Boundary              | Enforced By                                                                | Customer Responsibility        |
| --------------------- | -------------------------------------------------------------------------- | ------------------------------ |
| **FlowGuard runtime** | Code (host-dependent: synchronous on OpenCode, hook-gated on Claude/Codex) | Protect installation directory |
| **Session state**     | Zod schemas (platform-independent)                                         | Protect `.opencode/` directory |
| **Audit trail**       | Hash chain (platform-independent)                                          | Protect JSONL file             |
| **Archives**          | Manifest + digests (platform-independent)                                  | Secure archive storage         |

---

## Deployment Scenarios

### Standard Developer Machine

**Currently Delivered:**

- Global installation in `~/.config/opencode/`
- Per-project activation via `.opencode/` if needed
- Local filesystem storage for session state, audit trails, and archives unless
  an operator exports or copies them

**Customer Responsibility:**

- OS user permissions
- Filesystem backup
- Access control to developer machine

### Air-Gapped Environment

**Currently Delivered:**

- Artifact-based installation (no network during install)
- `file:`-based dependency resolution
- Offline operation when network-dependent features are not configured or invoked

**Customer Responsibility:**

- Artifact procurement (download on connected machine)
- Secure transfer to air-gapped environment
- Artifact archival for rollback

### Regulated Environment

**Optional:**

- Regulated policy mode (`--policy-mode regulated`)
- Four-eyes principle enforcement
- Enhanced audit requirements

**Customer Responsibility:**

- Network isolation verification
- Compliance mapping to organizational requirements
- Audit evidence retention

---

## Limitations

| Limitation           | Impact                                               | Workaround                                                                              |
| -------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **Single-machine**   | No distributed sessions                              | External coordination                                                                   |
| **Session access**   | Multi-user access requires customer-managed controls | OS-level access controls, host-level account separation, external workflow coordination |
| **No hosted option** | No managed service                                   | Self-hosted only                                                                        |
| **Local storage**    | No cloud sync                                        | Manual archive transfer                                                                 |

---

FlowGuard Version: 2.0.0-tp.2
_Last Updated: 2026-04-15_
