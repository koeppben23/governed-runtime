# Contributor Extension Points

This guide maps the supported extension surfaces for authorized contributors and
library consumers. It separates the public package contract from internal
source-contribution points; it does not create a new authority or a dynamic
plugin system.

## Public Package Boundary

The `exports` map in `package.json` is the canonical public API inventory;
[README](../../README.md#canonical-import-paths) and
[`src/index.ts`](../../src/index.ts) list the same entry points. Consumers
import `@flowguard/core` or another declared subpath. Only imports through
those declared entry points are supported for consumers. Direct deep imports
into the repository source tree are internal and are not a consumer contract,
even when tests inside this repository use them.

For embedded consumers, the documented public extension surface is the
in-process profile API:

| Surface              | Contract                                                               | Boundary                                                                                             |
| -------------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Custom profiles      | `FlowGuardProfile`, `ProfileRegistry`, `defaultProfileRegistry`        | Declarative detection/guidance metadata and LLM instructions; no executable checks or config loading |
| Programmatic API use | Exported policy, evaluation, verify, library, and logging entry points | Call the public entry point in-process; do not mutate repository-internal modules or registries      |

See [Custom Profiles](../profiles.md#custom-profiles) for the executable
example. A custom profile's `activeChecks` field is declarative metadata and
does not activate checks. Configuration files never load code, profiles, reason
codes, or check executors: an installed host process must use the built-in
profiles and reasons.

## Internal Source Contribution Points

An authorized contributor changing product behavior follows the owning authority
and the [Developer Architecture Map](./architecture-map.md). The common entry
points are:

| Extension point            | Start here and owning authority                                                                                                                                                                                          | Guardrails and verification                                                                                                                                                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Built-in profile           | `src/config/profile.ts`, `src/config/profile-types.ts`, content under `src/config/profiles/content/`; register in `defaultProfileRegistry` in `profile.ts`                                                               | `npx vitest run --project unit src/config/`; update [Profiles](../profiles.md) and configuration docs when semantics change                                                                                                                                                  |
| Assertion provider/parser  | `src/providers/contract.ts` (`AssertionProviderExtension`), `src/providers/registry.ts` (`ASSERTION_PROVIDER_EXTENSIONS` is the single extension array), parsers in `src/providers/assertion-parsers/`                   | `npx vitest run --project unit src/providers/registry-validation.test.ts`; `npm run test:provider-conformance`; no parallel registry maps                                                                                                                                    |
| Host tool / slash command  | `src/integration/tools/index.ts`, `src/integration/tool-names.ts`, command contexts under `src/integration/tools/`; templates in `src/templates/commands/index.ts`; catalogue in `src/integration/installed-commands.ts` | `npm run test:architecture` (placement manifest and exact module directions); owning integration contract tests; update [Commands](../commands.md) and the PR/help descriptions                                                                                              |
| Host adapter / host wiring | `src/adapters/host-adapter.ts` (`HostAdapter` port), `src/shared/hosts.ts` (host ids), `src/integration/opencode-host-adapter.ts`, and `src/integration/plugin.ts` (composition)                                         | `npm run test:architecture`; `npx vitest run --project integration src/integration/review/dispatch/host-neutral-contract.test.ts`; `npm run test:sdk-contract:all`; no host certification inferred                                                                           |
| Reason code/copy           | `src/config/reasons.ts` barrel plus category modules, `src/config/reasons-types.ts`, and [Config Layer Notes](../../src/config/AGENTS.md)                                                                                | `npx vitest run --project unit src/config/reasons-completeness.test.ts src/documentation/__tests__/reasons-doc-drift.test.ts`; no inline definitions outside the catalogue                                                                                                   |
| Installed mandate/template | `src/templates/mandates.ts`, `src/templates/commands/index.ts`; golden hashes in `scripts/template-hashes.json`; ownership catalogue in `src/integration/installed-commands.ts`                                          | Change content and renderer together; refresh intentionally with `npm run generate:template-hashes`; run `npx vitest run --project unit src/cli/templates-hash.test.ts src/templates/` and `npx vitest run --project integration src/integration/installed-commands.test.ts` |
| Workflow/state authority   | `src/machine/topology.ts`, `src/machine/guards.ts`, `src/rails/`, and `src/state/`; read the layer notes in `src/machine/AGENTS.md` and [State-Changing Operation](./state-changing-operation.md)                        | `npm run test:architecture`; targeted unit and integration suites; negative paths and mutation admission for high-risk authorities; no migration compatibility shims                                                                                                         |

Adding production files also requires the placement, module-classification, and
mutation-inventory steps in the [Developer Architecture Map](./architecture-map.md#add-move-or-delete-a-production-file).
New top-level modules are default-deny until classified in
`src/architecture/support/module-classification.ts` and given an exact direction
in `src/architecture/support/module-dependency-policy.ts`.

## Not Extension Points

The following are explicitly not supported extension mechanisms:

- Config-loaded custom profiles, reason codes, checks, hooks, or code plugins;
  see [Delivery Scope](../delivery-scope.md) and [Admin Model](../admin-model.md).
- Deep imports into the repository source tree from outside the package export map.
- Parallel registries, local enum copies, or alternate serializers; use the
  canonical authorities in [AGENTS.md](../../AGENTS.md#canonical-authorities).
- Adding a host by copying the OpenCode wiring without the adapter/installer,
  host capability/trust, and acceptance work described in
  [ADR-010](../decisions/010-host-neutral-opt-in-governance.md).

When a change crosses one of these boundaries, use the
[Developer Architecture Map](./architecture-map.md),
[Testing Strategy](../testing-strategy.md), and
[CONTRIBUTING.md](../../CONTRIBUTING.md) for the full change and review contract.
