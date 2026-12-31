# FlowGuard Documentation

Welcome to the FlowGuard documentation. FlowGuard is a host-aware, deterministic,
fail-closed workflow engine for AI-assisted software delivery. OpenCode is the
official primary reference integration, with recorded native end-to-end
acceptance scoped to OpenCode CLI/Server `2.2.5` on macOS arm64. Claude Code and
Codex are experimental integrations using MCP, hooks, and native packaging;
their native end-to-end acceptance remains `NOT_VERIFIED` and they are not part
of the official supported scope. See the
[Support Model](./support-model.md).

## Getting Started

### [Documentation Channels: Release vs Develop](./documentation-channels.md)

Choose the documentation that matches a published release artifact or a
`develop` snapshot, and understand the version boundary between them.

### [Release Guide: v2.0.0-tp.4](./release-v2.0.0-tp.4.md)

Version-bound installation, verification, reinstall, and uninstall steps for
the current `v2.0.0-tp.4 – Technical Preview` artifact. The historical
[v2.0.0-tp.3 guide](./release-v2.0.0-tp.3.md) remains for existing installations
and is not recommended for new installations or rollback.

### [Native OpenCode Host Baseline](./native-host-baseline.md)

Canonical summary of the native API package baseline, native CLI smoke candidate,
and retained historical host baseline.

### [Installation](./installation.md)

Learn how to install and configure FlowGuard.

### [Quick Start](./quick-start.md)

Verify the artifact, install for the officially supported OpenCode reference
integration, check readiness with `doctor`, and follow the first governed
OpenCode session walkthrough.

## User Guide

### [Commands](./commands.md)

Reference for all FlowGuard commands.

### [Desktop GUI Companion](./desktop.md)

Optional Desktop commands, read-only Workbench and ComposerPill behavior.

### [Phases](./phases.md)

Understanding the 18 workflow phases across 3 flows.

### [Policies](./policies.md)

Policy modes: Solo, Team, Team-CI, and Regulated.

### [Independent Review](./independent-review.md)

Plugin-orchestrated subagent review pipeline for `/plan`, `/architecture`, and `/implement`.

### [Profiles](./profiles.md)

Profile system for different tech stacks.

### [Archive](./archive.md)

Session archiving and verification.

### [Configuration](./configuration.md)

Configuration file reference.

### [Troubleshooting](./troubleshooting.md)

FAQ and error handling.

## Deployment

### [Air-Gapped Installation](./air-gapped-guide.md)

How to install FlowGuard in environments without internet access.

## Compliance

### [Enterprise Readiness & Threat Model](./enterprise-readiness.md)

Consolidated control narrative: guarantees, boundaries, threats, mitigations, and residual risk.

### [Security Assurance](./security-assurance.md)

Executable CI security gates, evidence, and explicit limits.

### [Trust Boundaries](./trust-boundaries.md)

Review contract for signed vs mutable data, writers, attacker models, fail-closed behavior, audit events, and operational log points.

### [OpenCode Host Boundary Attack Matrix](./opencode-host-boundary-attack-matrix.md)

Adversarial scenario ledger for the OpenCode host/plugin/SDK boundary: hook failure semantics, tool surface, session lifecycle, concurrency, compaction, adapter lifecycle, contract drift, and reviewer child-session lifecycle.

### [BSI C5 Mapping](./bsi-c5-mapping.md)

How FlowGuard capabilities map to BSI C5:2020 control domains.

### [MaRisk Mapping](./marisk-mapping.md)

How FlowGuard capabilities map to MaRisk controls for regulated financial environments.

### [BAIT Mapping](./ba-it-mapping.md)

How FlowGuard capabilities map to BAIT IT governance and development controls.

### [DORA Mapping](./dora-mapping.md)

How FlowGuard capabilities map to DORA ICT risk management requirements.

### [GoBD Mapping](./gobd-mapping.md)

How FlowGuard capabilities map to GoBD traceability and unalterability principles.

### [ISO/IEC 27001:2022 Evidence-to-Control Mapping](./iso27001-evidence-mapping.md)

How verified FlowGuard session evidence maps to organization-owned ISO/IEC 27001:2022 Annex A control mappings.

## Support

### [Support Model](./support-model.md)

Responsibilities, contact channels, and expectations.

## Development

### [Development Guide](./development/index.md)

Start here for contributor navigation, local setup, debugging, architecture, and
state-changing-operation guidance.

### [Development and Debugging](./development/debugging.md)

Canonical developer workflow for debugging FlowGuard across Vitest, CLI, MCP and live OpenCode host boundaries.

### [Developer Architecture Map](./development/architecture-map.md)

Where a change belongs, which authority owns it, and which architecture tests and checks must be updated.

### [Contributor Extension Points](./development/extension-points.md)

Public versus internal extension boundaries, owning authorities, and required verification for contributors.

### [Your First Change](./development/first-change.md)

A guided additive tool-response change, from owning file and test to required checks.

### [Following a State-Changing Operation](./development/state-changing-operation.md)

Trace human approval, export, regulated completion, audit processing, and recovery across the implementation.

### [Architecture Decisions](./decisions/README.md)

Repository-level architecture decision records (review zone budgets, root matrix, facades, governance boundaries, review transport, post-cutover diagnostics).

## Additional Resources

- [API Reference](https://koeppben23.github.io/governed-runtime/) — TypeScript API reference generated by TypeDoc in CI and published via GitHub Pages
- [Contributing](../CONTRIBUTING.md) — Authorized-contributor workflow and prior written permission
- [Project Governance](./project-governance.md) — Ticket readiness, PR contract, docs/changelog rules, and project fields
- [Product Identity](../PRODUCT_IDENTITY.md) — Product overview and architecture details
- [AGENTS.md](../AGENTS.md) — Local contributor guidance for AI-assisted development in this repository (not the installed mandate text; end users receive `flowguard-mandates.md` via the installer)
- [Agent Implementation Guidance](./agent-guidance/implementation.md) — Extended implementation rules
- [Agent Review Guidance](./agent-guidance/review.md) — Extended review rules
- [Agent High-Risk Guidance](./agent-guidance/high-risk.md) — High-risk safeguards
- [Agent Eval Suite](./agent-guidance/eval-suite.md) — Scenario-based quality evaluation

## Quick Reference

| Command               | Allowed In                                    | Description                             |
| --------------------- | --------------------------------------------- | --------------------------------------- |
| `/hydrate`            | Any                                           | Legacy compatibility; not V2 activation |
| `/status`             | Any                                           | Read-only workflow orientation          |
| `/ticket`             | READY, TICKET                                 | Record task, start ticket flow          |
| `/plan`               | TICKET, PLAN                                  | Generate plan                           |
| `/review-decision`    | PLAN_REVIEW, EVIDENCE_REVIEW, ARCH_REVIEW     | Policy-selected approval decision       |
| `/validate`           | VALIDATION                                    | Run checks                              |
| `/implement`          | IMPLEMENTATION                                | Execute plan                            |
| `/architecture`       | READY, ARCHITECTURE                           | Create/revise ADR                       |
| `/review`             | READY                                         | Start peer review flow                  |
| `/continue`           | Any                                           | Read-only next-action routing           |
| `/abort`              | Any                                           | Terminate                               |
| `/archive`            | COMPLETE, ARCH_COMPLETE, PEER_REVIEW_COMPLETE | Archive session                         |
| `/choose-workflow`    | TUI/Desktop companion                         | Canonical workflow/decision chooser     |
| `/flowguard-ui-probe` | Desktop companion                             | Read-only Workbench (experimental)      |
| `/flowguard-inline`   | Desktop companion                             | Refresh read-only composer status       |
