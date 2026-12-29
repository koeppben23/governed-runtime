# Commands

FlowGuard distinguishes between **Workflow Commands** (drive session state) and **Operational Tools** (operate on session artifacts).

## Daily Workflow Summary

Use the product commands in the normal sequence: `/start`, `/task`, `/plan`,
`/approve`, `/implement`, and `/export`. The command-surface, flow, and product
command sections below define their exact routing and phase behavior.

## Diagnose Summary

Use `/status`, `/finish`, `/help`, and `/commands` to inspect the current
session without changing it. `flowguard_status` provides that session view to
scripts; `flowguard inspect` instead reports workspace sessions and their
audit/compliance data. `/debug-export` and `flowguard debug-export` create a
bounded, redacted diagnostic snapshot for incident analysis; `/diagnostics`
renders the same read-only facts as portable Markdown views. Neither is
governance evidence or a replacement for the governed `/export`.

## Recovery Summary

Use native `/check` for an explicit scoped verification/review turn, `/validate`
for manual baseline validation, `/continue` for read-only deterministic routing, and `/abort`
for irreversible emergency termination. Missing safety-critical headless input
returns `BLOCKED`; see [Distribution Model](./distribution-model.md).

## Advanced Summary

Canonical workflow commands and operational tools remain available for scripts,
CI, and manual recovery. They are documented under their existing headings
below to preserve stable links.

## Command Surface

FlowGuard uses a two-level command surface:

| Level           | Syntax                  | Example                                 | Purpose                |
| --------------- | ----------------------- | --------------------------------------- | ---------------------- |
| **User-facing** | `/<command>`            | `/start`, `/task`, `/plan`              | OpenCode chat commands |
| **Internal**    | `flowguard_<tool-name>` | `flowguard_hydrate`, `flowguard_ticket` | OpenCode tool bindings |

Template commands invoke their corresponding tools; native callbacks such as
`/check` own a scoped operation instead of aliasing one tool call.

**Naming exceptions** (slash command and tool name differ):

| Slash command                                                  | Tool binding              | Reason                                                                                                                                                                                 |
| -------------------------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/start`                                                       | native activation         | Explicit native command, not a template or hydrate alias: locked activation preflight, hydration only for a fresh start, activation/audit commit; ACTIVE repeats reuse the bound state |
| `/task`                                                        | `flowguard_ticket`        | Product naming; the canonical tool keeps the historical `ticket` name                                                                                                                  |
| `/approve`, `/override-approve`, `/request-changes`, `/reject` | `flowguard_decision`      | Native decision commands: they execute the canonical decision tool and rails directly, without a model turn                                                                            |
| `/abort`                                                       | `flowguard_abort_session` | Tool name disambiguates `abort` from `serve`/`run`                                                                                                                                     |
| `/review-decision` (compatibility)                             | `flowguard_decision`      | Native verdict-routing surface kept for scripts; the product variants above are the recommended interface                                                                              |
| `/recover-capacity`                                            | native review-assurance   | Explicitly releases a proven terminal reviewer capacity lock; not a model tool and not an automatic unlock                                                                             |
| `/end-governance`                                              | native activation         | Ends opt-in governance after safe closure; distinct from `/finish` and `/abort`                                                                                                        |
| `/debug-export`                                                | native diagnostics        | Bounded diagnostic snapshot for the current session and its verified reviewer descendants; works before ACTIVE governance, writes files and never authorizes or repairs                |
| `/diagnostics`                                                 | native diagnostics        | Read-only Session Explorer, review subject/findings, bounded file-log tail and notification-capability views; never evidence, approval or a decision control                           |
| `/choose-workflow`                                             | TUI/Desktop companion     | Opens the optional native workflow chooser or review-decision dialog over the canonical Next Action projection; cancel/stale state executes nothing                                    |
| `/validate`                                                    | `flowguard_run_check`     | Explicit baseline validation through the same evidence path as automatic validation                                                                                                    |
| `/check`                                                       | native scoped command     | Runs the canonical verification/review turn under the build agent, then clears scope and restores the prior agent; not a VALIDATE alias                                                |
| `/why`, `/finish`                                              | `flowguard_status`        | Readiness and blocker views supply fixed status arguments                                                                                                                              |
| `/help`, `/commands`, `/commands --all`                        | `flowguard_help`          | Contextual help and command-list views supply fixed help arguments                                                                                                                     |

The decision commands above execute `flowguard_decision` natively without a model
turn. A model-initiated `flowguard_decision` call is not the user's command. The
frozen policy decides admissibility: where it requires a human gate decision, only
an explicit native `host_command` operation is accepted and a model call is refused
with `HUMAN_DECISION_REQUIRED`; where it permits automation, a model decision is
recorded as `autonomous`. The refusal's `agentInstruction` names the command the
user must run — `/override-approve` when the independent review is exhausted.
`host_command` records the channel, not verified human origin.

All other commands map directly after replacing command hyphens with underscores
(`/plan` → `flowguard_plan`, `/architecture` → `flowguard_architecture`).

### Interactive vs Non-Interactive Execution

- Interactive chat sessions may ask one precise follow-up question when required inputs are missing.
- Non-interactive/headless execution (`flowguard run`, `flowguard serve`, host CLI/API automation) does not rely on follow-up questions.
- `npx --package ./flowguard-core-{version}.tgz flowguard run --host <host>` selects only the host execution process. Governance authority remains in FlowGuard MCP tools, hooks, state, policy, audit, and validated review evidence.
- `flowguard serve` currently has verified native support only for OpenCode. Claude Code and Codex serve attempts fail closed with `HOST_SERVE_UNSUPPORTED`.
- In headless mode, missing safety-critical input returns `BLOCKED` with required values and recovery guidance.

## Flows

After `/start`, the session starts in the **READY** phase. Three standalone flows are available:

| Flow             | Command         | Phases                                                                                                                                        | Purpose                                            |
| ---------------- | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| **Development**  | `/task`         | READY → TICKET → PLAN → PLAN_REVIEW → VALIDATION → IMPLEMENTATION → IMPL_VALIDATION → IMPL_REVIEW → EVIDENCE_REVIEW → EXPORT_READY → COMPLETE | Full development lifecycle                         |
| **Architecture** | `/architecture` | READY → ARCHITECTURE → ARCH_REVIEW → ARCH_COMPLETE                                                                                            | Create an Architecture Decision Record (ADR)       |
| **Peer review**  | `/review`       | READY → PEER_REVIEW → PEER_REVIEW_COMPLETE                                                                                                    | Review a foreign PR, branch, commit, diff, or text |

## Product Commands

Product commands are the recommended human surface. They invoke canonical FlowGuard tools; runtime enforcement remains in the canonical command policy, the workflow directive, or the target tool's fail-closed checks.

| Product command     | Canonical target                     | Tool binding             | Description                                                                                                                                                                                      |
| ------------------- | ------------------------------------ | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/start`            | `/start` native activation           | — (native command)       | Activate or resume governance for this root: serialize preflight/preparation/activation, audit the commit, then report; ACTIVE repeats reuse the bound state; optional argument: one policy mode |
| `/task`             | `/ticket`                            | `flowguard_ticket`       | Capture a governed task                                                                                                                                                                          |
| `/plan`             | `/plan`                              | `flowguard_plan`         | Generate or revise the implementation plan                                                                                                                                                       |
| `/approve`          | `/review-decision approve`           | `flowguard_decision`     | Approve a reviewer-accepted gate                                                                                                                                                                 |
| `/override-approve` | `/override-approve`                  | `flowguard_decision`     | Accept an exhausted review gate with a recorded governance override                                                                                                                              |
| `/request-changes`  | `/review-decision changes_requested` | `flowguard_decision`     | Request changes at the current review gate                                                                                                                                                       |
| `/reject`           | `/review-decision reject`            | `flowguard_decision`     | End the governed workflow at the terminal REJECTED position                                                                                                                                      |
| `/implement`        | `/implement`                         | `flowguard_implement`    | Execute the approved plan                                                                                                                                                                        |
| `/check`            | `/check`                             | native scoped command    | Explicit ACTIVE-root operation; runs the canonical check/review prompt, waits, clears scope and restores the prior agent. Individual tools retain their own phase/evidence guards                |
| `/export`           | `/export`                            | `flowguard_export`       | Materialize the required verifiable export and complete the workflow                                                                                                                             |
| `/status`           | `/status`                            | `flowguard_status`       | Show current phase, directive, and evidence                                                                                                                                                      |
| `/why`              | `/status --why-blocked`              | `flowguard_status`       | Explain the current blocker                                                                                                                                                                      |
| `/review`           | `/review`                            | `flowguard_review`       | Run the peer review flow for a foreign target                                                                                                                                                    |
| `/architecture`     | `/architecture`                      | `flowguard_architecture` | Create an ADR                                                                                                                                                                                    |

Compatibility surfaces such as `/hydrate`, `/ticket`, `/validate`, `/check`,
`/review-decision`, and `/continue` remain invocable for scripts, CI, and manual
recovery, but they are never recommended by the runtime directive and are not
part of the happy path. The runtime directive resolved from persisted state is
the single authority for what to do next.

Here "compatibility" is a presentation visibility classification, not permission
to bypass current contracts. `/check` is an independent native operation, not a
machine-command alias for `/validate`; `/continue` only returns guidance.

## Diagnose

Use these read-only commands to understand the active session before taking the next action.

### /status

Read-only orientation surface for the current session.

Use `/status` to inspect where the workflow is, what is allowed, and what happens next.
It does not mutate state and is safe to call at any time.

The structured `allowedCommands` list reports **phase admissibility only** from
the machine's command/phase registry. It does not evaluate command prerequisites
or authorize execution. For example, `IMPLEMENTATION` can list `/implement`
while an open mutation episode makes `directive.kind: "blocked"`,
`directive.commands: []`, `readiness: "BLOCKED"` and `/why` report
`MUTATION_EPISODE_UNRESOLVED`. Use the directive, blocker and conclusion for
current action/recovery guidance. Explanation/diagnostic rendering labels this
list "Commands allowed by phase (prerequisites still apply)"; it is not an
unconditional next-action recommendation.

When a session exists, full `/status` responses include `discoveryHealth`. Valid discovery artifacts return an available advisory projection; missing, corrupt, schema-invalid, or unreadable discovery artifacts return `status: "unavailable"` with a deterministic `reason`, `recovery`, and `notVerified` guidance. Status never recreates discovery artifacts, hides corrupt data behind fake healthy defaults, or weakens discovery schema validation. Agents must mark discovery-dependent claims `NOT_VERIFIED` until `/hydrate` or the listed recovery step restores valid discovery evidence.

Full `/status` responses include `implementationGuidance` when a session exists. This is a compact, runtime-only, advisory projection from `DiscoveryResult` and `SessionState` that can list relevant files, modules, surfaces, tests, contracts, and risk hotspots with confidence and evidence provenance. It is not persisted, is not a second plan/ticket/risk authority, and never overrides phase gates, policy gates, review obligations, validation requirements, or the approved plan. Missing or degraded discovery is surfaced with `NOT_VERIFIED` wording and capped confidence instead of fake certainty.

Discovery code-surface data may include bounded semantic extraction for common TypeScript/JavaScript and Java Spring patterns such as route handlers, controllers, auth guards, data-access boundaries, and test targets. These signals remain advisory `DiscoveryResult.codeSurfaces` evidence with confidence and locations; unsupported frameworks degrade to heuristic-only behavior rather than invented architecture truth.

Full `/status` responses also include `discoveryDrift` when a session exists. This is a bounded, read-only, advisory projection from `checkDiscoveryDrift()` with explicit statuses: `clean`, `drifted`, `missing_discovery`, `unavailable`, `timeout`, or `not_checked`. Drift status does not overwrite discovery artifacts, does not rehydrate, and is not an approval or denial authority. `discoveryHealth.ageWarning` only indicates stale collection time; `discoveryDrift.status` indicates whether a stable digest comparison found actual repository drift. Drift timeouts bound the status response, but underlying discovery work may continue if the existing discovery path cannot be aborted.

Optional focused views:

- `/status --why-blocked` — blocker analysis from evaluator/completeness truth
- `/status --evidence` — slot-by-slot evidence detail
- `/status --context` — actor/policy/archive context projection
- `/status --readiness` — compact operational readiness projection

When multiple flags are provided simultaneously, flag precedence is deterministic: `--finish` > `--why-blocked` > `--evidence` > `--context` > `--readiness`. Only the highest-precedence matching flag is applied.

`/status` maps internally to `flowguard_status`.

### /finish

Read-only readiness overview rendered before `/export`, PR, or archive decisions.

`/finish` is a **status aggregator, not an approval, merge, or archive-finalization command**. It never approves anything, never consumes review obligations, never writes state, and never triggers `/export`. It only reports and recommends; the user decides.

It composes existing authorities (the readiness projection, evidence completeness, and the canonical next action) and renders a Finish Card:

- `overallStatus` — one of `READY`, `READY_WITH_WARNINGS`, `BLOCKED`, or `NOT_VERIFIED`. Missing or failed required evidence is reported as `NOT_VERIFIED`, never as a pass. `BLOCKED` takes precedence over `NOT_VERIFIED`.
- `readiness`, `evidence`, `warnings` — the underlying projection results, unmodified.
- `nextAction` — the canonical next action.
- `actionGuidance` — non-normative labels (`recommended` / `not_recommended` / `not_verified`) for candidate actions (create PR, export evidence, keep branch). These are presentation labels only; they are **not** command-policy decisions and must not be consumed for enforcement.
- `exitOptions` — user-owned exit choices such as `abandon`, which are never rendered as forbidden.

Difference from `/status --readiness`: `/status --readiness` returns the compact readiness projection; `/finish` additionally derives the single `overallStatus`, the non-normative action guidance, and the exit options as a curated pre-export card. Fail-closed enforcement remains with `/export` and the existing gates — `/finish` reports a blocker, it does not enforce one.

Available in any governed phase, including terminal phases (`COMPLETE`, `ARCH_COMPLETE`, `PEER_REVIEW_COMPLETE`). If governance is verifiably inactive, recommend explicit `/start` without automatically invoking it. Missing, damaged or unavailable bound authority remains blocked; `/finish` never recreates it.

`/finish` maps internally to `flowguard_status` with `{ finish: true }`.

### /help

Read-only, context-sensitive FlowGuard guidance. `/help` shows the current phase,
one recommended next action, and a compact list of relevant commands. Use
`/help <command>` for command details; use `--verbose` only when phase IDs,
preflight reasons, or canonical aliases are needed.

### /commands

Read-only command listing for the current session. `/commands` shows currently
relevant commands. `/commands --all` shows the complete public command
reference, including native-only, optional TUI, optional Desktop and visible
compatibility invocations. Desktop entries are documentation only; without a
trusted host capability snapshot they remain `not_verified`.

## Daily Workflow

These commands drive a normal governed task. All governance assertions, audit
records, and reason codes use canonical command names.

### /hydrate

Reload an already authorized FlowGuard session. Direct `/hydrate` does not
activate OpenCode governance: only explicit `/start` or an authorized
`StartGovernance` request does. Missing or damaged activation/session authority
must not be recreated through hydrate or a repeated Start.

Without arguments it retains the existing workflow; an explicit
`claimedTaskClass` argument can record the existing raise-only escalation for a
nonterminal session. Terminal reload is read-only. Neither `/hydrate` nor
repeating `/start` in an ACTIVE binding restarts it. New work requires a distinct
host session and explicit activation; implementation-evidence recovery also
requires an independently prepared trustworthy pre-change worktree.

**Internal Start preparation creates** (not a direct hydrate activation path):

- Session state in workspace registry
- Discovery results (repository metadata, stack, topology)
- Profile resolution

**Preparation arguments:** `policyMode` (optional): `solo`, `team`, `team-ci`, or `regulated`.
When omitted, reads `flowguard.json` → `policy.defaultMode`, then falls back to `team` (human-gated).

If `FLOWGUARD_POLICY_PATH` is set, internal hydration enforces the central `minimumMode` from that
file. Explicit weaker modes are blocked; repo/default weaker modes are elevated with visible
resolution evidence.

`team-ci` semantics:

- In CI context: effective mode = `team-ci` (auto-approve at user gates)
- Without CI context: degrades to `team` (human-gated), reason `ci_context_missing`
  **Fresh authorized preparation starts at:** READY. Existing bindings retain their phase and frozen policy.

### /ticket

Record the task description. Starts the development flow from READY or updates the task in TICKET phase. Compatibility surface: use the product command `/task` in normal work.

**Allowed in:** READY, TICKET
**Arguments:**

- `text` (optional): The complete task/ticket content. Mutually exclusive with `ticketSource`.
- `ticketSource` (optional): `{ kind: "repository_file", path }` — the runtime reads the repository
  file itself, requires the realpath-resolved target to stay inside the worktree, and binds its
  content digest. Mutually exclusive with `text`.
- `inputOrigin` (optional): Where the text came from — `manual_text` (typed by user), `external_reference` (extracted from URL/tracker), or `mixed` (both)
- `references` (optional): Array of external references with audit provenance. Each reference has:
  - `ref` (required): URL, ticket ID, or reference string
  - `type` (optional): `ticket` (Jira/ADOS), `issue` (GitHub/GitLab), `pr`, `branch`, `commit`, `url`, `doc` (Confluence/spec), `other`
  - `title` (optional): Extracted title from the reference
  - `source` (optional): Platform — `jira`, `ados`, `github`, `gitlab`, `confluence`, etc.
  - `extractedAt` (optional): ISO timestamp — only set when content was actually extracted

Exactly one content source must be provided: `text` and `ticketSource` together are rejected with
`TICKET_SOURCE_CONFLICT`, neither is rejected as `EMPTY_TICKET`, and a bare file path, URL or issue
ID passed as `text` is rejected with `TICKET_REFERENCE_WITHOUT_CONTENT`.

A `ticketSource` already binds the content to a worktree file, so an explicit
non-workspace `inputOrigin` alongside it is rejected with
`TICKET_SOURCE_ORIGIN_CONFLICT`; the runtime derives the origin as `workspace`.

**External import contract (read-side):** the agent adopts title, description and — only when the
FIELD NAME explicitly denotes a risk class (`Risk`, `Risk Class`, `Risikoklasse`) with an exact
`TRIVIAL` / `STANDARD` / `HIGH-RISK` value — that field as its own canonical `Risk: <CLASS>` line.
The description is never rewritten; a pre-existing different `Risk:` line stays and the parser
applies the higher floor. `Priority`, `Severity`, `Impact`, `Business Criticality`,
`Production Relevance` and similar fields are never interpreted as a risk class. If the extracted
provider content shows an explicit risk field that cannot be read/verified, `flowguard_ticket` is
not called. Comments, attachments and provider state are not part of this contract; provider
adapters, configured field mappings and freshness/change detection are future integration work.

**Examples:**

- `/ticket Fix the auth bug in login.ts`
- `/ticket https://jira.example.com/browse/PROJ-123` — agent fetches Jira and adopts the content it can read (title, description, and an explicitly named risk field if present); the URL stays as the reference
- `/ticket PROJ-123 Fix login redirect` — mixed: manual text + ticket ID

**Derived artifacts:** On successful state persistence, FlowGuard materializes append-only evidence artifacts:

- `artifacts/ticket.v{n}.md` (human-readable)
- `artifacts/ticket.v{n}.json` (machine-verifiable metadata)

### /plan

Generate an implementation plan with mandatory independent subagent review.

1. LLM generates plan text
2. `flowguard-reviewer` reviews the plan
3. Plan refined until independent review convergence
4. Advances to PLAN_REVIEW

**Allowed in:** TICKET, PLAN

When `/plan` advances to PLAN_REVIEW, the Plan Review Card footer renders the available decision commands as explanatory bullets:

- `/approve` — approve the plan if it is complete and acceptable
- `/request-changes` — send the plan back for revision
- `/reject` — stop this task

**Derived artifacts:** Every recorded plan revision is materialized as append-only evidence artifacts:

- `artifacts/plan.v{n}.md` (human-readable)
- `artifacts/plan.v{n}.json` (machine-verifiable metadata)

FlowGuard fail-closes governance commands when required ticket/plan artifacts are missing, malformed, or digest/hash-inconsistent with current ticket/plan evidence.

### /review-decision

Record a human verdict at a User Gate (PLAN_REVIEW, EVIDENCE_REVIEW, or ARCH_REVIEW).
Compatibility surface: the product commands are `/approve`, `/override-approve`,
`/request-changes`, and `/reject`.
The slash command name `review-decision` differs from the tool name; the tool is
registered as `flowguard_decision`.

**Allowed in:** PLAN_REVIEW, EVIDENCE_REVIEW, ARCH_REVIEW

**Verdicts:**

- `approve` → advance a reviewer-accepted gate
- `approve_with_governance_override` → accept an exhausted review gate; legal only when the directive requires the override intent
- `changes_requested` → return to previous phase for revision
- `reject` → terminal `REJECTED`; the reviewed evidence and decision remain available for audit

The decision is durable immediately. At `PLAN_REVIEW`, `approve` advances to
`VALIDATION` and runs the active checks in-flow; when they pass, the session
advances to `IMPLEMENTATION` before the command returns. The closed plan gate is
not approvable again: a repeated decision is rejected with
`COMMAND_NOT_ALLOWED`. Use `/status` to confirm the recorded decision and current
phase instead of retrying the decision.

The verdict must match the gate type derived from persisted state: a plain
`approve` at an exhausted gate is blocked with `GOVERNANCE_OVERRIDE_REQUIRED`,
and a governance override at a reviewer-accepted gate is blocked with
`GOVERNANCE_OVERRIDE_NOT_REQUIRED`. Override bindings are hardened to exact
reviewed-subject equality. Native `/approve` and `/override-approve` bind the
exact operation to the current state, policy, worktree and activation generation;
no decision permission is cached for a later model call.

**Four-eyes (regulated mode):** `approve` requires reviewer identity different
from session initiator, and both identities must be known. Same-actor approve
returns BLOCKED `FOUR_EYES_ACTOR_MATCH`. (Related regulated-mode blockers when
identities are missing or unknown: `DECISION_IDENTITY_REQUIRED`,
`REGULATED_ACTOR_UNKNOWN`.)

**Actor assurance gate (any mode with `policy.minimumActorAssuranceForApproval`
set above the default `best_effort`):** the approver's resolved assurance tier
must be `>=` the configured minimum. Insufficient assurance returns BLOCKED
`ACTOR_ASSURANCE_INSUFFICIENT`. If `policy.identityProviderMode = required` and
the approver cannot be IdP-verified, returns BLOCKED `ACTOR_IDP_MODE_REQUIRED`.
See `docs/policies.md` "Actor Identity & Assurance" for configuration.

Every successful `/review-decision` emits a decision receipt in the audit trail
(`decision:DEC-xxx`). Archive Layout v2 writes the raw companion projection as
`audit/decision-receipts.v1.json`.

### /implement

Execute the implementation plan.

1. LLM implements using OpenCode tools
2. Changed files recorded via git
3. Independent implementation review loop (`IMPLEMENTATION` → `IMPL_REVIEW` →
   `REVIEW_MET` convergence; bounded by `reviewBudget.implementation`)
4. Advances to EVIDENCE_REVIEW

**Allowed in:** IMPLEMENTATION

The convergence event fired by the machine is `REVIEW_MET`; the reviewer
subagent's loop verdict is `accept` / `changes_requested` (the human
EVIDENCE_REVIEW gate separately uses `approve` / `changes_requested` / `reject`).
See `docs/phases.md#review-loop` for the loop semantics.

### /resolve-implementation-challenge

Record advisory `NOT_VERIFIED` evidence that a prior implementation challenge was addressed.

**Allowed in:** IMPL_REVIEW

Provide the challenge ID from the prior implementation review and one or more passing
post-implementation validation attempt IDs for the current implementation digest. This
does not accept the review, resolve the challenge by itself, or bypass EVIDENCE_REVIEW.

### /export

Materialize the required verifiable export and complete the ticket flow. This is
a canonical workflow command (tool binding `flowguard_export`), not an archive
alias: the session advances to COMPLETE only after the export rail materializes
a verifiable package and persists completion evidence.

**Allowed in:** EXPORT_READY

On success the workflow reaches COMPLETE. If the tool is blocked or fails, the
session remains in EXPORT_READY and must not be described as complete.

## Advanced

### Workflow Commands (Advanced/Canonical)

Use these specialized workflow surfaces for governance overrides, recovery of
unobservable host mutations, architecture work, or standalone peer review.

### /override-approve

Accept an exhausted review gate with an explicit, recorded governance override.

**Allowed in:** PLAN_REVIEW, EVIDENCE_REVIEW, ARCH_REVIEW — only when the independent
review exhausted its authorized budget without reviewer acceptance.

The override binds only the exact reviewed subject digest. A plain `/approve` at an
exhausted gate is blocked with `GOVERNANCE_OVERRIDE_REQUIRED`; a reviewer-accepted
revision uses `/approve` instead.

A revision submitted with the final verdict is not adopted and is never current.
Use `/request-changes` to start a fresh review cycle and resubmit that revision
for independent review. `/override-approve` requires a non-empty rationale and
accepts only the independently reviewed digest shown in the card.

### /reconcile-mutation-episode

For a regular failed OpenCode `edit`, first retry `/implement`: the runtime can
observe the exact stored error and close the authorized episode without a
restart. This automatic error path is admitted only for `edit`; an interrupted
cleanup part is never a regular completion proof.

Resolve a host mutation episode whose outcome can never be observed (the host process
died between the Before- and After-hook). Appends an append-only resolution record
(`reconciled_after_unknown_outcome`, basis `worktree_recapture`).

After resolution, **all** prior implementation, validation, and review evidence is
unreliable: re-apply the work, record it with `/implement`, re-run the checks, and
submit a fresh review. Never use this command for a host call with a known outcome.

**Allowed in:** any phase with an unresolved `dispatch_authorized` host mutation episode.

The original runtime holder must be provably dead and a later lease generation
must fence it before unknown-outcome resolution is permitted. Reloading a plugin,
changing a runtime ID, or an old heartbeat does not establish that authority.
Stop outstanding shell/background writers separately: tool completion and lease
fencing do not attest process-tree quiescence.

`flowguard_status({ whyBlocked: true })` projects open identities under
`whyBlocked.mutationEpisodes` (full status: `mutationEpisodes`). While they block
implementation, `nextResolvableCommand: null` means no unconditional progress
recommendation can be derived from persisted state; the conditional retry above
remains available. Status itself performs no host reconciliation or writes.

### /architecture

Create or revise an Architecture Decision Record (ADR).

Two modes:

- **Mode A (submit ADR):** Provide `title`, `adrText`. ADR ID is auto-generated (`ADR-001`, `ADR-002`, ...). Records ADR and starts the **independent subagent review loop**. A referenced task file (e.g. `ADR_TICKET.md`) is read by the agent as context; the ADR text is passed explicitly as `adrText`. Unlike `/task`, `/architecture` has no reference-adoption contract and no `--file`/`--ref` flags — the ADR itself is never adopted from a file by the runtime.
- **Mode B (ADR review):** Provide `reviewVerdict` plus `reviewFindings` from the `flowguard-reviewer` subagent. On convergence, advances to ARCH_REVIEW.

ADR must include `## Context`, `## Decision`, and `## Consequences` sections (MADR format).

On approval (`ARCH_COMPLETE`), FlowGuard writes the MADR artifact with its own metadata envelope: `FlowGuard Decision Status` records the FlowGuard decision, and `Reviewed ADR digest` identifies the exact ADR text that was independently reviewed. The submitted `adrText` is embedded byte-identically — including any `## Status` section or `- Status:` line it carries — and is never rewritten; the envelope is FlowGuard metadata, not ADR content.

ADR review is **subagent-driven by default** in solo, team, and regulated profiles, parity with `/plan` and `/implement`. The plugin invokes the reviewer deterministically; manual self-review is rejected in strict mode (fail-closed). The reviewer applies ADR-specific criteria (Context completeness, Decision concreteness, Consequences honesty, MADR structure) defined in the `flowguard-reviewer` agent body.

**Allowed in:** READY (starts flow), ARCHITECTURE (revise after changes_requested)

### /review

Start the peer review flow: review a foreign PR, branch, commit, diff, or text and produce findings for another developer. This flow never mutates the reviewed target and has no approval gate; `changes_requested` is a valid review outcome, not an instruction for FlowGuard to change the foreign work. Supports content-aware review (PR, branch, URL, text) with subagent-attested findings and an obligation-bound lifecycle.

**Allowed in:** READY
**Arguments (all optional):**

- `text` (optional): Direct text blob to review.
- `prNumber` (optional): GitHub PR number — loads PR diff via `gh` CLI.
- `branch` (optional): Git branch name. FlowGuard resolves and freezes the local or remote branch at exact base/head commits, then loads the canonical diff. No remote is required when both refs exist locally.
- `url` (optional): URL content to review.
- `inputOrigin` (optional): Where the content originated — `pr`, `branch`, `external_reference`, `mixed`, `manual_text`, etc.
- `references` (optional): Array of external references with audit provenance. Same structure as `/ticket` references with types like `pr`, `branch`, `commit`, etc.
- `reviewFindings` (optional): Complete `ReviewFindings` object from `flowguard-reviewer` subagent. Required when content-aware fields are provided.

**Examples:**

- `/review` — plain peer review report (no external content)
- `/review prNumber=42` — content-aware review with PR diff (blocked, agent invokes subagent)
- `/review prNumber=42 reviewFindings=<ReviewFindings>` — submit subagent findings

**Produces:**

- `requiredReviewAttestation` (blocked response with obligation UUID — content-aware only)
- `reviewCard` (markdown, display verbatim)
- `peerReviewCoverage` (target resolved/frozen, repository identity, base/head SHA, changed-path count, objectives covered/total, review assurance, missing verification)
- Validation summary
- Findings
- External references (if provided)
- `flowguard-review-report.v1` artifact

## Recovery

Use these commands only for an explicit recovery action or a terminal operation.

### /validate

Run validation checks against the approved plan. This is a compatibility surface:
FlowGuard records validation automatically when the phase is entered, and
`/validate` remains available to execute and record baseline results explicitly.

**Allowed in:** VALIDATION
**Checks:** Derived from `verificationCandidates` (refer to `docs/configuration.md#profileactivechecks`)
**ALL_PASSED** → advance to IMPLEMENTATION

When `flowguard_run_check` executes, a failed or timed-out check includes an advisory `derivedRepairGuidance` projection parsed from stdout/stderr. Guidance is bounded (excerpts, locations, categories) and labelled `NOT_VERIFIED`. It never determines pass/fail — the `exitCode`, `passed`, `timedOut`, and `outputDigest` remain the authoritative execution evidence. Unknown or unparseable failures return `status: "unavailable"` without fabricated advice. Passing checks surface no repair guidance. Guidance is persisted only so `/status` can surface it later; raw subprocess output is never persisted.

### /continue

Read-only routing surface. It reports the canonical next action without executing
checks, reviews or transitions. It does not call the historical asynchronous rail.

- At READY: blocks with `CONTINUE_AMBIGUOUS` until a flow is selected.
- At user gates: reports the decision context and canonical gate commands; it never decides.
- At terminal phases: reports terminal orientation without modifying evidence.
- At work phases: reports phase/reviewer continuation guidance without executing it.

### /check

Native scoped command, not a direct `flowguard_run_check` or VALIDATE alias.
The callback requires a verified ACTIVE root session; catalogue/help eligibility
does not grant that authority, and delegated children cannot invoke it for the root.

For one explicit invocation it installs the check scope, switches to the build
agent when needed, submits the canonical verification/review prompt, waits for
idle, then clears scope and attempts to restore the previous agent, including on
turn failure. Restoration errors are surfaced as warnings after scope cleanup.
The individual verification/review tools retain their current phase, evidence,
policy and independent-review guards. This is not automatic human approval.

### /abort

Emergency session termination. The explicit `ABORT` topology event transitions
every non-terminal phase to the terminal `ABORTED` position and records
`error.code = 'ABORTED'`. It is irreversible. Aborting from any terminal phase
(`COMPLETE`, `ARCH_COMPLETE`, `PEER_REVIEW_COMPLETE`, `REJECTED`, or `ABORTED`) is
an idempotent no-op that preserves state. Aborted sessions remain identifiable
post-mortem via both `phase === 'ABORTED'` and `state.error.code === 'ABORTED'`.

## Operational Tools

These tools operate on session artifacts but don't drive workflow.

### `/recover-capacity` — Release reviewer capacity lock

Native review-assurance operator command. It releases only a **proven terminal**
reviewer capacity lock: the exact blocked obligation, stale attempt and
`outcome_unknown` dispatch must match the reviewed lineage. An unknown outcome is
never treated as a safe unlock. The obligation remains blocked for a new explicit
review command.

This is not a model tool, not an automatic unlock and not a decision. It does not
change workflow authority; see [independent review](./independent-review.md) and
[configuration](./configuration.md) for the underlying lifecycle.

### `/end-governance` — End opt-in governance

Native activation operator command. It commits `ACTIVE → ENDING → INACTIVE`
under one decision after safe closure: terminal workflow, no live
reviewer/mutation execution, no capacity lock and reconciled audit.
`governance:ended` is appended separately and retried idempotently.

`/end-governance` is distinct from `/finish` and `/abort`; it does not delete
session state or audit history. It is unavailable while closure prerequisites are
unmet. The command channel records `host_command` and does not prove a verified
human.

### flowguard_status

Read-only status tool used by `/status` and other slash commands to inspect
session state. Exported as a top-level OpenCode tool — operators and scripts
may invoke it directly with the same fail-closed semantics as `/status`.

In addition to phase and evidence summary, status now surfaces:

- `detectedStack` — compact stack evidence derived from discovery
- `verificationCandidates` — advisory, evidence-backed verification command candidates
- `reviewFeedback` — focused, read-only feedback from one exact bound,
  unconsumed `changes_requested` review. Call
  `flowguard_status({ reviewFeedback: true })`; reviewer-authored text is
  untrusted data and the projection never accepts or consumes findings.

`verificationCandidates` are discovery-derived planning outputs; they are not
executed during discovery. VALIDATION automatically executes the session's
effective `activeChecks` (the unique candidate kinds unless
`config.profile.activeChecks` overrides them).

### /archive

Archive a terminal session as a `.tar.gz` file with integrity verification.

**Eligible phases:** `COMPLETE`, `ARCH_COMPLETE`, `PEER_REVIEW_COMPLETE`, and
`REJECTED`. Active phases block with `COMMAND_NOT_ALLOWED`; aborted sessions
(`error.code === 'ABORTED'`) are preserved but block and are not exportable as
a verifiable audit package. See [Archive](./archive.md).

**Creates:**

- `{workspace}/sessions/archive/{sessionId}.tar.gz`
- `{sessionId}.tar.gz.sha256`

Regulated clean completion stores its mandatory raw-evidence package separately
as `regulated-{sessionId}.tar.gz`; the `/export` completion package is stored as
`export-{sessionId}.tar.gz`. Later sharing exports cannot overwrite either.

- `archive-manifest.json`
- `audit/decision-receipts.v1.json`
- `reports/review-report.json` (when review report exists)

Archive Layout v2 defaults to a redacted sharing archive (`basic`,
`includeRaw=false`). It reports `not_verifiable` because canonical state and the
audit chain are intentionally omitted. A confidential raw export requires
`archive.redaction.allowRawExport=true` and `redactionMode=none, includeRaw=true`;
it records `rawIncluded: true` with the `raw_audit_evidence_export` risk flag and
is eligible for `verifyArchive()`.

External references recorded via `/ticket` remain raw in the canonical
`state/session-state.json` and `reports/review-report.json` of a raw-evidence
archive. Redacted sharing archives contain only their redacted projections.

**Verification:** `verifyArchive()` (defined in
`src/adapters/workspace/archive-verify-chain.ts`) validates integrity. Possible
finding codes are enumerated in `docs/archive.md#finding-codes`
and the source enum `ArchiveFindingCodeSchema` in `src/archive/types.ts`
(lowercase codes such as `missing_manifest`, `file_digest_mismatch`,
`audit_chain_invalid`, `timestamp_unanchored`, `tsa_verification_failed`, plus
per-artifact binding codes).

**Regulated mode:** In regulated mode, clean completion
(`EVIDENCE_REVIEW → APPROVE → EXPORT_READY → EXPORT_MATERIALIZED → COMPLETE`)
requires `/export` to materialize and persist the completion export evidence and
then binds synchronous archive creation + verification to the completed session.
Approval at `EVIDENCE_REVIEW` stops at `EXPORT_READY`; it does not trigger
completion or the regulated archive lifecycle. The `regulatedArchiveStatus`
field on session state tracks the lifecycle
(`pending` → `created` → `verified` or `failed`). Checksum sidecar failure is fatal in regulated mode. Manual redacted sharing exports use `not_verifiable`, never `failed`, when raw evidence was intentionally excluded.

**Note:** This is an operational export action. The original session is preserved.

### `flowguard doctor` — Installation and readiness diagnostics

Verifies the selected host/scope installation without mutating it. The report
keeps installation/configuration checks separate from the host registration,
capability, and trust projection; installed files never prove native plugin
load or governance activation.

```bash
npx --package ./flowguard-core-{version}.tgz flowguard doctor --host opencode --install-scope repo
npx --package ./flowguard-core-{version}.tgz flowguard doctor --host claude-code --install-scope repo --strict
npx --package ./flowguard-core-{version}.tgz flowguard doctor --host codex --install-scope repo --strict
```

Default `doctor` exits `0` for `HEALTHY` or `HEALTHY_WITH_WARNINGS` and non-zero
for `NOT_VERIFIED` or actionable failures. `--strict` is a CI exit criterion,
not a new status: it fails on installation/configuration warnings while
operational runtime/trust warnings remain explicitly `NOT_VERIFIED`.

### `flowguard inspect` — Session Compliance Reporting

Read-only CLI command that surfaces existing audit and compliance data without mutation.

Single-session inspection reads the validated session state and audit trail
without rewriting either. It reports current-plan-bound baseline attempts and
current-implementation-bound post-implementation attempts separately from
successful explicit `flowguard_run_check` calls and valid machine transitions.
An outcome such as `ALL_PASSED`, `CHECK_FAILED` or `CHECK_ERRORED` alone does not
prove command execution or identify it as automatic. Blocked attempts do not
count as command results; missing evidence for either reached validation phase
is `NOT_VERIFIED`. Canonical no-command policy exceptions are named explicitly
as progression permission, not execution proof. Audit-only library callers can
report successful explicit calls, but cannot infer commands from outcomes.

**Usage:**

```bash
npx --package ./flowguard-core-{version}.tgz flowguard inspect                      # List all sessions in the workspace
npx --package ./flowguard-core-{version}.tgz flowguard inspect --session <id>       # Full compliance report for one session
npx --package ./flowguard-core-{version}.tgz flowguard inspect --session <id> --json # ComplianceSummary as JSON
npx --package ./flowguard-core-{version}.tgz flowguard inspect --upgrade-check      # Read-only pre-upgrade preflight; exits 1 when the workspace is not upgrade-ready, not a git worktree, or not initialized
npx --package ./flowguard-core-{version}.tgz flowguard inspect --upgrade-check --json # Upgrade preflight report as JSON
npx --package ./flowguard-core-{version}.tgz flowguard inspect --rollback-preflight --host opencode --install-scope repo --target-tarball <flowguard-core-*.tgz> --checksums-file <checksums.sha256> # Read-only rollback compatibility/policy preflight
npx --package ./flowguard-core-{version}.tgz flowguard inspect --rollback-preflight --host opencode --install-scope repo --target-tarball <flowguard-core-*.tgz> --checksums-file <checksums.sha256> --json # Structured rollback preflight report
npx --package ./flowguard-core-{version}.tgz flowguard inspect --session <id> --iso27001-mapping <file> # ISO/IEC 27001:2022 evidence-to-control companion report (Markdown; opt-in)
npx --package ./flowguard-core-{version}.tgz flowguard inspect --session <id> --iso27001-mapping <file> --json --output <file> # JSON companion report, written once
```

**Modes:**

| Mode                     | Output                                                                                                                                                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| List (no args)           | Session ID, event count, phase progression, last event age                                                                                                                                                                 |
| Single session           | Check-by-check pass/fail with statistics and chain integrity                                                                                                                                                               |
| `--json`                 | Direct `ComplianceSummary` object from `src/audit/summary.ts`                                                                                                                                                              |
| `--upgrade-check`        | Workspace-scoped hard-cut preflight (blockers and warnings); requires a resolvable, initialized workspace                                                                                                                  |
| `--upgrade-check --json` | Structured preflight report for automation                                                                                                                                                                                 |
| `--rollback-preflight`   | Verifies the target tarball against its own checksum-manifest entry, checks current configuration compatibility with the target artifact schema, and resolves effective policy with the target runtime resolver; read-only |
| `--iso27001-mapping`     | Read-only evidence-to-control projection over the verified completion export (see [ISO/IEC 27001 mapping](./iso27001-evidence-mapping.md)); exits 2 when the package is missing or unverifiable                            |

The `--upgrade-check` mode is part of the operator recovery path in
[Upgrade and Rollback](./upgrade-rollback.md) (section "Operator recovery for
incompatible persisted state"); a release that predates the flag does not
support it.

The `--rollback-preflight` mode requires explicit `--host`, `--install-scope`,
and `--target-tarball`; `--checksums-file` defaults to `checksums.sha256` next
to the target tarball. It is read-only and fails closed on missing, malformed,
duplicate, or mismatched manifest entries, schema incompatibility, or an
unavailable target runtime resolver. See
[Upgrade and Rollback](./upgrade-rollback.md) for the documented rollback
sequence.

**Data sources (delegated, no duplicate logic):**

- `src/audit/summary.ts:generateComplianceSummary()` — 6 compliance checks
- `src/audit/query.ts` — session discovery, event filtering, statistics
- `src/audit/integrity.ts:verifyChain()` — hash chain verification
- `src/adapters/persistence-audit.ts:readAuditTrail()` — JSONL audit trail loading

**Fail-closed behavior:**

| Scenario           | Output                                                |
| ------------------ | ----------------------------------------------------- |
| No workspace found | `No FlowGuard sessions found.` (exit 0)               |
| Session not found  | `Session <id> not found in this workspace.` (exit 1)  |
| Empty audit trail  | `No audit events recorded for this session.` (exit 1) |
| Unreadable trail   | `Cannot read audit trail: <error>` (exit 1)           |

**Non-Goals:** No state mutation, no schema changes, no new audit capabilities, no OpenCode slash command — CLI-only projection of existing audit data.

### `flowguard debug-export` — Bounded diagnostic snapshot

Creates a bounded, versioned snapshot of the root session and its verified
reviewer descendant tree. It reads canonical session state, audit, review
assurance and optional host transcripts; it never starts, hydrates, reconciles,
unlocks, approves or repairs governance.

```bash
npx --package ./flowguard-core-{version}.tgz flowguard debug-export --session <id>              # redacted snapshot with host history
npx --package ./flowguard-core-{version}.tgz flowguard debug-export --session <id> --no-host    # FlowGuard state/audit only
npx --package ./flowguard-core-{version}.tgz flowguard debug-export --session <id> --out <dir>  # explicit write-once directory
npx --package ./flowguard-core-{version}.tgz flowguard debug-export --session <id> --raw        # explicit no-redaction consent
npx --package ./flowguard-core-{version}.tgz flowguard debug-export --session <id> --max-file-bytes 8000000 --max-total-bytes 32000000
npx --package ./flowguard-core-{version}.tgz flowguard debug-export --session <id> --max-discovery-nodes 250
npx --package ./flowguard-core-{version}.tgz flowguard debug-export --session <id> --max-duration-ms 60000
```

The same operation is available as native `/debug-export` in OpenCode. It uses
the current session and writes under `.opencode/diagnostics/`. Native Desktop
notification and panel behavior remains `NOT_VERIFIED` until installed-host
evidence exists; file output is the reliable contract.

The snapshot contains `manifest.json`, `session-graph.json`, `timeline.json`,
per-session redacted state/audit/review files, optional redacted host
transcripts, and bounded FlowGuard log artifacts. The manifest reports
`COMPLETE`, `PARTIAL` or `NOT_VERIFIED`, per-file SHA-256/size, capture
boundaries, warnings and redaction limitations.

The manifest reports independent source status for `discovery`, `lineage`,
`canonicalState`, `audit`, `hostHistory` and `logs`. Known-but-unreachable
sessions remain in the denominator and prevent `COMPLETE`. A reviewer child
without its own FlowGuard state is reported with `canonicalState: partial`.

Lineage is recursive but only through positively verified canonical invocation
chains. A child is read only when a single invocation claim names a verified,
reachable parent and that edge was observed in the parent's own state. Attempts,
observations, host parent IDs, names and timing never authorize a read. A child
claimed by two different invocation parents is `LINEAGE_CONFLICT` and stays
`not_verified`; it is never resolved into a winning parent. Foreign, attempt-only
and observation-only candidates stay visible as `lineage: not_verified` and their
state/transcript is not read.

Discovery has a separate hard graph budget, `maxDiscoveryNodes` (default 250,
CLI `--max-discovery-nodes`), plus a derived hard budget of four raw candidate
records per allowed node. When a budget is exhausted the first overflow
candidate remains in the known inventory but is not re-read by capture;
`sources.discovery` becomes `partial`, and the manifest reports
`DISCOVERY_NODE_LIMIT` or `DISCOVERY_CANDIDATE_LIMIT`. A time-budget stop or unreadable verified child
state also makes discovery `partial`. A parent state that was not enumerated to
the end never authorizes reading its children; those candidates stay
`lineage: not_verified` with `SESSION_LINEAGE_PARENT_INCOMPLETE`. The
`maxSessions` capture limit is independent: a verified descendant above that
limit stays in the graph as `captureStatus: truncated` without per-session
artifacts.

Continuation sessions are not discovered or claimed. No bounded trusted source
for complete continuation enumeration has been proven, so continuation coverage
is explicitly `not_verified`/out of scope rather than reported as complete.

FlowGuard JSONL diagnostics are captured into `diagnostics/logs.redacted.jsonl`
(CLI `--raw`: `diagnostics/logs.jsonl`) with a `diagnostics/log-files.json`
index. The index lists inspected and skipped rotated files, byte/line budgets,
parse failures, correlation counts and omissions. Only entries attributable to
verified session IDs are written; uncorrelated entries are reported as a gap.
OpenCode host process logs are explicitly `NOT_VERIFIED` and are not read by
this exporter. Missing, unreadable, expired or truncated logs make the log
source `PARTIAL` or `NOT_VERIFIED`, never silently `COMPLETE`.

Per-file and total byte limits plus a total duration budget are enforced;
oversized artifacts are skipped with an explicit warning and `PARTIAL`, never
silently truncated.

A diagnostic snapshot is not an authorization certificate and never replaces
the governed `/export`.

### `/diagnostics` — Portable read-only diagnostic views

Native `/diagnostics` renders bounded Markdown over existing authorities. It is
available before ACTIVE governance, writes no artifact, starts or hydrates
nothing, and is never evidence, approval or authorization.

```text
/diagnostics explorer
/diagnostics review
/diagnostics logs
/diagnostics logs level=warn,error session=<id> trace=<id> since=<iso> until=<iso> limit=<n>
/diagnostics notifications
```

- **explorer** projects the root session and the same verified multi-level
  reviewer lineage as the debug export, including generation. Ambiguous,
  conflicting, attempt-only or foreign-parent candidates stay visible as
  `lineage: not_verified` and are not read. Obligation, attempt, dispatch and
  invocation IDs are shown with their canonical statuses. Known sessions are
  never removed from the denominator; session and discovery caps are reported
  explicitly.
- **review** shows the displayed subject kind, revision and exact content or
  record digest, the verbatim plan/ADR/implementation-diff material within a
  byte budget, reviewer verdict and findings, and ProofGraph declarations versus
  evaluation and certificate binding. Only reviewer output positively bound to
  the displayed revision becomes the current verdict; stale or unassigned
  findings are shown separately as historical material. An implementation-review
  loop is current only when its `currDigest` matches the displayed implementation
  digest. A stale findings version, loop digest or mismatched subject digest is
  reported as `PARTIAL`, not smoothed over.
  Decision authority is explicitly `NOT GRANTED`; decision controls remain owned
  by the revision-bound interaction contract in
  [ADR-011](./decisions/011-post-cutover-diagnostics-contract.md) and #1196.
- **logs** reads only the newest tail of the existing
  `.opencode/logs/flowguard-*.log` JSONL files. Level, session, trace and time
  filters are applied after bounded reading; byte, file and line truncation plus
  missing session/trace correlation and malformed lines are reported explicitly.
  Malformed lines or truncation force `PARTIAL`; they never disappear behind a
  `COMPLETE` status.
  Sensitive field names are masked and central diagnostic redaction is applied.
  No second logger or persistent view state is created.
- **notifications** reports delivery as `NOT_VERIFIED`/`unsupported`, names the
  missing installed pinned-host proof and keeps the file logs as the complete
  fallback. It never calls a toast or panel API and never performs a governance
  action.

The portable Markdown/file fallback remains complete: `/debug-export` still
writes the versioned snapshot, and `/diagnostics` only projects the same facts.

### `/choose-workflow` — Optional TUI/Desktop workflow chooser

The optional TUI companion installed at `plugins/flowguard/tui.ts` and the
optional Desktop GUI bundle both add a native workflow chooser. Neither is a
server, headless or decision authority; both consume the same read-only
projection. The Desktop palette and its optional ComposerPill are documented in
[Desktop GUI Companion](./desktop.md).

```text
/choose-workflow
```

- The chooser uses the canonical `CHOOSE_FLOW` projection and shows exactly
  `/task` (recommended), `/architecture` and `/review`.
- It opens only when the user explicitly invokes `/choose-workflow` or runs
  `/choose-workflow` in the host. There is no automatic idle modal and the
  chooser itself creates no persistent composer pill. Cancelling, closing,
  switching sessions or plugin reload performs no command, including a dialog
  result that arrives after unload.
- Before requesting a command, the chooser re-reads the read-only
  `GetNextAction` projection and compares the state digest plus the canonical
  activation id and activation generation. It then re-checks the active session
  before execution. Changed, stale or unavailable state aborts with a visible
  message; no command is synthesized.
- The installed pinned-host PTY proof opens and cancels the chooser without a
  transition, then selects `/task` and observes the canonical READY → TICKET
  transition through the real installed command channel.
- Selection uses the supported host command channel (`session.command`). The
  chooser never approves, overrides, mutates state or treats a UI click as
  verified human authorship.
- Only `CHOOSE_FLOW` is handled. Review gates, exhausted overrides and native
  decisions remain with the canonical commands and the separate revision-bound
  interaction contract.
- The Desktop companion may register the same command only when its GUI shell
  is loaded. The server-side help catalogue cannot verify that load and keeps
  Desktop availability `not_verified` without a trusted host snapshot. The
  portable Markdown chooser from `/start` and `/status` remains complete.

### TUI companion

The optional TUI plugin keeps its original explicit `/choose-workflow` command.
No report command, presentation polling or new toast/dialog is added to the TUI.
`/start` and the final approval/check-result report retain their original chat
responses, including the `/implement` recommendation.

### Desktop GUI companion

The optional Desktop bundle at `plugins/flowguard/gui-experimental.cjs` adds
three palette commands and read-only UI surfaces:

| Command               | Purpose                                                                               |
| --------------------- | ------------------------------------------------------------------------------------- |
| `/flowguard-ui-probe` | Open the read-only review, evidence and recovery Workbench. Experimental.             |
| `/flowguard-inline`   | Refresh the read-only composer status. Experimental; requires the `ComposerPill` API. |
| `/choose-workflow`    | Open the canonical workflow chooser or review-decision dialog. Shared with the TUI.   |

`/flowguard-ui-probe` opens only when the host provides the optional `Panel` and
`Slot` APIs. `/flowguard-inline` is not registered when `ComposerPill` is
unavailable. Missing optional APIs degrade only that surface; they never
disable the portable Markdown fallback or the canonical command path.

The Desktop composer status is a live read-only projection over
`GetNextAction` and `GetWorkbenchReview`. During baseline validation only, the
ephemeral `GetPresentation` page supplies progress without extra chat/model
turns. Status/progress reads never start workflows, submit decisions, write
audit events or claim verified human authorship. See
[Desktop GUI Companion](./desktop.md) for refresh/reconciliation behavior,
accessibility limits and installed evidence.

After `/approve` and successful baseline checks, the original final chat response
contains results and recommends `/implement`. There is no separate action button
or replacement report dialog. `/start` still presents the Markdown workflow choice.

### Native review decisions

At `PLAN_REVIEW`, `ARCH_REVIEW` and `EVIDENCE_REVIEW`, `/choose-workflow` opens
the canonical decision set instead of the workflow chooser. The dialog shows
only the commands from the current directive. Selection is submitted through
the read-only `GetNextAction` binding: activation identity and generation,
policy digest, state digest, phase, review obligation and subject digest. The
server re-reads that binding immediately before the existing canonical
decision path and rejects a stale or mismatched view with
`DECISION_BINDING_STALE`; no background approval is performed.

A governance override (`/override-approve`) requires a non-empty rationale
entered in the dialog. The rationale is durable decision evidence. The native
channel remains `host_command`; a UI click never raises actor assurance or
claims verified human authorship. The chooser never opens automatically:
workflow selection and review decisions both require an explicit
`/choose-workflow` request.
