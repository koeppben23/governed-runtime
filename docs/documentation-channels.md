# Documentation Channels: Release vs Develop

FlowGuard publishes pre-built artifacts from annotated `v*` tags, while active
development happens on `develop`. The two documentation channels describe
different surfaces and must not be mixed.

## Published Release Documentation

Use the documentation at the matching release tag (for example
`v2.0.0-tp.3`) or the GitHub Releases page when operating, evaluating, or
auditing a published artifact:

- The tag documentation is bound to the tagged source and the published
  `flowguard-core-{version}.tgz`, `checksums.sha256`, SBOM, and provenance
  attestation.
- Installation, upgrade, rollback, and compatibility instructions at that tag
  describe the published artifact. Later `develop` documentation does not.
- The current published Technical Preview is recorded in the
  [README Current Release Status](../README.md#current-release-status) table and
  linked directly to its GitHub Release. Technical previews are published as
  prereleases; the GitHub `/releases/latest` link can therefore point to the
  last non-prerelease release instead.

## Develop Snapshot Documentation

The documentation on `develop` describes post-release source, unreleased
changes, and contribution workflows. It is not the contract for any published
artifact.

- `VERSION` and `package.json` on `develop` are current snapshot metadata used by
  documentation generation and the next release cut. They are not the latest
  published release version.
- For a local or evaluator build from `develop`, use the documentation from the
  matching commit and follow the matching build instructions in the
  [Quick Start](./quick-start.md).
- Contributors use the [Development Guide](./development/index.md) and the
  [Release Policy](./release-policy.md).

## Which Documentation Should I Use?

| Situation                                               | Use                                                                                |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Operating a published release artifact                  | Documentation at that release tag and GitHub Releases                              |
| Checking which Technical Preview is currently published | [README Current Release Status](../README.md#current-release-status)               |
| Evaluating a build from a specific `develop` commit     | Documentation at that commit and the matching build identifier                     |
| Contributing or preparing a release                     | [Development Guide](./development/index.md), [Release Policy](./release-policy.md) |

The release publication process and tag authority are defined in the
[Release Policy](./release-policy.md#protected-main-release-flow). Runtime
contracts and versioned schema values remain owned by their source authorities
linked throughout the documentation.
