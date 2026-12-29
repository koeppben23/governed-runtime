# Your First Change

A guided, additive change through the whole loop: owning file, test, placement
rule, and the checks that must pass. The example extends the `flowguard_run_check`
response with one derived field. Nothing here is applied in this repository yet —
follow the steps locally to make it real.

## 1. Goal

Add `remainingCheckCount` to the `flowguard_run_check` response so callers can
read how many active checks still need to pass without inspecting the
`remainingChecks` array length themselves.

## 2. Make the change in the owning file

The response is assembled in
[`src/integration/tools/validation/run-check-presentation.ts`](../../src/integration/tools/validation/run-check-presentation.ts)
by `formatRunCheckResponse`. The data already exists there as `remainingChecks`:

```ts flowguard-illustrative
const remainingChecks = input.finalState.activeChecks.filter(
  (checkId) =>
    !finalValidation.some(
      (result) => result.checkId === checkId && result.passed,
    ),
);
```

Extend the response literal next to `remainingChecks` (the added line is the
last one):

```ts flowguard-illustrative
        derivedRepairGuidance: input.derivedRepairGuidance,
        remainingChecks,
        remainingCheckCount: remainingChecks.length,
```

The tool entry (`run-check-tool.ts`) calls `formatRunCheckResponse` and returns
its value; the function serializes the response itself, so no adapter change is
required.

## 3. Know what you are and are not changing

- **Changed:** the public, host-visible tool response — an additive field. Agents
  that ignore it keep working; agents that read it get the derived count.
- **Not changed:** the persisted `ValidationResult` schema in
  `src/state/evidence-validation.ts`, the session state shape, and the
  `state digest` mirrored in the response (`committedStateDigest` hashes
  `finalState`, not the response object).
- **Why this matters:** response evolution is cheap; authority evolution is not.
  If a field ever needs to outlive the response or bind decisions, it belongs in
  `src/state/` and needs the schema/replay treatment instead.

## 4. Prove it with a deterministic test

The existing case in
[`src/integration/tools/run-check-tool.test.ts`](../../src/integration/tools/run-check-tool.test.ts)
only asserts when exactly one active check exists, so its central assertion can
be skipped. Use an explicit fixture instead (the parallel-checks test in the same
file shows the state-write pattern):

```ts flowguard-illustrative
it('returns the remaining checks and their count', async () => {
  await driveToValidation();
  const sd = await getSessDir();
  const state = await readState(sd);
  await writeState(sd, {
    ...state!,
    activeChecks: ['typecheck', 'lint'],
    verificationCandidates: [
      ...(state!.verificationCandidates ?? []),
      {
        assertionCapability: 'unsupported' as const,
        candidateId: 'vc_lint_first_change',
        kind: 'lint',
        command: 'npm run lint',
        source: 'discovery' as const,
        confidence: 'high' as const,
        reason: 'first-change tutorial fixture',
      },
    ],
    executionSubjectInputsByCandidateId: {
      ...(state!.executionSubjectInputsByCandidateId ?? {}),
      vc_lint_first_change: [{ kind: 'implementation' as const }],
    },
  });

  const result = parseToolResult<RunCheckResult>(
    await run_check.execute({ kind: 'typecheck' }, ctx),
  );

  expect(result.remainingChecks).toEqual(['lint']);
  expect(result.remainingCheckCount).toBe(1);
  expect(result.remainingCheckCount).toBe(result.remainingChecks!.length);
});
```

Also add `remainingCheckCount?: number;` to the test-local `RunCheckResult` type
in the same file (and replace the conditional `remainingChecks` case with this
deterministic one).

## 5. Placement and architecture rules

- No new file is added, so **no placement entry** is required. The file is owned
  by `tools-validation` in
  [`src/architecture/support/integration-placement-manifest.ts`](../../src/architecture/support/integration-placement-manifest.ts).
- The change stays in `src/integration/`, so
  [`src/integration/AGENTS.md`](../../src/integration/AGENTS.md) requires
  `npm run test:architecture` for the subtree regardless of whether an import
  crosses a module boundary. Run it in addition to the checks below.
- The tool name and registration surface (`src/integration/tool-names.ts`,
  `src/integration/tools/index.ts`) stay untouched.
- If you do add, move, or delete a production file, follow the
  [file-change checklist](./architecture-map.md#add-move-or-delete-a-production-file)
  instead of this section.

## 6. Run the checks

```sh
npx vitest run --project integration src/integration/tools/run-check-tool.test.ts
npm run check:format
npm run check
npm run lint:strict
npm run test:architecture
```

## 7. Open the pull request

The short path is complete when the change is reviewable:

1. Create the topic branch from `develop` with the canonical prefix for the
   change type (`docs/`, `fix/`, `feat/`, `test/`, `refactor/`, `chore/`).
2. Add a completed-change entry under `[Unreleased]` in `CHANGELOG.md` — this
   is mandatory for every PR.
3. Commit with a Conventional Commit subject, for example
   `test(run-check): pin the remaining-check count`.
4. Open the PR against `develop`, fill out the template (Touched Surface, Risk
   Class, verification commands), and link the issue.
5. Wait for CI. Branch naming, commit types, the merge strategy, and the
   required checks are owned by [CONTRIBUTING.md](../../CONTRIBUTING.md); this
   walkthrough does not replace that contract.

## 8. What a reviewer looks for

- The field is genuinely additive and derived — no schema, state, audit, or
  digest authority changed.
- The test asserts an exact expected value, not a conditional one.
- The response change is described in the PR summary (or as a free-text note
  under Touched Surface) without claiming a state-model change. The template has
  no dedicated tool-output checkbox — do not check `CLI or installer` for a
  response-field-only change.

See the [Developer Architecture Map](./architecture-map.md) for where larger
changes belong, [Contributor Extension Points](./extension-points.md) when the
change reaches a tool, provider, host adapter, reason code, or template, and
[CONTRIBUTING.md](../../CONTRIBUTING.md) for the PR contract.
