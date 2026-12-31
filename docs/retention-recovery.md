# Retention and Recovery

This document describes data retention policies and recovery procedures for FlowGuard.

---

## Overview

FlowGuard manages several types of data with different retention requirements. This document defines what is retained, for how long, and how to recover from failures.

---

## Delivery Scope

| Category                    | Description                  | Example                            |
| --------------------------- | ---------------------------- | ---------------------------------- |
| **Technically Enforced**    | Guarantees by implementation | Hash chain, state schema           |
| **Currently Delivered**     | Available in current release | Archive with verification          |
| **Optional**                | Can be configured            | Retention policies                 |
| **Not Covered**             | Intentionally not provided   | Automated backup, cloud storage    |
| **Customer Responsibility** | External to FlowGuard        | Backup schedules, archival storage |

---

## Data Retention Matrix

### FlowGuard Data Lifecycle

| Data Type              | FlowGuard Preserves | Until               | Customer Retains        |
| ---------------------- | ------------------- | ------------------- | ----------------------- |
| **Session state**      | Yes                 | Archived or cleaned | Archive indefinitely    |
| **Audit trail**        | Yes                 | Archived            | Archive indefinitely    |
| **Discovery snapshot** | Yes                 | Archived            | Archive indefinitely    |
| **Archives**           | —                   | —                   | Customer responsibility |

### Installation Data Lifecycle

| Data Type            | FlowGuard Preserves | Until       | Customer Responsibility |
| -------------------- | ------------------- | ----------- | ----------------------- |
| **CLI installation** | Yes                 | Uninstalled | Archive artifacts       |
| **Configuration**    | Yes                 | Changed     | Version control         |
| **Mandates**         | Yes                 | Updated     | Content verification    |

### Retention Triggers

| Event                                | FlowGuard Action      | Customer Action                                                                                                                                         |
| ------------------------------------ | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Session reaches `EXPORT_READY`**   | Preserves state       | Run `/export`; export is admissible only in `EXPORT_READY`                                                                                              |
| **Session reaches a terminal phase** | Preserves state       | Run `/archive` only in terminal, non-aborted phases (`COMPLETE`, `ARCH_COMPLETE`, `PEER_REVIEW_COMPLETE`, `REJECTED`); active phases cannot be archived |
| **Session abort**                    | Preserves state       | Preserve evidence for analysis only; an aborted session is not exportable as a verifiable audit package and cannot be archived                          |
| **Workspace change**                 | Marks session invalid | Complete the session before the change; archive it once terminal and non-aborted                                                                        |
| **Version upgrade**                  | Installs new version  | Complete active sessions (archive terminal ones) with the previous artifact                                                                             |

---

## Archive Lifecycle

### Archive Creation

`/export` is admissible only in `EXPORT_READY` and creates the completion
package. `/archive` requires a terminal, non-aborted session (`COMPLETE`,
`ARCH_COMPLETE`, `PEER_REVIEW_COMPLETE`, or `REJECTED`). Active sessions block
with `COMMAND_NOT_ALLOWED`; aborted sessions are retained for analysis only,
block, and are not exportable as verifiable audit packages or archivable. See
[Archive](./archive.md#archive-process).

| Step | Command               | Description                            |
| ---- | --------------------- | -------------------------------------- |
| 1    | Complete the workflow | Reach an eligible terminal phase       |
| 2    | `/archive`            | Create `.tar.gz` with current manifest |
| 3    | Verify                | Run integrity checks                   |
| 4    | Store                 | Move to archival storage               |

**Currently Delivered:**

- `verifyArchive()` with multi-check validation
- SHA-256 file hashes in manifest
- Content digest for complete archive

### Raw-Evidence Archive Contents

Completion exports are stored as `export-{sessionId}.tar.gz`; the user
`/archive` package uses `{sessionId}.tar.gz` and regulated evidence uses
`regulated-{sessionId}.tar.gz`. Distinct names keep a verified export intact
across later archiving.

```
{sessionId}.tar.gz
├── archive-manifest.json                  # Session metadata, file inventory, digests
├── state/session-state.json               # Final session state (raw)
├── audit/audit.jsonl                      # Complete audit trail (hash-chained)
├── audit/decision-receipts.v1.json        # Decision receipt projection (raw)
├── context/discovery-snapshot.json        # Repository discovery snapshot
├── context/profile-resolution-snapshot.json # Profile resolution evidence
├── reports/review-report.json             # Review report when /review ran (raw)
└── artifacts/                             # Append-only evidence artifacts
    ├── ticket.v*.{md,json}
    ├── plan.v*.{md,json}
    └── architecture-review-card.<digest>.{md,json}  # ADR evidence (architecture flow)
```

Archive Layout v2 defaults to a redacted sharing archive (`basic`,
`includeRaw=false`), which is `not_verifiable` because canonical raw evidence is
intentionally omitted. An authorized raw export uses
`redactionMode=none, includeRaw=true` after enabling
`archive.redaction.allowRawExport`; its manifest records `rawIncluded: true` and
the `raw_audit_evidence_export` risk flag. ADRs are emitted as `architecture-review-card.*` evidence artifacts
under `artifacts/` — there is no top-level `adr/` directory in the archive.

Redacted sharing archives use the corresponding `*.redacted.*` state, audit,
receipt, and review-report paths when present; they do not contain the raw paths
shown above.

### Archive Verification

| Check                 | Purpose                    |
| --------------------- | -------------------------- |
| Manifest presence     | Archive is complete        |
| File completeness     | All expected files present |
| File digests          | Individual file integrity  |
| Content digest        | Overall archive integrity  |
| Discovery consistency | State linked to discovery  |
| State validity        | Session state is parseable |

**Currently Delivered:**

- Multi-check `verifyArchive()` function
- Structured finding codes for each check

---

## Recovery Procedures

### Session Recovery

| Scenario         | Recovery Method                 | Notes                                                      |
| ---------------- | ------------------------------- | ---------------------------------------------------------- |
| **State lost**   | Extract from archive            | Verify archive and hash-chain integrity first              |
| **Audit lost**   | Extract from archive            | Verify archive and hash-chain integrity first              |
| **Disk failure** | Fresh install + archive extract | Verify schema compatibility before restoring session files |

**Procedure:**

1. Install FlowGuard on the new machine (with the matching release for the
   archived schema contract).
2. Verify the archive integrity with the archive verifier or the offline
   verifier documented in [Archive](./archive.md#verification).
3. Extract the archive: `tar -xzf {sessionId}.tar.gz`.
4. Preserve the extracted evidence and inspect reasons with `/status`; do not
   mutate persisted state to force cross-schema compatibility.

**Version scope:** archive restore re-creates evidence at the schema version
that wrote it. A pre-hard-cut session stays unreadable after restore; use the
operator recovery tree in [Upgrade and Rollback](./upgrade-rollback.md#operator-recovery-for-incompatible-persisted-state)
instead of restoring session files across a schema boundary.

### Disaster Recovery

| Step | Action                                                                                                            | Owner         |
| ---- | ----------------------------------------------------------------------------------------------------------------- | ------------- |
| 1    | Restore `.opencode/` directory                                                                                    | Customer      |
| 2    | Verify installation: `npx --package <flowguard-core-tarball> flowguard doctor --host <host> --install-scope repo` | Customer      |
| 3    | Verify archives                                                                                                   | Customer      |
| 4    | Preserve evidence of incomplete sessions (running sessions cannot be archived)                                    | Session owner |

### Backup Recommendations

| Data                      | Frequency            | Method                                                          |
| ------------------------- | -------------------- | --------------------------------------------------------------- |
| **Active sessions**       | Daily or per session | Copy the session directory to external storage (not `/archive`) |
| **Archives**              | Weekly incremental   | External storage                                                |
| **Installation artifact** | Per version          | Artifact repository                                             |
| **Configuration**         | On change            | Version control                                                 |

**Customer Responsibility:**

- Automated backup scheduling
- Off-site storage
- Backup encryption (if required)
- Restore testing

---

## Data Disposal

### Session Data Disposal

| Data                   | Disposal Method            | Notes                 |
| ---------------------- | -------------------------- | --------------------- |
| **Active session**     | Complete and archive first | Preserves evidence    |
| **Audit trail**        | Archive or delete          | Archive recommended   |
| **Discovery snapshot** | Archive or delete          | Archive recommended   |
| **Session files**      | Customer-managed           | Delete after archival |

### Installation Data Disposal

| Data              | Disposal Method                                                                                                                          | Notes                                                                                               |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| **CLI**           | `npx --package ./flowguard-core-{version}.tgz flowguard uninstall --host <host> --install-scope repo` (or `global` for a global install) | Removes installed files                                                                             |
| **Configuration** | Delete `flowguard.json`                                                                                                                  | Must be re-created via the FlowGuard installer; doctor reports missing config as an integrity error |
| **Mandates**      | Overwritten on update                                                                                                                    | Content-digested                                                                                    |

### Secure Disposal

**Customer Responsibility:**

- Secure deletion of session directories
- Archive encryption during storage
- Compliance with retention policies
- Audit trail for disposed data

---

## Retention Compliance

### Regulatory Considerations

| Requirement            | FlowGuard Capability | Customer Responsibility   |
| ---------------------- | -------------------- | ------------------------- |
| **Evidence retention** | Archive format       | Storage duration          |
| **Audit trail**        | Hash-chained JSONL   | Archival policy           |
| **Data minimization**  | Manual disposal      | Retention schedule        |
| **Right to erasure**   | Manual deletion      | Compliance implementation |

### Retention Schedule (Customer Responsibility)

| Data Type                  | Recommendation            | Notes                        |
| -------------------------- | ------------------------- | ---------------------------- |
| **Session archives**       | Per organizational policy | Regulatory requirements vary |
| **Audit trails**           | With archive              | Retained as part of archive  |
| **Configuration**          | Per version               | Version control recommended  |
| **Installation artifacts** | 2-3 versions              | For rollback capability      |

---

## Monitoring and Alerts

### Health Indicators

| Indicator                | Normal     | Action                              |
| ------------------------ | ---------- | ----------------------------------- |
| **Archive verification** | Pass       | None                                |
| **Archive verification** | Fail       | Investigate + restore               |
| **Session state**        | Valid      | None                                |
| **Session state**        | Invalid    | Recover from a same-version archive |
| **Disk space**           | > 10% free | Archive old sessions                |

### Audit Trail Health

| Check                | Frequency           | Owner              |
| -------------------- | ------------------- | ------------------ |
| Archive verification | On archive creation | Session owner      |
| Integrity spot-check | Monthly             | Installation owner |
| Full archive audit   | Quarterly           | Compliance team    |

---

FlowGuard Version: 2.0.0-tp.4
_Last Updated: 2026-04-15_
