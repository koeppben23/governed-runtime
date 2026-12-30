# Your First Change

A guided, additive change through the whole loop: owning file, test, placement
rule, and the checks that must pass. The example extends the `flowguard_run_check`
response with one derived field. Nothing here is applied in this repository yet —
follow the steps locally to make it real.

## 1. Goal

Add `remainingCheckCount` to the `flowguard_run_check` response so callers can
read how many active checks still need to pass without inspecting the
`remainingChecks` array length themselves.

## 2. Create the topic branch

Before making any edit, branch from current `develop` with the canonical prefix
for this change type (`docs/`, `fix/`, `feat/`, `test/`, `refactor/`,
`chore/`). For this additive feature:

```sh
git switch develop
git pull --ff-only origin develop
git switch -c feat/run-check-remaining-count
```

The rest of this walkthrough runs on that topic branch.

## 3. Make the change in the owning file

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

## 4. Know what you are and are not changing

- **Changed:** the public, host-visible tool response — an additive field. Agents
  that ignore it keep working; agents that read it get the derived count.
- **Not changed:** the persisted `ValidationResult` schema in
  `src/state/evidence-validation.ts`, the session state shape, and the
  `state digest` mirrored in the response (`committedStateDigest` hashes
  `finalState`, not the response object).
- **Why this matters:** response evolution is cheap; authority evolution is not.
  If a field ever needs to outlive the response or bind decisions, it belongs in
  `src/state/` and needs the schema/replay treatment instead.

## 5. Prove it with a deterministic test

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

## 6. Placement and architecture rules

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

## 7. Run the checks

```sh
# Targeted regression test
npx vitest run --project integration src/integration/tools/run-check-tool.test.ts
# Full integration suite required by src/integration/AGENTS.md
npx vitest run --project integration
npm run check:format
npm run check
npm run lint:strict
npm run test:architecture
# Required when documentation or generated docs change; this walkthrough edits CHANGELOG.md
npm run check:doc-drift
```

## 8. Open the pull request

Synchronize any affected documentation in the same change, then complete the
reviewable short path:

1. Add a completed-change entry under `[Unreleased]` in `CHANGELOG.md` — this
   is mandatory for every PR.
2. Commit with a Conventional Commit subject, for example
   `feat(run-check): expose remaining-check count`.
3. After the commit and before opening the PR, verify the PR documentation
   contract:

   ```sh
   npm run check:pr-documentation -- origin/develop HEAD
   ```

4. Open the PR against `develop`, fill out the template (Touched Surface, Risk
   Class, verification commands), and link the issue.
5. Wait for CI. Branch naming, commit types, the merge strategy, and the
   required checks are owned by [CONTRIBUTING.md](../../CONTRIBUTING.md); this
   walkthrough does not replace that contract.

## 9. Complete reference diff

The complete production and test change for this example is below. It is an
illustrative patch, not applied to this repository; apply it only as an
exercise in your own topic branch, together with the `CHANGELOG.md` entry from
step 8.

```text
--- a/src/integration/tools/validation/run-check-presentation.ts
+++ b/src/integration/tools/validation/run-check-presentation.ts
@@ -131,7 +131,8 @@
           input.executionObservation.executionObservedStateDigest !==
           input.executionObservation.preCommitStateDigest,
         derivedRepairGuidance: input.derivedRepairGuidance,
         remainingChecks,
+        remainingCheckCount: remainingChecks.length,
         ...(input.ceremony
           ? {
               ceremonyEligibility: input.ceremony.profile === 'reduced' ? 'applied' : 'ineligible',
--- a/src/integration/tools/run-check-tool.test.ts
+++ b/src/integration/tools/run-check-tool.test.ts
@@ -68,6 +68,7 @@
     timedOut: boolean;
   };
   derivedRepairGuidance?: unknown;
   remainingChecks?: unknown[];
+  remainingCheckCount?: number;
   status?: string;
 };
@@ -1317,11 +1318,32 @@
-  it('returns remainingChecks showing which checks still need to pass', async () => {
+  it('returns the remaining checks and their count', async () => {
     await driveToValidation();
     const sd = await getSessDir();
     const state = await readState(sd);
-
-    // If only one active check (typecheck), after passing it remainingChecks should be empty
-    if (state!.activeChecks.length === 1) {
-      const result = parseToolResult(await run_check.execute({ kind: 'typecheck' }, ctx));
-      expect(result.remainingChecks).toEqual([]);
-    }
+    await writeState(sd, {
+      ...state!,
+      activeChecks: ['typecheck', 'lint'],
+      verificationCandidates: [
+        ...(state!.verificationCandidates ?? []),
+        {
+          assertionCapability: 'unsupported' as const,
+          candidateId: 'vc_lint_first_change',
+          kind: 'lint',
+          command: 'npm run lint',
+          source: 'discovery' as const,
+          confidence: 'high' as const,
+          reason: 'first-change tutorial fixture',
+        },
+      ],
+      executionSubjectInputsByCandidateId: {
+        ...(state!.executionSubjectInputsByCandidateId ?? {}),
+        vc_lint_first_change: [{ kind: 'implementation' as const }],
+      },
+    });
+
+    const result = parseToolResult<RunCheckResult>(
+      await run_check.execute({ kind: 'typecheck' }, ctx),
+    );
+    expect(result.remainingChecks).toEqual(['lint']);
+    expect(result.remainingCheckCount).toBe(1);
+    expect(result.remainingCheckCount).toBe(result.remainingChecks!.length);
   });
 });
```

## 10. What a reviewer looks for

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
