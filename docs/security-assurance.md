# Security Assurance

This document records what the repository's security gates actually verify and
where their limits are. A green check is evidence that the configured check ran;
it is not a proof that the Work contains no vulnerabilities. Findings remain
subject to triage under [SECURITY.md](../SECURITY.md).

## Executable gates

| Gate              | Workflow / job                                               | What it proves                                                                                       | What it does not prove                                                                                                        |
| ----------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Dependency audit  | `.github/workflows/security.yml` / `audit`                   | High/critical audit with the documented time-boxed exception; any other high/critical advisory fails | It does not cover source-level vulnerabilities, runtime configuration, or advisories that npm does not report                 |
| CodeQL            | `.github/workflows/security.yml` / `codeql-sast`             | CodeQL `security-extended` runs against the TypeScript build with SARIF upload enabled               | It does not prove an absence of findings; open alerts must be triaged                                                         |
| Secret scan       | `.github/workflows/ci.yml` / `secrets-scan`                  | Gitleaks scanned the checkout and PR history available to the action                                 | It does not prove that no secret exists outside the scanned history or in external systems                                    |
| PVR intent        | `.github/workflows/ci.yml` / `security-policy`               | The repository contains the declarative `.github/security-advisories.yml` intent file                | It does **not** verify the live GitHub private vulnerability reporting setting                                                |
| Dependency review | `.github/workflows/ci.yml` / `dependency-review`             | The PR dependency diff is reviewed for high-severity advisories                                      | This job is advisory: it is PR-only and currently uses `continue-on-error: true`, so it is not a merge-blocking security gate |
| Workflow hygiene  | `.github/workflows/ci.yml` / `actionlint`, `actions-pinning` | Workflow syntax is valid and action references follow the pinning policy                             | It does not prove that pinned actions are free of vulnerabilities                                                             |

## Time-boxed dependency-audit exceptions

The `audit` job runs `scripts/security-audit.mjs`, not a blanket ignore. The
script fails on every high or critical advisory except the active, expiring
exceptions below. A critical advisory is never covered. A green audit gate with
an active exception is **not** a statement that the dependency tree is
vulnerability-free; the exception is time-boxed to the named advisory set and
recorded expiry, does not auto-renew, and must be explicitly reassessed when
the expiry is reached.

### picomatch exception

| Field    | Value                                                                                                         |
| -------- | ------------------------------------------------------------------------------------------------------------- |
| Advisory | `GHSA-fc5q-39xc-vjpf` / `CVE-2026-112366`                                                                     |
| Package  | `picomatch <= 4.0.7`                                                                                          |
| Severity | High (ReDoS)                                                                                                  |
| Expires  | **2026-12-17**                                                                                                |
| Reason   | No patched `picomatch` release exists; npm audit suggests a breaking `vitest` downgrade                       |
| Removal  | Update `picomatch` to a patched release, regenerate the lockfile, remove this exception, and re-run the audit |

### node-tar package exception

| Field    | Value                                                                                                                                                                                    |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Advisory | `tar-node20-advisories` (all high advisories for `tar <= 8.0.1`; complete URL list in `scripts/security-audit.mjs`)                                                                      |
| Package  | `tar <= 8.0.1`                                                                                                                                                                           |
| Severity | High                                                                                                                                                                                     |
| Expires  | **2027-01-15**                                                                                                                                                                           |
| Reason   | node-tar 8 is the first patched release; FlowGuard now requires Node >=22.19, but the vulnerable tar remains a transitive OpenCode SDK dependency with no direct FlowGuard source import |
| Removal  | Update the SDK transitive `tar` dependency to a patched release, regenerate the lockfile, remove this exception, and re-run the audit                                                    |

The exceptions are intentionally narrow:

- Any unrelated high advisory fails the job.
- Any critical vulnerability entry fails, including one whose `via` is only a
  dependency string rather than an advisory object.
- Every high vulnerability entry must be traceable through its `via` graph to
  the listed advisory URLs; an unattributable high entry fails.
- A package-scoped exception applies only to the named package and only when
  every reachable high advisory URL is listed, including newly published ones.
- An expired exception fails before the audit result is accepted.

FlowGuard source does not import `picomatch` or `tar` directly; both are pulled
in transitively through tooling or the host SDK. CodeQL, Gitleaks, and
dependency review remain active while these exceptions are in place. Each
exception must be removed when a patched release is available or on its expiry
date, whichever comes first.

### Risk acceptance

These exceptions are time-boxed security-policy risk acceptances, not fixes for
the advisories. Repository owner: Benjamin Fuchs. The `picomatch` exception was
approved on 2026-11-17 for the period ending 2026-12-17, explicitly confirmed
in PR #1254. The `tar-node20-advisories` exception was approved on 2026-12-07
for the period ending 2027-01-15 in PR #1291; its advisory URL set was refreshed
on 2026-12-15 for newly published node-tar advisories without changing the
package, expiry or critical-advisory prohibition. Both
approvals are recorded here for audit traceability.

## CodeQL

The `codeql-sast` job keeps `security-events: write` and is configured to upload
the SARIF result with `upload: always`. A successful run must produce a new
analysis with a new identifier; a green job alone is not enough.

Verify the uploaded analysis after a PR run:

```bash
gh api 'repos/koeppben23/governed-runtime/code-scanning/analyses?per_page=5'
```

Record the new analysis `id`, `created_at`, `commit_sha`, `results_count`,
`rules_count`, and `url` in the PR evidence. If `results_count` is nonzero,
triage the findings before claiming the security work is complete.

## Private vulnerability reporting

`.github/security-advisories.yml` is a repository-local declaration of intent,
not a GitHub setting and not an activation mechanism. The `security-policy` CI
job checks only that declaration. It must not be described as proof that GitHub
private vulnerability reporting is enabled.

The live setting is verified manually with a repository-admin-capable token:

```bash
gh api repos/koeppben23/governed-runtime/private-vulnerability-reporting
```

Last verified: **2026-11-17**. Result: `{"enabled":true}`.

Re-run the command after repository settings changes and update this record. Do
not add a long-lived admin token to CI merely to automate this check; the
declarative file plus a recorded live verification is the accepted boundary.

## Reporting and triage

Report vulnerabilities through GitHub private vulnerability reporting as
described in [SECURITY.md](../SECURITY.md). Do not open a public issue for a
security vulnerability.
