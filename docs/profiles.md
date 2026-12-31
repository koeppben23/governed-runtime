# Profiles

Profiles provide stack-specific LLM guidance and auto-detection. They do not
create executable validation checks or bypass FlowGuard's validation gates.

## Instructions Versus Enforced Checks

Two profile surfaces have different authority:

- **`instructions`** — model guidance injected into FlowGuard tool responses.
  It is advisory text and is never enforced by a machine gate.
- **Effective session `activeChecks`** — the validation check IDs that FlowGuard
  actually executes and records as evidence. For a new session these are
  resolved from `config.profile.activeChecks` (when non-empty), otherwise from
  the unique `kind` values of discovered `verificationCandidates`, otherwise
  empty. The profile's own `activeChecks` field is declarative metadata and does
  not by itself activate checks; see
  [Custom Profiles](#custom-profiles) and
  [Configuration](./configuration.md#profileactivechecks).

## Built-in Profiles

The runtime `id` (used in `config.profile.defaultId`, the `/hydrate` slash
command's policy/profile selection, and audit evidence) is the value in the
first column. The profile `name` is the human-readable second column and is not
accepted as an id.

| Profile `id`       | Profile `name`       | Description                      |
| ------------------ | -------------------- | -------------------------------- |
| `baseline`         | Baseline FlowGuard   | Universal rules for all projects |
| `typescript`       | TypeScript / Node.js | TS-specific validation           |
| `backend-java`     | Java / Spring Boot   | Java enterprise rules            |
| `frontend-angular` | Angular / Nx         | Angular-specific guidelines      |

Unknown ids in `config.profile.defaultId` are rejected fail-closed with
`INVALID_PROFILE`. Use the id, not the display name.

## Profile Detection

FlowGuard auto-detects the best profile based on:

- Repository structure
- Package manager
- Framework indicators
- Language files
- Database engine indicators from manifest evidence (dependencies and docker-compose images)

## Detected Stack and Verification Candidates

Profiles consume runtime stack evidence from `flowguard_status`:

- `detectedStack`: detected languages, frameworks, runtimes, build tools, tools, test frameworks, quality tools, databases, compiler targets, and module scopes with scoped versions
- `verificationCandidates`: advisory, evidence-backed verification commands (planner output)

Verification candidates are **discovery-derived planning output**: they do not
represent completed checks and are not executed during discovery. FlowGuard's
VALIDATION phase automatically executes the session's effective `activeChecks`;
unless overridden by `config.profile.activeChecks`, each unique candidate `kind`
becomes an active check ID.

Priority for candidate generation is repo-native and deterministic:

1. `package.json` scripts (for example `pnpm test` from `scripts.test`)
2. Java wrappers (`./mvnw`, `./gradlew`) when present
3. Tool defaults from detected stack as fallback (for example `pnpm vitest run`)

If no evidence exists, `verificationCandidates` is an empty array.

## Baseline Profile

The baseline profile provides minimal governance for projects without a
detected stack. The profile itself declares no static checks
(`activeChecks: []`) and contributes baseline LLM guidance. Effective session
checks are derived from `verificationCandidates` unless
`config.profile.activeChecks` overrides them.

When verification candidates are present, each unique `kind` becomes an
active check. Common kinds include `test`, `lint`, `typecheck`, `build`,
`format`, `security`, and `coverage`. When no verification candidates are
detected and no override is configured, VALIDATION is vacuously passed.

### Verification Commands

Verification commands are discovered automatically from the repository
(`package.json` scripts, Java wrappers, detected tool defaults). They surface
as `verificationCandidates` in `flowguard_status`; VALIDATION automatically
executes the session's effective `activeChecks`. `/check` remains available as
a compatibility surface to execute them explicitly.

An explicit `package.json` `typecheck` script takes precedence. For detected
TypeScript, FlowGuard proposes the package manager's `tsc --noEmit` fallback
only when `tsconfig.json` is present at the repository root. Declaration files
alone do not establish this contract. For a nested or named configuration,
provide a root `typecheck` script that selects it. A failing check still blocks
validation.

Refer to [`docs/configuration.md#profileactivechecks`](./configuration.md#profileactivechecks)
for overriding active checks at the config level.

## TypeScript Profile

Extends Baseline with TypeScript-specific LLM guidance:

### Additional Instruction Guidance

- Strict TypeScript compilation
- Type exports required
- No `any` types without annotation
- ESLint compliance

These items are LLM instructions, not executable check definitions, and there
is no `rules` key in `flowguard.json`. Unknown configuration keys are rejected
fail-closed. To select this profile explicitly, use a valid configuration such
as:

```json
{
  "schemaVersion": "v1",
  "profile": {
    "defaultId": "typescript"
  }
}
```

Technically enforced validation still comes from the session's effective
`activeChecks` (see
[Configuration](./configuration.md#profileactivechecks)).

## Java Profile

Extends Baseline with Java enterprise LLM guidance:

### Additional Instruction Guidance

- No wildcard imports
- No TODO/FIXME without approval
- Spring Boot best practices
- JUnit test requirements

## Angular Profile

Extends Baseline with Angular-specific LLM guidance:

### Additional Instruction Guidance

- Nx workspace compliance
- Angular CLI usage
- Component testing
- Strict mode enabled

## Custom Profiles

Custom profiles are an in-process programmatic extension point for consumers
that embed or call the `@flowguard/core` API. They contribute profile
selection metadata and LLM `instructions`; they do not register executable
check executors. For the contributor map of public and internal extension
points, see [Contributor Extension Points](./development/extension-points.md).

### Defining a Profile

Custom profiles implement the exported `FlowGuardProfile` contract: `id`,
`name`, `activeChecks`, optional `detect`, and optional `instructions`. Install
`@flowguard/core` as a project dependency as described in the
[Programmatic / Library Integration](./installation.md#programmatic--library-integration)
guide; the host plugin installer places the package under the host
configuration directory and does not make it resolvable from your project root.

```typescript flowguard-example=profiles-custom
import type {
  FlowGuardProfile,
  ProfileDetectionInput,
  RepoSignals,
} from '@flowguard/core';

export const myProfile: FlowGuardProfile = {
  id: 'my-profile',
  name: 'My Custom Profile',
  activeChecks: [], // declarative metadata; not the effective session check set
  detect: (input: ProfileDetectionInput): number => {
    const hasPackageJson = input.repoSignals.packageFilePaths.some((file) =>
      file.endsWith('package.json'),
    );
    return hasPackageJson ? 0.6 : 0;
  },
  instructions: {
    base: 'Follow Express.js best practices...',
    byPhase: {
      IMPLEMENTATION: 'Use dependency injection...',
    },
  },
};

export function matchesNodeProject(repoSignals: RepoSignals): boolean {
  return myProfile.detect?.({ repoSignals }) === 0.6;
}
```

There is no `defineProfile()` factory wrapper and no `signals` or
`displayName` field. `instructions` accepts either a plain string or an object
with `base` and optional `byPhase` overrides. `detect` returns a confidence
score from `0` to `1`; omit it when a profile is selected only explicitly by
id.

`FlowGuardProfile.activeChecks` is **declarative profile metadata**, not an
effective check selector. When `config.profile.activeChecks` is unset, the
selected profile's declared array is recorded in `profile-resolution.json` as
profile-resolution metadata, but session creation does not copy it into the
session's effective `activeChecks`. Effective session checks are selected as
follows:

1. Non-empty `config.profile.activeChecks` in `flowguard.json`.
2. Otherwise, the unique `kind` values derived from discovered
   `verificationCandidates`.
3. Otherwise, an empty array (no validation checks).

A custom profile with a non-empty `activeChecks` field therefore does not
activate those IDs. Use `config.profile.activeChecks` for a new session when
you need an explicit check set; existing sessions retain their snapshot.

### Registering a Profile

Register against the shared `defaultProfileRegistry` singleton (also exported
from `@flowguard/core`; install the library as described in
[Programmatic / Library Integration](./installation.md#programmatic--library-integration)),
or instantiate your own `ProfileRegistry` for isolated tests:

```typescript flowguard-example=profiles-custom
import { defaultProfileRegistry, ProfileRegistry } from '@flowguard/core';

// In-process: register on the shared default registry.
defaultProfileRegistry.register(myProfile);

// Tests: an isolated registry avoids leaking custom profiles between cases.
const testRegistry = new ProfileRegistry();
testRegistry.register(myProfile);

export const hasCustomProfile = testRegistry.get('my-profile') !== undefined;
```

`flowguard.json` `profile.defaultId` can select any profile id registered in
the same Node.js process that runs the FlowGuard API, but the configuration
file does not load code or register profiles in an already installed OpenCode,
Claude Code, or Codex host plugin process. For installed host usage, select the
four built-in ids.
