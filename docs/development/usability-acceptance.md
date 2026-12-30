# PR 2 Usability Acceptance Matrix

This matrix binds the 21 mandatory counterprobes for the usability,
diagnostics, and contributor-experience change to executable evidence. It does
not replace the detailed test suites or the final independent acceptance.

## Automated counterprobes

| ID   | Counterprobe                                                                 | Executable evidence                                                                                                                                                                                      |
| ---- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G-01 | Dry-run on an empty repository makes no mutation                             | `src/cli/install-preview.test.ts` — fresh repo preview and tree fingerprint equality                                                                                                                     |
| G-02 | Dry-run with existing configuration previews correctly without changing it   | `src/cli/install-preview.test.ts` — existing and merge preview snapshots                                                                                                                                 |
| G-03 | Dry-run with an unauthorized policy downgrade fails closed                   | `src/cli/install-preview.test.ts` — rejected downgrade leaves config byte-identical                                                                                                                      |
| G-04 | Doctor rejects empty configuration on every host and scope                   | `src/cli/doctor-cli.smoke.test.ts` — real doctor CLI error matrix (default and strict)                                                                                                                   |
| G-05 | Doctor reports the effective centrally uplifted policy                       | `src/cli/doctor-policy.test.ts` — implicit default central uplift, explanation, and reasons                                                                                                              |
| G-06 | Doctor never claims native host load or operational readiness from files     | `src/cli/doctor-command.test.ts` — four readiness levels remain `NOT_VERIFIED` without probes                                                                                                            |
| G-07 | Upgrade check without an installed workspace gives recovery, not activation  | `src/cli/inspect-upgrade-check-identity.test.ts` — fresh uninstalled worktree recovery text                                                                                                              |
| G-08 | Workspace identity change remains blocked                                    | `src/cli/inspect-upgrade-check-identity.test.ts` — remote-change identity blockers                                                                                                                       |
| G-09 | Invalid bootstrap manifest is rejected before the first `npx` call           | `scripts/__tests__/install-doc-fail-closed.test.ts` — strict manifest defects with empty `npx` marker and pre-`npx` trust-boundary separation                                                            |
| G-10 | Recovery preserves global scope                                              | `src/cli/usability-recovery.test.ts` — global recovery command parsed and executed end-to-end; `src/cli/install-cli.test.ts` context-preserving recovery commands                                        |
| G-11 | JSON diagnostics remain parseable and structured                             | `src/cli/inspect-upgrade-check.test.ts` and `src/cli/inspect-upgrade-check-identity.test.ts` — JSON findings, recovery, and exit codes                                                                   |
| G-12 | Rollback with an omitted policy section fails before mutation                | `src/cli/rollback-preflight.test.ts`, `scripts/__tests__/cross-version-rollback-smoke.test.ts`                                                                                                           |
| G-13 | Documented commands match the executable CLI contract                        | `src/documentation/__tests__/contributor-experience.test.ts`, `src/documentation/__tests__/cli-examples.test.ts`, `scripts/__tests__/install-doc-fail-closed.test.ts`                                    |
| G-14 | Developer examples reference current symbols and include a complete exemplar | `src/documentation/__tests__/contributor-experience.test.ts` — first-change symbols and complete reference diff                                                                                          |
| G-15 | Successful installation does not claim native host integration               | `src/cli/usability-recovery.test.ts` — installed/configured success while native and operational remain `NOT_VERIFIED`                                                                                   |
| G-16 | Recovery completes end-to-end and re-verifies readiness                      | `src/cli/usability-recovery.test.ts` — doctor failure → emitted command → parsed execution → doctor success                                                                                              |
| G-17 | Tampered bootstrap artifact prevents first package execution                 | `scripts/__tests__/install-doc-fail-closed.test.ts` — real Bash/macOS `sha256sum`/`shasum` cases and isolated manifest defects                                                                           |
| G-18 | Independent installer integrity check rejects tampered artifacts             | `src/cli/install-helpers-integrity.test.ts` — checksum mismatch, missing, duplicate, and malformed manifest failures before writes                                                                       |
| G-19 | Time-to-first-test is reproducible with the pinned toolchain                 | `scripts/onboarding-smoke.mjs`, `scripts/__tests__/onboarding-smoke.test.ts`, and CI `onboarding-smoke` matrix; target `≤ 10:00` with fresh clone and empty npm cache                                    |
| G-20 | Fresh installed repository without a session is valid                        | `src/cli/inspect-upgrade-check-identity.test.ts` — repo config without sessions is upgrade-ready; no governance activation requested                                                                     |
| G-21 | Damaged or inconsistent workspace remains an error                           | `src/cli/inspect-upgrade-check-identity.test.ts` and `src/cli/inspect-upgrade-check.test.ts` — active, incompatible, unreadable, and identity-changed states remain blockers while evidence is preserved |

## Verification boundaries

- G-09 and G-17 prove that the documented manual verification rejects the
  artifact before the first `npx` call. The FlowGuard installer independently
  re-verifies before writes (G-18), but no installer can retroactively prevent
  the first execution of its own unverified package code.
- G-19 is environment-bound. The CI `onboarding-smoke` matrix records the
  measured Linux and macOS timings for the exact pull-request commit; local
  measurements are not claimed as universal guarantees.
- Native host load and live host operational readiness remain `NOT_VERIFIED`
  without an actual host/runtime probe, including live Codex Cloud execution.
