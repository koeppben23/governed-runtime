# Independent Review Architecture

FlowGuard's independent review system enables structured, policy-governed review of plans, architecture decisions (ADRs), and implementations by a separate agent. On OpenCode V2, the parent invokes the native `subagent` tool and FlowGuard authorizes its exact pending operation before release, then captures one terminal same-child JSON window as evidence generation 6. Unknown-outcome recovery is not yet accepted. On Claude Code and Codex, native reviewer agents/subagents are transport and isolation artifacts only. Review completion requires validated, obligation-bound `ReviewFindings` through FlowGuard's existing `ReviewObligation` and `ReviewInvocationEvidence` pipeline; missing or mismatched evidence fails closed.

**V2 parity requirement:** preserve V1's independent AI review and its identity,
evidence, full-completion and deterministic-release guarantees. It can run fully
automatically without a human reviewer. Existing policy exceptions remain, but
no new exception, optional-review mode or human substitution may bypass Finding 6. Human approval is a separate policy-dependent gate. The current native V2
capture/evidence generation 6 implementation is connected. Unknown-outcome
recovery is implemented (see Terminal reviewer capacity failures) but not yet
accepted on an installed host; Finding 6 retains the R2 and installed-acceptance
gates. R4 is the accepted documented limitation under the trusted-plugin model.
The [dispatch-only port](./host-probes/opencode-v2/reviewer-dispatch-authority.md)
connects durable authorization and actual Child binding, not completed review.
See [ADR-010's parity amendment](./decisions/010-host-neutral-opt-in-governance.md#explicit-parity-and-autonomous-activation-amendment-2026-11-02).

---

## Architecture

```text
Primary Agent (OpenCode V2)
  1. Draft plan / ADR / implementation
  2. Call flowguard_plan / flowguard_architecture / flowguard_implement
  3. Follow the returned reviewInvocation:
       action: call_subagent, transport: native_subagent
     and invoke the visible flowguard-reviewer child with the native
     `subagent` tool (no caller model override).
  4. Submit only the verdict through the review tool after the host reports
     completed evidence.

FlowGuard Plugin before-hook
  • validate the exact pending obligation/attempt
  • persist the authorized native dispatch before host release
  • bind the actual child session and inject the frozen canonical prompt
  • reject caller prompt bytes, foreign children and duplicate releases

FlowGuard Plugin after-hook
  • verify the live same-child prompt/context/model/tool boundary
  • open one exclusive tool-free JSON serialization window
  • capture the terminal assistant/model step and validate strict findings
  • bind invocation + obligation + dispatch + audit atomically (generation 6)

Separation of concerns:
  Author artifacts:   plan.history, architecture.adrText, implementation
  Reviewer artifacts: plan.reviewFindings,
                      architecture.reviewFindings,
                      implReviewFindings
```

The parent never creates or prompts a hidden SDK child directly. Native
`subagent` release is authorized by the plugin before the host executes it;
the parent's model arguments are replaced with the canonical frozen prompt at
the before-hook. This diagram describes the current V2 path; the previous
`session.create()`/`session.prompt()` sequence is historical V1 behavior and is
not a supported runtime path.

Native completion does not assume the host's `subagent` tool returns only after
the child's first model request. If the exact bound child has no terminal
outcome yet, capture waits for that child (bounded by the reviewer execution
timeout) before attempting serialization. An early tool return therefore cannot
invalidate the authorized attempt or deny the child's model request; a timeout,
a genuine child failure or a missing terminal boundary still fails closed as
`REVIEWER_EXECUTION_OUTCOME_UNKNOWN`.

**Key invariant:** ReviewObligation, ReviewInvocationEvidence, and ReviewFindings are the only review-governance authority. On OpenCode, the reviewer runs in a host-created child session that the plugin prompts with the canonical review prompt and, after normal completion, a same-child JSON serialization prompt. Model and variant are preserved, no `format` or forced tool is requested, and only the request-correlated, FlowGuard-validated JSON result can bind to a review obligation. Claude Code and Codex may transport reviewer instructions through native agents/subagents. None of those transport mechanisms completes review by itself. Only structured, parseable, obligation-bound ReviewFindings can satisfy review. In strict mode, unparseable responses and orchestration failures are BLOCKED. `flowguard_decision` is a human gate decision only and never replaces independent review evidence.

### Review Coverage Profile (`core`)

Every review — plan, implementation, architecture, and standalone `/review` — runs under the mandatory **core** coverage baseline:

- **`core`** is the non-optional baseline. It is not operator-selectable and has no `off` mode. It reuses the canonical reviewer criteria in `src/templates/mandates-reviewer-criteria.ts`; it does **not** define a second set of criteria or a second review authority. The reviewer prompt renders `CORE_REVIEW_PROFILE_MARKER` in the trusted runtime context, immediately before the frozen untrusted subject boundary; it never displaces the enforcement-bound `iteration`/`planVersion` context tokens.

The baseline is prompt-local context only. It does not freeze into the obligation, transition state, satisfy an obligation, or replace ReviewFindings — the canonical reviewer remains the sole producer of binding, obligation-bound findings.

### Controlled Challenge Fixture Evaluation (#747)

`src/integration/review/validation/challenge-policy-evaluation.test.ts` runs controlled,
deterministic implementation-review fixtures twice: once with a legacy-shaped
obligation that has no frozen challenge requirements, and once with requirements
frozen from `challenge-policy.v1`. It resolves host-task-captured reviewer
findings through the production host-task validation path rather than calling the
challenge validator directly. Fixture ground truth is independently assigned and
is intentionally allowed to disagree with structural validation.

| Metric                      |       Without frozen requirements |          With frozen requirements |
| --------------------------- | --------------------------------: | --------------------------------: |
| Recall                      |                                0% |                               50% |
| Precision                   |         N/A (no fixtures blocked) |                               50% |
| Blocking rate               |                                0% |                         40% (2/5) |
| Re-review rate              |                         20% (1/5) |                         20% (1/5) |
| Fixture reviewer latency    | measured with `performance.now()` | measured with `performance.now()` |
| Pipeline validation latency | measured with `performance.now()` | measured with `performance.now()` |

The fixture set contains a missing-challenge case, a structurally valid but
independently labeled semantic gap (an intentional false negative), a contested
no-challenge control (an intentional false positive), and a valid control. It
also executes `changes_requested`, records advisory challenge-resolution evidence
through `resolve_implementation_challenge`, and accepts a distinct second
host-captured reviewer finding only after that reviewer independently marks the
resolution `resolved`. Re-review rate is therefore the observed second-review
occurrence, not a count of blocks.

These are deterministic fixture results only. `fixture reviewer latency` measures
the deterministic fixture-reviewer artifact parsing and findings production; it is
not reviewer-model or production latency. `pipeline validation latency` is the
separate wall-clock execution time for host capture, validation, persistence, and
re-review handling, measured with `performance.now()`.
The labels and results do not establish reviewer/model quality or real-world
false-positive and false-negative rates.

### Risk-Adaptive Implementation Review (#1081)

The canonical implementation criteria
(`src/templates/mandates-reviewer-criteria.ts`) carry a bounded five-point
quality checklist — acceptance/correctness with edge cases, architecture fit,
safety/error boundaries, behavior-specific verification, and minimal complexity —
scaled to the frozen risk class and recorded risk triggers. The reviewer prompt
also carries a persisted, digest-bound implementation risk focus (effective
class, triggers, touched surfaces) as advisory prioritization context; it never
reclassifies risk and never gates approval. Every blocking finding must name the
violated approved obligation or observable defect, the exact changed code, the
evidence or reproduction, and a feasible minimal repair; optional style
suggestions stay non-blocking (`majorRisks`/`unknowns`), and a correct minimal
implementation is accepted without invented findings or extra review rounds.
Any semantic criteria change advances `REVIEW_CRITERIA_VERSION`
(`src/integration/review/obligations/assurance.ts`); obligations minted under a
stale generation fail closed as `REVIEW_GENERATION_MISMATCH` and are recovered
through the documented fresh-review-cycle route.
Generation `p42-v7` compacts the reviewer output contract without changing
criteria, evidence requirements, or validators:

- The prompt numbers the offered challenge evidence refs `Ref 1` to `Ref N`
  in offer order. The review prose cites them only by number and never
  restates digests, section paths, attempt IDs, or ref objects.
- The same-child structured serialization expands each cited number to the
  exact offered object. The number is a presentation of the frozen offer,
  never an identity: an unexpanded number fails the canonical findings
  contract and is retried.
- The prose leads with the verdict and names each finding by severity,
  category, subject (Ref number or anchor), `path:line` evidence locations,
  and the defect with its smallest repair.
- A falsification attempt that finds no violation is stated as a complete,
  valid result; the required challenge count is never a request to find a
  defect.
- A working instruction asks the reviewer not to re-examine a settled point
  without new evidence, a contradiction, or an unresolved requirement. New
  evidence always reopens a conclusion, and required falsification checks are
  never shortened.

### Reviewer output budget

FlowGuard sets no reviewer output cap. The removed `reviewer.outputTokenMax` key
is accepted only with its former default `"host"` (dropped at read time); a
numeric value fails with `CONFIG_INVALID`. Native host/model budgeting and the selected reasoning variant stay unchanged. The V2
entrypoint implements no `chat.params`/`maxOutputTokens` rewrite or host-wide
fallback. An unreadable or invalid `flowguard.json` blocks every ACTIVE
operation of the worktree. No parent/reviewer model or variant is substituted.

The native V2 completion/capture chain now requires the bounded same-child
terminal window and evidence generation 6. Unknown-outcome recovery is implemented
but not yet accepted on an installed host. Dispatch-only execution requires
the existing durable ledger and exact observed Child enrollment. These are implementation limits,
not installed support; see the [V2 inventory](./host-probes/opencode-v2/implementation-inventory.md#native-entrypointclient-implementation-in-progress).
The [native transport prerequisite](./host-probes/opencode-v2/reviewer-transport-mechanism.md)
observes controlled foreground/same-child completion plus adversarial windows
without loading the product or writing evidence. The four required product
reviewer contracts and independent-review-e2e pass in reviewed CI at `b9a41e5b`;
local follow-up adds native process-restart proof. Complete race/parity and
installed acceptance remain open in the
[subcontract matrix](./host-probes/opencode-v2/phase0-contract-gates.md#p0-05--p0-08-evidence-breakdown-2026-11-03); R4 is the accepted documented trusted-plugin limitation.
No optional-review workaround or proof-generation reinterpretation is authorized.

### Frozen repository observations on V2

An enrolled V2 reviewer child can use `flowguard_observe_repository` during its
initial investigation. This grants no parent workflow/approval authority. The
tool records the actual executing child session and delivers bytes from the
obligation's frozen repository revision, not the mutable working tree. Native
capture runs the existing parent-side observation replay before evidence binding
and rereads state so citations are validated against those bound observations.
Foreign/parent captures, unavailable revisions and mismatched content/response
digests cannot authorize a citation. Serialization remains tool-free, including
the observation tool. See the [native parity contracts](./host-probes/opencode-v2/ws2-closure.md#observation-parity-follow-up-2026-11-03).

This restores a missing V2 call path; it does not close the remaining
retry/closure backlog. R4 is the documented `NOT_SUPPORTED` trusted-plugin
limitation, not a byte-attestation guarantee.

### Retryable native capture failures

Retryable capture/binding failures now go through
`review/dispatch/capture-retry.ts` and the existing
`abandonAndRearmByHostCall` durable mutation. The failed authorized dispatch
becomes `outcome_unknown`, the spent attempt is `stale` with its exact child
lineage, and one fresh attempt is minted on the same frozen obligation. The tool
response carries the canonical `reviewRetry` envelope with bounded, untrusted
diagnostics; no invocation or authoritative evidence is written by the failed
attempt. Terminal, provenance, mandate and integrity codes still close
fail-closed, and a second re-arm beyond the frozen budget closes the obligation.
The canonical pre-bind, incoherent-verdict and expired-dispatch closures are also
wired into native authorization/capture; they leave no invocation and a late
child answer cannot bind. Product-composition coverage now includes exhaustion, concurrent capture and
late old-child rejection; pinned-host/installed acceptance remains open.

### Terminal reviewer capacity failures

A reviewer step-budget or output-limit failure is a terminal capacity failure,
not a repairable output defect. FlowGuard closes the exact authorized dispatch
as `outcome_unknown`, stales the spent attempt, blocks the obligation with the
original code, and records one semantic `review:obligation_blocked` event in the
same durable mutation. It also sets a persisted capacity lock for that session.

The canonical lock prevents the same parent user turn from minting another review
obligation or starting another reviewer subagent.

**Unknown-outcome recovery.** Only `REVIEWER_EXECUTION_OUTCOME_UNKNOWN` has a V2
recovery. A typed `reviewRecovery: "retry_transport"` call of the originating
review tool first proves three facts, before the capacity gate runs: (1) a later
user turn - the parent history has a user message after the assistant message
that released the failed reviewer; (2) host settlement - the stale child was
interrupted without resume, the host wait returned, and two consecutive history
reads are identical and end in an idle boundary; (3) the exact durable lineage -
one stale attempt, one `outcome_unknown` dispatch, no evidence and no successor.
One durable mutation then reopens the same frozen obligation and clears the lock,
audited as `review:obligation_reopened`; the historical attempt, dispatch and
child stay verbatim. The existing re-arm mints one fresh attempt within the frozen
budget, and only that superseding attempt may be released. If any proof fails, the
obligation stays blocked. Caller text, idle events, timeouts and owner cleanup
release nothing. A terminal reviewer closure lock is released only by
the explicit native `/recover-capacity` command, which requires the exact blocked
obligation, stale attempt and `outcome_unknown` dispatch lineage, refuses an
unknown execution outcome or any still-authorized/bound reviewer, and clears only
the lock. The obligation remains blocked; a new explicit review command must mint
a fresh review. `/end-governance` is the separate activation-closure operation.

The native V2
entrypoint registers native approval commands rather than the old command-origin
hook. Authorized autonomous activation does not itself authorize capacity
recovery; an SDK/API/CLI callback proves neither that permission nor human consent.
Operator decisions use the native command channel recorded as `host_command`
(ADR-010 amendment 2026-11-03), never as a verified human. `/approve`,
`/override-approve`, `/request-changes`, `/reject`, `/review-decision` execute the
canonical decision rail directly; `/recover-capacity` releases only proven
terminal capacity locks; `/end-governance` closes activation after safe workflow
closure. The old V1 command-hook release path is not a V2 human-provenance
mechanism. No idle event, timeout or owner cleanup releases an unknown-outcome
fence by itself.

When an independent review exhausts its iteration budget without an approving
verdict, only the independently reviewed artifact remains current and
approvable. A revision submitted with the final verdict is not adopted and is
not presented as current. The user must choose `/request-changes` to start a
fresh review cycle and resubmit the revision, `/override-approve <Begründung>`
to accept the reviewed artifact despite the open findings, or `/reject`. A
non-empty rationale is mandatory; a bare `/override-approve` is rejected. No
command auto-adopts an unreviewed revision, and the reviewer remains the
semantic gate for claim breadth and counterexample sufficiency.

### Planning evidence before submission

The shared plan-author guidance used by OpenCode, Claude Code and Codex asks for
each critical claim's positive observable, concrete violating variant, bound
check's expected failure, and separate execution route in the plan's Verification
section. The faulty variant need not already exist in the frozen suite: the
author plans an admissible way to exercise it, without executing it during
planning or claiming that the planned result has already been observed.

Incidental regression-suite coverage is not claim-specific proof. If required
critical behavior lacks an admissible evidence route, the author reports the
precise missing capability and recovery rather than withdrawing or downgrading
the required claim to obtain acceptance. Incidental coverage limits may be
reported as `NOT_VERIFIED` with recovery; that label never replaces mandatory
evidence.

Avoid unbound promises such as “no new warnings.” State the diagnostic source,
comparison baseline and observable pass/fail condition, or report the
verification limit and recovery. A green build alone does not establish warning
absence.

The author-to-plan contract is structural. A critical claim needs a
`flowguard-evidence-design` entry whose `executionRoute` names the active
counterexample candidate. A revision on an open review needs a
`flowguard-finding-resolutions` response for every bound blocking finding, bound
to the exact obligation, iteration, plan version and host-minted `findingId`.
Removing or replacing a prior critical claim needs a
`flowguard-claim-changes` declaration; the same claim identity cannot be retained
with `critical: false`. A reasoned clarification is a valid response and no
cosmetic edit is forced.

These declarations are not proof. The preflight proves only completeness and
identity. The independent reviewer judges semantic sufficiency; executed evidence
alone proves behavior. A fillable field never establishes that a finding is
resolved, a requirement is preserved, or a falsification succeeded. Finding IDs
and prior critical claim identities are exposed through the read-only
`flowguard_status({ reviewFeedback: true })` projection; admission validates
against canonical persisted evidence, never against copied feedback.

A code downgrade does not migrate host finding identities or these plan-text
contracts. An active review captured by the current version requires a fresh
review cycle or the documented recovery path; rollback is not a transparent
downgrade-compatibility guarantee.

### Reviewer authority boundaries and reference suite

The deterministic ProofGraph core, the independent reviewer, and the
deterministic governance gate keep separate responsibilities; see
[ADR-008](./decisions/008-reviewer-authority-boundaries.md). Reviewer quality is
measured by the fixed reference suite in
[`demos/reviewer-reference-suite/`](../demos/reviewer-reference-suite/README.md),
which separates plan review from implementation review and keeps formal
ProofGraph claim states distinct from reviewer verdicts. Termination and
evaluation are measured separately: a change from `finish: "length"` to
`finish: "stop"` is not by itself a successful review.

Generation `p42-v6` states the counterexample sufficiency rule once: a
counterexample must be a targeted falsification — exercise a concrete violating
variant and show the bound check detects it; a second successful execution
without such a mechanism does not prove the claim. A build/aggregate check can
fill the counterexample role for a checkable invariant when a targeted faulty
variant is provably rejected by it. Different check identities and separate
attempt identities remain required; different assertion identities do not, so
the same regression assertion may serve as the falsification witness when it
fails on the targeted faulty variant.

Generation `p42-v5` additionally requires both evidence classes for a passing
implementation challenge (execution evidence on the current digest and the
current implementation ref as content evidence), scopes the finding-relation
grammar to the admitted subject-anchor kind, states `evidenceLocations` as
required-but-may-be-empty, and orders `reviewRetry` handling before any
completed-review assumption in every review command surface.

A reviewer child that the host stops at its configured step budget is not a
substantive verdict, even when its last text looks plausible: the native
transport verifies the host stop (configured step count, last step
`finish: stop`, no tool call) from the recorded child messages. A capacity
failure at the step or output limit closes the exact dispatch terminally; it
does not re-arm automatically. Unreadable or ambiguous termination keeps the
normal capture path.

Implementation-challenge repair (`changes_requested` with a failing
`implementation_challenge`) converges through one shared authority
(`src/state/implementation-review-findings.ts`): the native reviewer prompt
supplies the exact prior challenge identities the author addressed plus the
author's advisory resolution bindings, and the native capture boundary
(`validateCapturedFindings`) enforces the same requirements as the tool
consumption boundary. An author resolution never closes a challenge — only the
next independent reviewer verdict (`resolved` / `still_failing` /
`not_verified`) can. A resolution recorded after reviewer dispatch is not part
of the reviewer contract and fails closed with a typed reason and a bounded
re-arm rather than being counted as reviewed.

### Multi-Platform Reviewer Transport

FlowGuard projects one of three reviewer transport modes in tool output:

| Mode                           | Meaning                                                                                                        |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `host_structured`              | OpenCode high-assurance path: parent-dispatched native reviewer child session with required structured output. |
| `external_instruction_pending` | Claude/Codex instruction transport. The runtime remains pending until ReviewFindings validate and bind.        |
| `unsupported_blocked`          | No safe reviewer transport is available; the session fails closed instead of accepting unverifiable evidence.  |

External transport files under `.flowguard/sessions/<session-id>/review-evidence/*.json` are not approval evidence by existence. `flowguard_continue` reads them only as transport, then parses, schema-validates, binds to the active obligation/attestation, records invocation evidence, and leaves review completion to the existing verdict submission path. Invalid or mismatched files remain pending/blocked.

The four reviewable flows — `/plan`, `/architecture`, `/implement`, and standalone `/review` — share the same ReviewFindings schema and fail-closed attestation model. `/plan`, `/architecture`, and `/implement` share the plugin-orchestration pipeline; standalone `/review` is fulfilled through the same host-visible native reviewer subagent on OpenCode. All paths are validated through the same `validateStrictAttestation` gate.

---

## How It Works

### Mandatory Review Dispatch

When the primary agent submits a plan or implementation to FlowGuard, the tool response includes a `reviewMode` field and a structured `reviewDispatch` field:

- **Plugin-completed path:** `reviewDispatch.completed` is `true`; `reviewDispatch.verdict` carries the bound reviewer verdict. Submit only that verdict.
- **Host dispatch pending path:** `reviewDispatch.required` is `true` (and `completed` is not `true`); the host has not yet recorded a completed structured reviewer child session. Follow the `reviewInvocation` instructions and the recovery steps in the tool response (typically re-run the originating FlowGuard command). Do not submit a verdict, and do not reconstruct or submit reviewer findings.
- **Blocked path:** strict orchestration or evidence failures return BLOCKED. The agent must stop and report the recovery action.

### Native V2 Dispatch and Capture (Recovery Pending)

The reviewer is a host-visible native `subagent` child, never a second reviewer runtime:

1. The parent follows `reviewInvocation.action: "call_subagent"` and `transport: "native_subagent"`, calling `subagent` with `agent: "flowguard-reviewer"` and `background: false`. Caller model overrides and existing-child continuation are refused.
2. Before native release, the exact pending obligation/attempt and canonical frozen prompt are validated against fresh persisted state. `persistAuthorizedReviewDispatch()` writes the original canonical `{ sessionId, messageId, callId }` identity before the activation delegation projection is published. The caller prompt is transport filler, not authority.
3. Exact native progress identifies the actual independent Child. Its parent, directory, agent and activation generation must agree; the canonical attempt is durably bound before activation enrollment or model execution. Initial prompt/context/model hooks require the exact authorized bytes and current lineage.
4. The after-hook verifies the pre-bound target and the entire initial execution against live prompt/context/primary-request and exact local tool before/after observations. Legitimate multi-step reviews remain supported; unexplained assistant entries cannot be accepted merely because the last step stopped normally. Only then does it open one exclusive request-correlated serialization window, remove tools, prove the terminal assistant/model step, and bind strict findings through the canonical evidence/audit mutation as generation 6. A tool attempt or foreign window is rejected without evidence.
5. Unknown/interrupted outcomes block the obligation. Recovery requires a later user turn, proven host settlement of the stale child and the exact lineage; only the superseding re-arm attempt may be released. Unresolved (`authorized`) releases stay quarantined.

The fourth (recovery) product contract is implemented; its native result is
reported by the CI smoke job and is not yet an installed-host acceptance. No verdict may be submitted from free-form Child text.

**Completion contract:** `reviewDispatch.completed` is signaled only after exact
same-child, one-step tool-free request/terminal/model provenance, strict
JSON/findings validation and canonical evidence/audit binding succeed. Historical
V1 transport is documented in ADR-009: generation 5 records
`native_task_message_json` and host-message assurance. The current V2 transport
is explicit generation 6 (`native_subagent_message_json`) with
`nativeProvenance`; v5 is never reinterpreted as V2 proof and no response
`parentID` or historical host DTO is manufactured.

**Provenance limit:** the receipt binds the exact child, owning assistant, call,
tool input and terminal status. It does not attest the final consumed tool-result
representation after host normalization, truncation or transport mapping.
Co-installed plugins remain untrusted: their mutable Context/HTTP paths are an
unclosed requirement, not a trusted-host exclusion. The bounded investigation
classifies final-input integrity as **NOT_SUPPORTED** by the public OpenCode
2.2.4/2.2.5 APIs. The 2026-11-06 operator decision accepts this as a documented
trusted-plugin limitation; untrusted co-installed plugins are outside the
supported V2 boundary. No runtime bypass or policy exception is added.
Unprivileged hook-installation reachability is **NOT_VERIFIED**. No current
receipt should be described as tool-result-byte attestation. See the
[R4 result-boundary report](./host-probes/opencode-v2/reviewer-tool-result-evidence.md)
and [WS2 closure/parity backlog](./host-probes/opencode-v2/ws2-closure.md).

### Evidence-Grounded Implementation Review

The frozen implementation review material
(`buildFrozenReviewMaterialContent` in
`src/integration/review/context/reviewer-context.ts`) carries a
`Verification Evidence (host-executed)` section built from FlowGuard-executed
validation attempts, so the reviewer can falsify verification claims against
runtime ground truth instead of inferring them from the diff. The frozen
material is the single canonical carrier for the native reviewer transport; no
separate runtime re-read is injected into the prompt. This evidence is
executor-produced (`flowguard_run_check` via `src/verification/executor.ts`),
never agent-reported: each entry exposes the executed attempt identity
(`attemptId`, `executedAt`), the verification `kind`, `command`, `exitCode`,
pass/fail/timeout status, `executionMs`, the integrity-comparison `outputDigest`, and
the execution-continuity observation described below.

Execution-continuity binding:

- Each `implementation`-scope validation attempt persists the host-observed
  `executionObservedStateDigest` (session state observed before the command ran)
  and `preCommitStateDigest` (state re-read under the session write lock
  immediately before the attempt was persisted).
- `stateChangedDuringExecution` is a deterministic projection of that digest
  pair (`executionObservedStateDigest !== preCommitStateDigest`). It is never
  persisted as a second authority.
- `committedStateDigest` deliberately stays out of the attempt record: the
  attempt is itself part of the committed state, so persisting it would create a
  recursive self-binding.
- A changed continuity is a **continuity caveat, not a verdict on the check**.
  The canonical reviewer prompt carries a host-owned rule: when frozen
  host-executed verification evidence records
  `stateChangedDuringExecution: true`, the reviewer treats session-state
  continuity as
  `NOT_VERIFIED: session-state continuity changed during execution.` and never
  changes the executed check verdict solely because of that signal.
- The continuity caveat is deliberately silent about subject re-attestation.
  Under the lock the request and the validation subject are re-validated and
  the execution subject is re-attested before persistence, so an executed PASS
  is bound to an unchanged subject; a subject-changed execution is persisted as
  BLOCKED, never as PASS. Because the evidence section can also contain earlier
  non-passing attempts, the caveat must not be read as a universal
  subject-binding guarantee.

Fail-closed binding rules:

- **Digest binding.** Only `implementation`-scope validation attempts whose
  `implementationDigest` equals the current `implementation.digest` are injected.
  Stale attempts (from a prior implementation revision), `baseline`-scope
  attempts, and foreign-digest attempts are excluded, so the reviewer never
  verifies claims against outdated ground truth
  (`stateVerificationEvidence` in `src/integration/review/shared-helpers.ts`).
- **No silent omission.** When no bound evidence exists, the SDK prompt builder
  renders an explicit `NOT_VERIFIED: no executed verification evidence is bound
to the current implementation digest.` line rather than being dropped — "no
  bound evidence" is itself a review signal.
- **Read-only reviewer preserved.** FlowGuard executes the checks; the reviewer
  model does not. The reviewer stays strictly read-only (`bash: deny`), and the
  reviewer criteria are owned by the canonical
  `src/templates/mandates-reviewer-criteria.ts` (see Risk-Adaptive
  Implementation Review) — the evidence injection itself lives in the prompt
  builder, not in a new review authority.
- **Enforcement-safe.** The evidence section is emitted after the
  attestation/context block and uses neutral field labels (`durationMs`,
  `digest`) so it can never introduce `iteration`/`version`-adjacent digits into
  the reviewer prompt.

This surfaces executed evidence to the reviewer; it does not yet _require_ that
the checks were executed before review (a `NOT_VERIFIED` section is still a valid
review input). Mandatory pre-review execution is tracked separately.

### Reviewer Output Contract

Reviewer output is accepted only through the correlated same-child JSON
transport: the plugin sends a normal prompt with an explicit request
`messageID`, preserves the completed child's model/variant, sets no `format`,
and binds `reviewOutputMode: "validated_json"` with
`reviewAssuranceLevel: "host_message_validated"`. There is no text-extraction
or StructuredOutput fallback. Failures block explicitly:

| Condition                                                           | BLOCKED Code                                   |
| ------------------------------------------------------------------- | ---------------------------------------------- |
| Correlated response is not one complete strict JSON object          | `HOST_STRUCTURED_OUTPUT_REQUIRED`              |
| JSON violates the reviewer findings contract                        | `HOST_STRUCTURED_OUTPUT_CONTRACT_VIOLATION`    |
| Request/response, model, tool-free execution or completion unproven | `REVIEWER_CAPTURE_PROVENANCE_INVALID`          |
| Child session output cannot bind to host-owned execution provenance | `REVIEW_TASK_EXECUTION_PROVENANCE_UNAVAILABLE` |

Recovery is to correct an explicitly invalid OpenCode model configuration or
produce a strict JSON serialization; do not force a reasoning mode or switch
models automatically. The normal reviewer transport requires no StructuredOutput
tool capability.

### Reviewer Dispatch Recovery

The reviewer is dispatched only by the host. When a tool response still carries
`reviewDispatch.required` without `completed`, the host has not recorded a
completed structured reviewer child session yet. The agent must:

- Follow the `reviewInvocation` instructions and the recovery steps in the tool response — typically re-running the
  originating FlowGuard command to authorize a fresh reviewer dispatch.
- Submit only `reviewVerdict` once `reviewDispatch.completed` reports
  host-observed structured findings, using the verdict in `reviewDispatch.verdict`.
- Never invoke a reviewer itself, never reconstruct findings from text output,
  and never submit copied `reviewFindings`.

> **Enforcement note:** Verdict submission is enforcement-bound to the
> host-observed child session. In strict mode, a verdict without a recorded
> structured invocation blocks with `SUBAGENT_REVIEW_NOT_INVOKED`, and evidence
> that cannot bind to host-owned execution provenance blocks with
> `REVIEW_TASK_EXECUTION_PROVENANCE_UNAVAILABLE`.

Self-review is not a fallback. Strict orchestration and parsing failures return BLOCKED (`STRICT_REVIEW_ORCHESTRATION_FAILED`).

### Reviewer Verdict Outcomes

The reviewer subagent returns one of three `overallVerdict` values:

| Verdict             | Outcome                                                                                                                                                                                                                                                                                                          | Loop status                   |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| `accept`            | Findings accepted; if no blocking issues, the review loop converges to PLAN_REVIEW / EVIDENCE_REVIEW.                                                                                                                                                                                                            | converged                     |
| `changes_requested` | Findings recorded; agent revises the artifact and resubmits. Loop continues until convergence or `maxIterations`.                                                                                                                                                                                                | continues                     |
| `unable_to_review`  | The reviewer declares the artifact unreviewable (e.g., contradictory inputs, missing prerequisites, scope ambiguity that prevents critique). The tool returns BLOCKED with code `SUBAGENT_UNABLE_TO_REVIEW`. The pending review obligation is consumed — retrying the review with the same artifact is rejected. | BLOCKED (obligation consumed) |

`unable_to_review` is enforced fail-closed at every layer:

- **Tool layer (`src/integration/review/validation/review-validation.ts`):** rejects `findings.overallVerdict='unable_to_review'` regardless of the submitted reviewer verdict.
- **Evidence recorder (`src/integration/review/evidence/reviewer-evidence-recorder.ts`):** binds host-captured `unable_to_review` findings only as an unreviewable settlement (blocked plan/architecture obligation, consumed peer-review obligation, implementation review consumed by the tool layer); it never completes an approving review. The V2 parent-output projection of `SUBAGENT_UNABLE_TO_REVIEW` after native capture is open parity work (**NOT_VERIFIED**).
- **Convergence guard (`isConverged`):** returns `false` for `unable_to_review`, preventing any loop convergence path.
- **Rails layer:** plan/implement/continue rails translate `unable_to_review` into a `BlockedResult` discriminated-union variant.

Recovery: revise the artifact substantially (e.g., new `flowguard_plan({ planText })` with clearer scope) or address the prerequisite that made the artifact unreviewable (e.g., file a new ticket). A fresh artifact submission starts a new review obligation.

#### Acceptance Requires Passing Validation Evidence (Defense-in-Depth)

Accepting an implementation review does not advance to `EVIDENCE_REVIEW` on the
reviewer verdict alone. Before advancing, `handleImplReview` requires that every
active verification check has a **passing execution attempt bound to the current
`implementation.digest`** — checked against `state.validationAttempts`
(scope `implementation`, matching digest, `passed`), the same digest-bound
authority used to inject verification evidence into the reviewer prompt.

On the normal path this is redundant — `IMPL_REVIEW` is only reachable once the
`IMPL_VALIDATION` gate passed — but acceptance must not rely on topology alone.
This gate is deliberately stronger than the machine guard `implValidationPassed`,
which reads the digest-less `implValidation` slot and stays sound only by the
invariant that a fresh implementation clears that slot. By binding to the current
digest instead, any future inbound path to `IMPL_REVIEW`, a topology regression,
or a future mutation of `implementation` that failed to clear stale
`implValidation`, still cannot accept unvalidated or prior-revision code. When the
active checks are unsatisfied, acceptance blocks with
`IMPL_VALIDATION_EVIDENCE_REQUIRED`. Sessions with no active checks are unaffected
— the deliberate zero-check behavior for repos without discoverable verification
commands is preserved.

### Fail-Closed Enforcement

FlowGuard enforces the subagent requirement at three layers:

**Layer 1 — Structural validation (`src/integration/review/validation/review-validation.ts`):**

- When the agent tries to approve without `reviewFindings` → BLOCKED
- Self-review findings are rejected → BLOCKED
- Plan-version binding, iteration binding, and mandatory-findings checks

**Layer 2 — Native V2 dispatch (`src/integration/review/dispatch/native-review-dispatch.ts` via `src/integration/plugin.ts`):**

The parent requests the native `subagent`; code, not model-authored claims,
authorizes its current pending obligation/attempt, freezes the prompt and persists
the exact release before native execution. Actual progress binds the independent
Child before model admission. Capture/evidence/recovery are not enabled by this
dispatch-only port, and no hidden SDK auto-spawn exists.

**Layer 3 — Plugin-level enforcement (`src/integration/review/enforcement/enforcement.ts` via `src/integration/plugin.ts`):**

Structural validation alone cannot prove that a child produced submitted
findings. The current native V2 dispatch and generation-6 same-child capture
implementation feeds the following checks. Its implementation is not a claim
that all installed-host acceptance gates have passed:

**Level 1 — Invocation Gate** (native `execute.before` for FlowGuard tools):
A host-observed structured reviewer invocation MUST be recorded before any verdict submission. Blocks with `SUBAGENT_REVIEW_NOT_INVOKED`.

**Level 2 — Child Session Match** (native `execute.before` for FlowGuard tools):
When both the host-observed reviewer child session ID and the submitted `reviewFindings.reviewedBy.sessionId` are available, they must match. Blocks with `SUBAGENT_SESSION_MISMATCH`.

**Level 4 — Findings Integrity** (native `execute.before` for FlowGuard tools):
The submitted `reviewFindings` are compared against the host-captured structured reviewer output:

- `overallVerdict` must match exactly (blocks `SUBAGENT_FINDINGS_VERDICT_MISMATCH`)
- `blockingIssues` count must match exactly (blocks `SUBAGENT_FINDINGS_ISSUES_MISMATCH`)
- `accept` with blocking issues is rejected (blocks `SUBAGENT_VERDICT_FINDINGS_INCOHERENT`)

Dispatch prompt integrity is enforced before initial V2 execution: the
FlowGuard-owned frozen prompt digest and exact native prefix must agree with the
enrolled Child's original request. This is not serialization provenance.
Dispatch authority failures use `REVIEW_TASK_EXECUTION_PROVENANCE_UNAVAILABLE`;
an unproven completion/capture outcome uses `REVIEWER_EXECUTION_OUTCOME_UNKNOWN`.

Implemented review sequence (not full installed-host acceptance):

```
flowguard_plan (initial)    →  tool emits a pending reviewInvocation
    ↓                          parent invokes the native reviewer subagent child
    ↓                          plugin requests a correlated normal JSON serialization
    ↓                          plugin validates response-correlated strict JSON
    ↓                          plugin binds generation-6 invocation/evidence
    ↓                          plugin fulfills the matching obligation
    ↓
flowguard_plan (verdict)    →  L1: host-observed invocation recorded?
                            →  L2: child session ID match?
                            →  L4: findings match the captured, validated JSON payload?
                                ↳ ALL PASS → tool executes normally
                                ↳ ANY FAIL → throw → tool call physically blocked
```

Each host-observed reviewer child session fulfills exactly **one** pending review obligation (1:1 contract). Plan review and implement review are independent governance obligations; a verdict binds to the child session recorded for its own obligation. If no matching invocation is recorded, enforcement fails closed.

Tracking is session-scoped; verdict submission consumes its matching invocation.
Native `execute.after` reconciles mutation, audit and review tracking before the
pending review signal is exposed. Required audit/evidence failures remain
fail-closed; diagnostic logging alone is not authority. Native `execute.before`
enforcement errors prevent the governed tool call.

**Native load boundary:** the V2 plugin registers its own tools. There is no
separate legacy tool file that remains as a fallback when that plugin fails to
load. A missing plugin or tool catalogue is not a supported governed execution
path. The separate MCP surface is not proof of native V2 plugin enforcement.

---

## OpenCode Configuration

The FlowGuard installer automatically deploys all required artifacts.

### 1. Review Subagent Definition (auto-deployed)

The installer writes `.opencode/agents/flowguard-reviewer.md`:

- `mode: subagent`, `hidden: true`, `steps: 10` (the live hard-gate profile may
  override this to 16 for the isolated acceptance run)
- Read-only reviewer tool surface: `read`, `glob`, `grep`, `webfetch`,
  `todowrite`, and `flowguard_observe_repository`. The plugin filters the
  reviewer child's per-request tool map to this allowlist before each model
  request. The agent-file permissions alone are not sufficient: a subagent can
  inherit session-level `browser`/`skill` permissions from its parent.
- FlowGuard-isolated: `flowguard_*: deny` and `mcp__flowguard__*: deny` are
  agent-specific OpenCode permission rules. They prevent reviewer children from
  hydrating, mutating, or auditing an independent FlowGuard workflow session.
  `task: deny` prevents reviewer subagent cascades.
- Adversarial, falsification-first review prompt
- Returns structured ReviewFindings JSON

### 2. Task Permissions (auto-merged)

The installer merges into `opencode.jsonc`:

```json
{
  "agent": {
    "build": {
      "permission": {
        "task": {
          "flowguard-reviewer": "allow"
        }
      }
    }
  }
}
```

### 3. Mandatory Review Invariant

Independent subagent review is mandatory in every policy mode. It is not configurable: every review requires mandate-bound, one-time reviewer evidence, and self-review findings are blocked.

---

## ReviewFindings Schema

```typescript flowguard-illustrative
{
  iteration:            number    // 0-based, must match expected iteration
  planVersion:          number    // positive integer, must match current plan version
  reviewMode:           'subagent'
  overallVerdict:       'accept' | 'changes_requested' | 'unable_to_review'
  blockingIssues:       Finding[] // severity: critical|major|minor
   majorRisks:           Finding[] // category: completeness|correctness|feasibility|risk|quality
  missingVerification:  string[]
  scopeCreep:           string[]
  unknowns:             string[]
  reviewedBy:           ReviewActorInfo  // { sessionId, actorId?, actorSource?, actorAssurance? }
  reviewedAt:           string    // ISO 8601 datetime
  attestation?: {
    mandateDigest:      string    // must match runtime review mandate digest
    criteriaVersion:    string    // must match runtime review criteria version
    toolObligationId:   string    // RFC 4122 UUID; must match strict review obligation id
    iteration:          number    // must match expected iteration
    planVersion:        number    // must match expected plan version
    reviewedBy:         string    // expected: flowguard-reviewer
  }
}
```

Each `Finding` requires `severity`, `category`, `message`, and `relation`.
`relation.subjectAnchors` is a non-empty array of structured repository or artifact
anchors. `relation.evidenceLocations` is required but may be empty. The legacy
free-text `location` field is not accepted.

For a review over changed repository files, a **missing-change finding** — the
reviewed change introduces a requirement (for example a new `dueDate` field)
that surrounding unchanged code does not implement — is a blocking correctness
finding of the changed functionality. It must anchor at the exact changed
location that introduces the requirement; the unchanged files that demonstrate
the missing processing are cited only as observed `evidenceLocations`. This is
not `scopeCreep`. The scope gate lists the frozen allowed subject paths in the
retry diagnostics. A finding with no changed-site anchor is genuinely out of
scope: never invent a link to the reviewed change.

> **Attestation in subagent mode:** the canonical `ReviewFindings.attestation`
> is optional at the record level (human/self-review shapes do not carry it),
> while the reviewer-facing `ReviewerFindingsInput` requires exactly
> `toolObligationId`. The OpenCode SDK `REVIEW_FINDINGS_JSON_SCHEMA` sent to the
> reviewer child requires that same single field; the host enriches the
> attested record with `mandateDigest`, `criteriaVersion`, `iteration`,
> `planVersion`, and `reviewedBy` before binding. `validateStrictAttestation`
> in `src/integration/review/obligations/assurance.ts` is the runtime gate that rejects a
> missing or mismatched strict attestation fail-closed.

---

## Validation Rules

All validation is fail-closed. Invalid findings return BLOCKED.

**Structural validation (`src/integration/review/validation/review-validation.ts`):**

| Rule                 | Condition                            | BLOCKED Code                         |
| -------------------- | ------------------------------------ | ------------------------------------ |
| Self mode gating     | `reviewMode=self`                    | `REVIEW_MODE_SELF_NOT_ALLOWED`       |
| Plan version binding | `findings.planVersion !== expected`  | `REVIEW_PLAN_VERSION_MISMATCH`       |
| Iteration binding    | `findings.iteration !== expected`    | `REVIEW_ITERATION_MISMATCH`          |
| Mandatory findings   | verdict + no findings                | `REVIEW_FINDINGS_REQUIRED`           |
| Strict enforcement   | plugin assurance unavailable         | `PLUGIN_ENFORCEMENT_UNAVAILABLE`     |
| Strict enforcement   | orchestration obligation blocked     | `STRICT_REVIEW_ORCHESTRATION_FAILED` |
| Strict enforcement   | subagent evidence missing            | `SUBAGENT_EVIDENCE_MISSING`          |
| Strict enforcement   | attestation missing                  | `SUBAGENT_MANDATE_MISSING`           |
| Strict enforcement   | attestation mismatch                 | `SUBAGENT_MANDATE_MISMATCH`          |
| Strict enforcement   | invocation evidence already consumed | `SUBAGENT_EVIDENCE_REUSED`           |

Validation logic is implemented once in `src/integration/review/validation/review-validation.ts` and shared by `/plan`, `/architecture`, `/implement`, and `/review` tools. The `obligationType` discriminator (`'plan' | 'architecture' | 'implement' | 'review'`) selects per-obligation criteria. Plan, architecture, and implementation reviews bind iteration/version fields; standalone `/review` additionally binds the obligation to the concrete review input fingerprint and `toolObligationId`.

**Blocked obligations and integrity incidents.** A `blocked` obligation remains terminal historical work, not an open obligation. A reuse rejection (`SUBAGENT_EVIDENCE_REUSED`) additionally marks an unresolved integrity incident. The canonical `hasUnresolvedIntegrityIncident` predicate denies repository-mutating host tools and withholds reduced ceremony/approval waivers; later observations never erase the incident. Read-only diagnosis, evidence preservation through admissible archive/export tools, audit reconciliation and controlled `/abort` remain available. Recover in a distinct governed session at a trusted baseline. `isOpenReviewObligation` retains its existing open-work semantics.

**Challenge freshness binding (host-captured structured resolution).** When an
obligation carries a frozen challenge requirement, challenge `evidenceRefs` are
validated against the obligation's `allowedEvidenceRefs`, and each challenge's
`obligationId` must equal the active obligation (`expectedObligationId`). This
obligation-scoping applies to **every** challenge-bearing obligation type —
plan/architecture `design_challenge`, implement `implementation_challenge`, and
peer review `content_challenge` — not to implementation alone. For
implementation challenges the allowed set additionally binds an `outcome='pass'`
challenge to **both evidence classes**: execution evidence — a successful
validation attempt for the **current** implementation digest — and content
evidence — the current implementation ref, whose diff grounds the claimed
property (an unchanged documentation sentence is content evidence, never a test
run). A stale, failed, foreign, or wrong-obligation reference is rejected with
`SUBAGENT_CHALLENGE_EVIDENCE_MISSING`; a missing execution or content class is
rejected with the same code and a precise `reasonKind`
(`validation_attempt_missing` / `implementation_reference_missing`) that names
the offending challenge position and required reference kind for the retry. The
binding is resolved from the persisted
assurance state by `resolveStructuredFindings`
(`src/integration/review/validation/review-validation-structured-evidence.ts`,
which applies `validateChallengeConsistency`); the `/plan`, `/architecture`, and
`/implement` tool adapters reach it through `resolveStructuredEffectiveFindings`
(`review-validation.ts`). The native reviewer subagent evidence path
(`recordEvidenceOrBlockReuse` → `validatePreBindFindings`) independently
pre-binds captured findings to the frozen review-subject scope and repository
evidence before the invocation is recorded. `validateReviewFindings` remains an
internal validator in `review-validation.ts`; it is not the entry point of a
second ingestion path.

**Plugin-level enforcement (`src/integration/review/enforcement/enforcement.ts`):**

| Level   | Rule                | Condition                                                                                   | BLOCKED Code                         | Hook Point                |
| ------- | ------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------- |
| L1      | Invocation recorded | Pending review + no host-observed structured reviewer invocation recorded                   | `SUBAGENT_REVIEW_NOT_INVOKED`        | before verdict tool       |
| L2      | Child session match | `reviewedBy.sessionId` does not match the host-observed reviewer child session ID           | `SUBAGENT_SESSION_MISMATCH`          | before verdict tool       |
| L4      | Verdict integrity   | Submitted `overallVerdict` differs from the host-captured reviewer verdict                  | `SUBAGENT_FINDINGS_VERDICT_MISMATCH` | before verdict tool       |
| L4      | Issues integrity    | Submitted `blockingIssues` count differs from the host-captured reviewer count              | `SUBAGENT_FINDINGS_ISSUES_MISMATCH`  | before verdict tool       |
| L4/Tool | Reviewability       | Submitted `overallVerdict='unable_to_review'` (reviewer declared the artifact unreviewable) | `SUBAGENT_UNABLE_TO_REVIEW`          | tool layer + orchestrator |

L3 (Task-prompt integrity) was removed with reviewer subagent interception; reviewer
dispatch contract failures surface as `HOST_STRUCTURED_OUTPUT_REQUIRED`,
`HOST_STRUCTURED_OUTPUT_CONTRACT_VIOLATION`, `REVIEWER_CAPTURE_PROVENANCE_INVALID` or
`REVIEW_TASK_EXECUTION_PROVENANCE_UNAVAILABLE`.

Enforcement logic is implemented in `src/integration/review/enforcement/enforcement.ts` (with supporting modules under `src/integration/review/enforcement/`) and integrated through native `execute.before`/`execute.after` registrations in `src/integration/plugin.ts`.

---

## Persistence Model

Author and reviewer artifacts are stored in parallel, never mixed:

| Tool            | Author artifacts                                     | Reviewer artifacts                                |
| --------------- | ---------------------------------------------------- | ------------------------------------------------- |
| `/plan`         | `state.plan.current`, `state.plan.history`           | `state.plan.reviewFindings`                       |
| `/architecture` | `state.architecture.decisions[id].adrText` + history | `state.architecture.decisions[id].reviewFindings` |
| `/implement`    | `state.implementation`                               | `state.implReviewFindings`                        |

Reviewer findings for `/plan`, `/architecture`, and `/implement` are **append-only** in their respective state locations. Each review submission adds to the array; no entries are ever removed or overwritten. ADR review findings are scoped per-decision-id (one append-only array per ADR), parity with how plan history is iteration-scoped. Standalone `/review` records accepted findings in the generated review report together with explicit target coverage — target resolved/frozen, repository identity, base/head SHA, changed-path count, objectives covered/total, review assurance tier, and missing-verification messages — plus invocation evidence and derived review-card artifacts. These are evidence surfaces, not runtime authority.

### Standalone /review Obligation Lifecycle

Standalone `/review` creates its own obligation lifecycle (obligationType `review`), independent of plan/architecture/implement obligations:

1. Content-aware `/review` without findings → blocked with `CONTENT_ANALYSIS_REQUIRED` + `requiredReviewAttestation` (containing the obligation UUID)
2. Reviewer dispatch (host-structured on OpenCode; external/native transport on Claude Code and Codex)
3. `/review` with `reviewFindings` matching the obligation UUID → validated via `validateStrictAttestation`
4. Obligation consumed on success (single-use enforcement)

Invocation evidence carries source marking:

- `host-orchestrated` — the host created the reviewer child session and captured its structured output (stronger evidence: real `childSessionId`, real `promptHash`)
- `agent-submitted-attested` — external/native transport evidence submitted outside the host-observed child session (attested but reconstructed evidence)

Both sources are validated through the same `validateStrictAttestation` gate. Attested evidence is accepted only when subagent-attested and obligation-bound.

#### Discovery Context Requirement (Issue #401)

Standalone PR/content `/review` evaluates external diffs against the **current repository**, so it requires compact Discovery context as review evidence:

- The host reviewer subagent prompt renders the attempt-bound repository Discovery snapshot for repository-scoped reviews (`resolveReviewerDiscoverySection` in `src/integration/review/prompting/prompt-sections.ts`); the content/PR pipeline enables a **bounded drift check** so reviewers see whether local Discovery is drifted relative to the reviewed branch/diff. Drift checking fails closed: a timeout or error produces an explicit drift failure status (`timeout` / `discovery_drift_timeout`, or `unavailable` / `discovery_drift_unavailable`) rendered as `NOT_VERIFIED`.
- Reviewers MUST check Discovery **health and drift before** any repo-dependent quality claim, flag generic verification suggestions when repo-native `verificationCandidates` exist, and mark Discovery-dependent claims `NOT_VERIFIED` when the content cannot be correlated to local Discovery (diff references files absent from the Discovery snapshot, or local Discovery is drifted).
- Discovery context is advisory falsification **evidence**, not review verdict authority: ReviewFindings, obligation binding, mandate digest, and attestation remain the review authority. The same shared Discovery review-context builder is reused — there is no separate PR-only Discovery authority. <!-- NOT_VERIFIED: drift-check latency/behavior under live repositories is bounded by the status drift timeout but not measured here. -->

---

## Status Projections

`flowguard_status` exposes the latest review summary for all three reviewable tools:

- `latestReview` — latest plan review findings (iteration, planVersion, overallVerdict, counts, reviewMode, reviewedAt)
- `latestArchitectureReview` — latest architecture (ADR) review findings. planVersion is a compatibility binding for the ADR review subject and must not be interpreted as the task plan version.
- `latestImplementationReview` — latest implementation review findings (same shape without planVersion)

For an active revision loop, `flowguard_status({ reviewFeedback: true })`
projects only one exact host-bound, unconsumed `changes_requested` review. It
returns `null` for missing, ambiguous, stale, malformed, accepted, or consumed
evidence. Its reviewer-authored strings are explicitly marked untrusted data;
the projection is read-only and cannot be resubmitted as `reviewFindings`.

---

## Installed Artifacts

The FlowGuard installer command deploys:

| Artifact        | Path                                                        | Purpose                                                                       |
| --------------- | ----------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Review subagent | `.opencode/agents/flowguard-reviewer.md`                    | Hidden subagent definition with adversarial review prompt                     |
| Slash commands  | `.opencode/commands/plan.md`, `implement.md`, `continue.md` | Review-loop routing: submit the bound verdict / follow host-dispatch recovery |
| Plugin          | `.opencode/plugins/flowguard/index.ts`                      | Default-exports the native V2 plugin; setup owns tool registrations           |

### Security Model Clarification

The native installer does not rewrite build-agent permissions. Reviewer-local
permissions use V2 ordered rules; they do not establish reviewer execution or
capture provenance. Native reviewer dispatch requires canonical ledger/Child
authority; capture/evidence generation 6 is connected, while safe recovery
remains blocked until its complete assurance chain is verified. Installed files and canonical-domain fixtures are
not installed-host acceptance.

The reviewer tool surface is enforced twice. The installed agent file denies
non-reviewer tools, but a child session can inherit session-level `browser` and
`skill` permissions from the parent; those session permissions override the
agent file. The authoritative per-request filter is the reviewer `context` hook:
it deletes every tool outside `read`/`glob`/`grep`/`webfetch`/`todowrite`/
`flowguard_observe_repository` before the model request is built. If an
unexpected tool part still appears, capture remains fail-closed and names the
offending tool instead of silently accepting an incomplete review.

---

## Required CI Status Checks

For strict Independent Review enforcement in CI, the following checks must be **required** in GitHub Branch Protection or Rulesets:

1. **`independent-review-e2e`** — Targeted strict-review verifier plus real OpenCode runtime install/server smoke. The runtime smoke builds a release tarball, installs FlowGuard into a fresh repo, starts `opencode serve`, and verifies commands/tools/agent/permission surfaces through the real server API.
2. All other standard checks (`test`, `lint`, `build`, `codeql-sast`, etc.)

### Configuration

1. Go to **Repository Settings → Branches → Branch protection rules**
2. Create or edit rule for your default branch (e.g., `main`)
3. Under **Status checks**, require `independent-review-e2e` to pass before merging
4. Optionally require **branches to be up to date** before merging

> **Note:** The `independent-review-e2e` check is defined in `.github/workflows/ci.yml`. Configuring it as required is done in GitHub settings, not in code. This CI smoke does not execute a provider-backed LLM `/plan` + `/implement` conversation; that remains an operator/runtime acceptance test because it requires configured model credentials.

---

## Current Status

**Native OpenCode reference acceptance is version- and platform-bound.** The
recorded end-to-end acceptance is scoped to OpenCode CLI/Server `2.2.5` on macOS
arm64 (see [Host Support Scope](./support-model.md)). Other OpenCode
versions/platforms and the experimental Claude Code and Codex integrations remain
`NOT_VERIFIED` for native end-to-end acceptance. Canonical validation remains
fail-closed; dispatch, evidence generation 6 and unknown-outcome recovery are
connected; R2 remains unverified. R4 is the accepted documented host limitation
under the trusted-plugin model. The retained architecture requires:

1. **Structural validation** — FlowGuard tools validate ReviewFindings schema, review mode vs. policy, plan-version binding, and iteration binding. Invalid findings are BLOCKED.
2. **Deterministic dispatch authority** — The parent invokes native `subagent`; the plugin durably authorizes its exact operation, binds the actual Child, and captures one exclusive terminal JSON window as evidence generation 6. Unknown outcomes are recovered only through the proven settlement above. There is no second runtime or text fallback.
3. **Plugin-level enforcement** — Host-observed child-session enforcement through OpenCode V2 native `execute.before`/`execute.after` hooks:
   - L1: Invocation gate — a host-observed structured reviewer invocation must be recorded before any verdict
   - L2: Child session match — submitted session ID must match the host-observed reviewer child session
   - L4: Findings integrity — submitted overallVerdict and blockingIssues count must match the host-captured structured reviewer output
4. **1:1 obligation matching** — Each host-observed reviewer child session fulfills exactly one pending review obligation. Plan and implement are independent; if both are pending, each requires its own reviewer dispatch. A verdict binds to the child session recorded for its own obligation; no matching invocation = fail-closed.
5. **Strict evidence contract ** — With `strictEnforcement=true`, verdicts are accepted only when obligation, invocation evidence, and reviewer attestation are all present, mandate-bound, and single-use. No fallback to probabilistic review.

Mandatory by default. The default policy enables strict subagent review and
blocks self-review evidence. Missing or invalid session authority cannot count
as valid review evidence; no obsolete snapshot is normalized into acceptance.

---

FlowGuard Version: 2.0.0-tp.2
_Last Updated: 2026-04-24_
