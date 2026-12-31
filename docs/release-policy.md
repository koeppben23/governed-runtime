# Release Policy

## v11 state-contract freeze

The unreleased v11 contract includes certified claim origins, canonical POSIX
repository paths, frozen repository risk mappings and policy-content hash
verification. After this hardening release v11 is frozen. Further ProofGraph
architecture changes require a concrete, reproducible finding.

A release may contain at most one state-contract hard cut. The preceding released
artifact must already provide
`npx --package ./flowguard-core-{version}.tgz flowguard inspect --upgrade-check`;
the release checklist must record the writing release and recovery path before
publishing a cut. An integrity mismatch is corruption/tampering, not evidence that an older
runtime will make the state compatible. Preserve suspect evidence unchanged.

This document describes how FlowGuard releases are produced, distributed, and supported.

---

## Overview

FlowGuard uses semantic versioning and distributes pre-built proprietary artifacts via GitHub Releases.
Release publication is tag-driven (`v*`): if no release tag has been published yet, the Releases page can be empty for that repository snapshot.

Documentation follows the release boundary: published release artifacts use
their version-bound release guide and release tag, while `develop`
documentation describes the post-release development snapshot. See
[Documentation Channels](./documentation-channels.md) for the selection guide.
The current Technical Preview guide is
[FlowGuard v2.0.0-tp.5](./release-v2.0.0-tp.5.md); the historical
[v2.0.0-tp.3 guide](./release-v2.0.0-tp.3.md) is not recommended for new
installations or rollback.

---

## Delivery Scope

| Category                    | Description                  | Example                               |
| --------------------------- | ---------------------------- | ------------------------------------- |
| **Technically Enforced**    | Guarantees by implementation | SHA-256 checksums, Zod validation     |
| **Currently Delivered**     | Available in current release | Release artifacts, checksums          |
| **Customer Responsibility** | Customer handles             | Monitoring releases, testing upgrades |

---

## Versioning

### Semantic Versioning

FlowGuard uses [Semantic Versioning](https://semver.org/):

| Version   | Example | Meaning                                   |
| --------- | ------- | ----------------------------------------- |
| **Major** | 2.0.0   | Breaking changes — check release notes    |
| **Minor** | 1.1.0   | New features — test before production use |
| **Patch** | 1.0.1   | Bug fixes — typically compatible          |

#### Breaking Governance Changes

The following are considered breaking governance semantics changes (major version bump):

- **Mandatory independent subagent review**: Self-review evidence is no longer accepted for governed plan/implementation loops. FlowGuard requires independent reviewer evidence in every policy mode; removed review-policy fields and old snapshots are rejected.

### Version Lifecycle

Version availability does not imply active maintenance or production support.
The applicable support status and maintenance commitments are defined in
[Support Lifecycle](#support-lifecycle).

---

## Release Process

### Protected Main Release Flow

`main` is the canonical release authority and is protected by repository rules.
Contributor release steps, including the PR-first, tag-after-merge ordering,
are owned by [CONTRIBUTING.md](../CONTRIBUTING.md#release-branches). A `v*` tag
must point at a commit already contained in `origin/main`, and the tag itself
must be annotated and signed; the tag-triggered workflow verifies the
GitHub-verified signature and the exact `main` target before any write-capable
step. That guide also owns the
recovery procedure for a tag published before merge. Do not use `npm version`
for FlowGuard releases, and do not overwrite or force-push a tag.

Release tags are protected by separate creation-authority and immutability
rulesets, and publication runs behind the protected `release` environment with
a 15-minute wait timer. A version with a SemVer prerelease suffix is published
as a GitHub prerelease. The relied-upon live configuration — rulesets, exact
bypass actors, environment policy mode, and the repository Actions policy — is
verified by `scripts/control-plane-drift.js` against the executable contract in
`scripts/control-plane-contract.js`; see
[BRANCH-PROTECTION.md](../.github/BRANCH-PROTECTION.md). The release preflight
runs this verification in strict mode and requires the read-only
`CONTROL_PLANE_READ_TOKEN` secret; without it the release fails closed.

After a release, `main` and `develop` remain genealogically divergent by design;
release metadata is synced back to `develop` through a protected PR instead of
merging the branch histories. Until that sync, `develop` keeps its own snapshot
metadata and must not be presented as the published release; see
[Documentation Channels](./documentation-channels.md).

### Artifact Creation

1. Preflight: the tag-triggered workflow verifies the annotated, GitHub-signed tag and the live release controls before any write-capable job runs.
2. Build once: TypeScript is compiled and `npm pack` creates one `flowguard-core-{version}.tgz` artifact.
3. Bind: the verify job records that artifact's SHA-256 in `checksums.sha256` and uploads both as one workflow artifact.
4. Verify: runtime and cross-platform smoke jobs download that exact artifact and verify its checksum before use.
5. Gate: mutation testing must complete before publication can run.
6. Publish: the protected `release` environment downloads and re-verifies the same artifact before its tarball provenance attestation and GitHub Release.
7. Authority: write, OIDC, and attestation permissions exist only in the final publish job; all preceding jobs have read-only repository access.

### Artifact Contents

| Component       | Description                                                           |
| --------------- | --------------------------------------------------------------------- |
| **CLI**         | `flowguard` command (install, uninstall, doctor, run, serve, inspect) |
| **Core**        | State machine, rails, adapters, audit                                 |
| **Integration** | OpenCode tools, plugin, commands                                      |
| **Templates**   | Package.json, opencode.json templates                                 |

### Integrity Verification

| Check                         | Mechanism                                                                        |
| ----------------------------- | -------------------------------------------------------------------------------- |
| **Artifact integrity**        | SHA-256 checksum in `checksums.sha256`                                           |
| **Supply chain transparency** | CycloneDX 1.6 SBOM (`sbom.cdx.json`) released beside the tarball                 |
| **Build provenance**          | SLSA-style attestation for the tarball (verifiable with `gh attestation verify`) |
| **Tag provenance**            | Annotated, GitHub-verified signature on the exact protected `main` commit        |
| **Content integrity**         | SHA-256 content digest in `flowguard-mandates.md`                                |

---

## Distribution

### GitHub Releases

All FlowGuard releases are distributed via GitHub Releases (or an approved internal mirror):

| Asset                          | Purpose                                                              |
| ------------------------------ | -------------------------------------------------------------------- |
| `flowguard-core-{version}.tgz` | Pre-built npm package                                                |
| `checksums.sha256`             | Checksum file for verification (consumed by the FlowGuard installer) |
| `sbom.cdx.json`                | CycloneDX 1.6 software bill of materials                             |
| Build provenance attestation   | SLSA-style provenance (verifiable with `gh attestation verify`)      |
| `LICENSE`                      | Plain-text copy of the FlowGuard license                             |

### Release Announcements

Release notes are published on the GitHub Releases page, including:

- Changes since previous version
- Known issues
- Upgrade considerations

---

## Support Lifecycle

### Version Support

| Version    | Support level                                                                                 |
| ---------- | --------------------------------------------------------------------------------------------- |
| 2.0.0-tp.x | Active development — Technical Preview, best-effort support; no production support commitment |
| 1.x        | Legacy — no active maintenance or security patch commitment                                   |
| < 1.0      | Unsupported                                                                                   |

FlowGuard's active development is focused exclusively on V2. V1.x releases remain
available as historical artifacts but are not actively maintained.

### Security Updates

Security reports are reviewed on a best-effort basis. Triage and remediation are
prioritized according to severity, impact, exploitability, and maintainer
availability. No guaranteed response, remediation, or patch time applies unless
explicitly agreed under a separate support contract. Organizations should:

- Monitor releases for security updates
- Test security patches before deploying
- Maintain rollback capability

---

## Upgrade Considerations

The following upgrade guidance is historical. It does not imply active
maintenance of V1.x.

### Minor Upgrades (1.x → 1.y)

- Typically backward compatible
- Test in non-production first
- Archive sessions before upgrading

### Major Upgrades (1.x → 2.0)

- May include breaking changes
- Check release notes for migration requirements
- Plan for extended testing period

---

## Artifact Archival

### Customer Responsibility

Organizations should maintain:

- Copies of current and previous release artifacts
- Checksums for verification
- Rollback procedure documentation

### Recommended Archive

Sample layout — replace the placeholder versions with the actual releases
your organization needs to retain:

```
/artifact-store/
├── flowguard-core-<current>.tgz   # current
├── flowguard-core-<previous>.tgz  # previous
├── flowguard-core-<rollback>.tgz  # rollback candidate
├── checksums.sha256                # release-versioned (one per release)
├── sbom.cdx.json                   # release-versioned
└── release-notes/
    └── <created from GitHub Releases as needed>
```

Release-note files (`v1.2.0-rc.3.md`, etc.) are not shipped inside the repo;
download them from the GitHub Releases page or auto-fill from `CHANGELOG.md`.

---

## Contact

For release-related questions:

- Check [GitHub Releases](https://github.com/koeppben23/governed-runtime/releases)
- Open a [GitHub Issue](https://github.com/koeppben23/governed-runtime/issues)

---

FlowGuard Version: 2.0.0-tp.5
_Last Updated: 2026-04-15_
