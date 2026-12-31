# Native OpenCode Host Baseline

This page consolidates the native OpenCode host version references used across
the product and developer documentation. The JSON files under
`.sdk-baselines/opencode/` are the executable authorities; the table below is a
human-readable projection that must be updated with them in the same change.

| Role                                      | Authority                                    | Current value                                          | Meaning                                                                                                                                    |
| ----------------------------------------- | -------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Native API packages                       | `.sdk-baselines/opencode/version.json`       | `@opencode/plugin` `2.6.7`, `@opencode/client` `2.6.7` | Native declarations and generated contracts FlowGuard is compiled and tested against. This is not installed-host or Desktop certification. |
| Native CLI smoke candidate                | `.sdk-baselines/opencode/cli-candidate.json` | `@opencode/cli` `2.2.5`                                | Exact CLI/server smoke-test target only; not ACTIVE product or Desktop certification.                                                      |
| Retained historical V1 host/docs baseline | `.sdk-baselines/opencode/host-version.json`  | `opencode-ai` `1.19.5`                                 | Historical docs-drift integrity baseline only; **not V2 certification**.                                                                   |

## Baseline Rules

- The API package baseline and the native CLI candidate are separate contracts.
  Updating the API baseline does not adopt a host or extend installed-host
  evidence.
- The native CLI smoke candidate is exact: the candidate smoke path expects
  `opencode v2.2.5`. A different version is `compatible-unverified` unless the
  repository records an explicit classification for it. The V2 API baseline is
  not a claim that every 2.2.x binary is accepted.
- Installed-host acceptance remains version- and host-bound. See
  [Host Support Scope](./support-model.md),
  [Platform Limitations](./platform-limitations.md) and the host-probe records
  for the scope of any accepted evidence. The pinned CLI candidate value does
  not by itself extend the official OpenCode support scope.
- `.sdk-baselines/opencode/README.md` documents the guard and update workflow for
  these files. Do not duplicate or override their values in another document.
