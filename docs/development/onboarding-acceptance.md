# Onboarding Acceptance

This record measures the documented first local run on a fresh clone. It is
environment-bound evidence, not a guarantee for every machine or network.

## Measured path

The smoke run follows the documented path in the
[Development Guide](./index.md#first-local-run):

1. fresh clone from the public repository,
2. Node exactly `22.22.2` from `.node-version`,
3. empty npm cache,
4. `npm ci`,
5. `npm run check`,
6. `npm test`.

The 10-minute target is accepted only when the measured total is at most
`10:00`. A slower result keeps the guide's neutral target wording; it is never
reported as a pass.

## Reproduce

From this repository, with Node `22.22.2` and npm `>=10.9.2` active (the smoke
script fails closed below that npm minimum):

```bash
npm run onboarding:smoke -- \
  --repo https://github.com/koeppben23/governed-runtime.git \
  --ref <branch-or-tag> \
  --expected-sha <full-40-character-sha>
```

`--expected-sha` fails closed before installation if the branch moved to a
different commit. A run without it is exploratory and cannot be used as an
acceptance record. The script prints a Markdown report with wall-clock timings,
exit codes, and environment data. Pass `--with-build` to measure the separate
debugging build. The script does not modify this repository. CI runs it as the required
`onboarding-smoke` matrix gate on Linux x64 and macOS arm64 through `ci-gate`.

## Acceptance record

### Current record — Wave 1 (`87498aed`)

The required `onboarding-smoke` matrix in CI run
[#4706](https://github.com/koeppben23/governed-runtime/actions/runs/52390356353)
measured both platforms:

- [Linux x64 job](https://github.com/koeppben23/governed-runtime/actions/runs/52390356353/job/162053040712)
- [macOS arm64 job](https://github.com/koeppben23/governed-runtime/actions/runs/52390356353/job/162053040653)

| Date       | Commit     | OS                          | Node / npm       | Clone | npm ci | check | test | Total | Result |
| ---------- | ---------- | --------------------------- | ---------------- | ----- | ------ | ----- | ---- | ----- | ------ |
| 2026-12-28 | `87498aed` | Linux x64 (`ubuntu-latest`) | 22.22.2 / 10.9.7 | 0:00  | 0:09   | 0:05  | 3:32 | 3:46  | PASS   |
| 2026-12-28 | `87498aed` | macOS arm64 (`macos-15`)    | 22.22.2 / 10.9.7 | 0:01  | 0:19   | 0:07  | 8:05 | 8:32  | PASS   |

Both onboarding runs measured the synthetic PR merge commit
`87498aed116f63d38b0d635c5eabdef59538f65d`, which was also supplied as
`--expected-sha`. The SHA check passed on both platforms. The measured merge
commit, the accepted PR head
`7c69b1935ec3e28a1d88330db57ba6c861efb451`, and the final squash commit
`e3f8834fd1be2a30f9dee90d5889cf058d39bba8` have the identical Git tree
`2f3c6f5ac9b771da467466c8d92e3befd976551e`.

Both runs used Node `22.22.2` from `.node-version`, npm `10.9.7`, and an empty
temporary npm cache. Each platform reported 9,306 unit tests passed (57 skipped)
and 4,731 integration tests passed (14 skipped). Both totals are within the
10-minute target.

The CI fresh clone was served from a local bare origin, so the clone timings do
not include a full network download from GitHub. These measurements are
environment-bound CI evidence, not a guarantee for every machine or network.

### Historical record — 2026-11-17 (`3767310`)

> **Historical record only.** This measurement is bound to commit `3767310` and
> predates the current `develop` head.

| Date       | Commit    | OS                          | Node / npm       | Clone | npm ci | check | test | Total | Result |
| ---------- | --------- | --------------------------- | ---------------- | ----- | ------ | ----- | ---- | ----- | ------ |
| 2026-11-17 | `3767310` | macOS 27.0.1 / darwin arm64 | 22.22.2 / 10.9.7 | 0:09  | 0:47   | 0:03  | 2:11 | 3:10  | PASS   |

Measured commit (full):
`3767310a984cdc2f0bda908f9e9d9edbb2d481a8`. The run used
`--expected-sha` with that exact value; the SHA check passed before installation.
Earlier onboarding measurements were 3:09 at `5ddf0dc6` and 3:02 at `2538a130`.

The historical measured target path completed in 3:10 on an Apple Silicon Mac with an
empty npm cache and a full clone. The separate `npm run build` took 0:02 and is
not included in the target total. The historical 3:10 measurement was within the current 10-minute target in that
environment, but this record is not current-head evidence for every machine or network.

This measured head includes the time-boxed audit-exception control. The
subsequent commits add only this evidence record and the owner risk-acceptance
documentation.

#### Observed flake (historical)

The first fresh-clone attempt failed in
`src/integration/plugin-native-review-capture.test.ts` at
`serializes concurrent capture completions exactly once` with zero recorded
invocations. The same test file passed when the complete file was run, and the
second fresh-clone attempt passed. The filtered single test fails in isolation,
which indicates test-order or concurrency sensitivity rather than a change in
this PR. The historical PASS above is therefore not a claim that the full suite
is order-independent, and this record claims one successful first run rather
than a guaranteed success rate. A separate follow-up is required to stabilize
that test.
