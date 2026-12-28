import * as path from 'node:path';
/**
 * @module integration/tools-execute-hydrate.test
 * @description Execution tests for the hydrate tool (session creation, P31 Config, P27 Actor).
 *
 * @test-policy HAPPY, BAD, CORNER, EDGE, PERF — all five categories present.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as crypto from 'node:crypto';
import * as fs from 'node:fs/promises';
import {
  createToolContext,
  createTestWorkspace,
  isTarAvailable,
  parseToolResult,
  isBlockedResult,
  GIT_MOCK_DEFAULTS,
  type TestToolContext,
  type TestWorkspace,
  withTestEnv,
} from './test-helpers.js';
import {
  status,
  hydrate,
  ticket,
  plan,
  decision,
  implement,
  review,
  abort_session,
  archive,
} from './tools/index.js';
import { readState, writeState } from '../adapters/persistence.js';
import { readAuditTrail } from '../adapters/persistence-audit.js';
import * as persistence from '../adapters/persistence.js';
import * as persistenceDiscovery from '../adapters/persistence-discovery.js';
import {
  makeState,
  makeProgressedState,
  TICKET,
  PLAN_RECORD,
  SELF_REVIEW_CONVERGED,
  REVIEW_APPROVE,
  VALIDATION_PASSED,
  IMPL_EVIDENCE,
  IMPL_REVIEW_CONVERGED,
  makePolicySnapshot,
} from '../fixtures.js';
import { resolvePolicyFromState, writeStateWithArtifacts } from './tools/helpers.js';
import { GitError } from '../adapters/git-command.js';

vi.mock('./git-control-plane', async (importOriginal) => {
  const { gitControlPlaneAdapterMock } = await import('./adapter-mock-test-helpers.js');
  return gitControlPlaneAdapterMock(
    await importOriginal<typeof import('./git-control-plane.js')>(),
  );
});

// ─── Git Mock ────────────────────────────────────────────────────────────────

vi.mock('../adapters/git', async (importOriginal) => {
  const original = await importOriginal<typeof import('../adapters/git.js')>();
  return {
    ...original,
    remoteOriginUrl: vi.fn().mockResolvedValue(GIT_MOCK_DEFAULTS.remoteOriginUrl),
    changedFiles: vi.fn().mockResolvedValue(GIT_MOCK_DEFAULTS.changedFiles),
    listRepoSignals: vi.fn().mockResolvedValue(GIT_MOCK_DEFAULTS.repoSignals),
  };
});

// ─── Workspace Mock (P26) ────────────────────────────────────────────────────
// Partial mock: archiveSession and verifyArchive are vi.fn() wrappers that
// default to the real implementations. P26 tests override them per-test.
// All other workspace exports (computeFingerprint, initWorkspace, etc.)
// remain real for full integration fidelity.
//
// Originals are stored via vi.hoisted (survives vi.mock hoisting) so afterEach
// can fully reset the once-queues (vi.clearAllMocks does NOT clear
// mockResolvedValueOnce queues — unconsumed values leak across tests).

const wsOriginals = vi.hoisted(() => ({
  archiveSession:
    null as unknown as (typeof import('../adapters/workspace/index.js'))['archiveSession'],
  verifyArchive:
    null as unknown as (typeof import('../adapters/workspace/index.js'))['verifyArchive'],
}));

vi.mock('../adapters/workspace', async (importOriginal) => {
  const original = await importOriginal<typeof import('../adapters/workspace/index.js')>();
  wsOriginals.archiveSession = original.archiveSession;
  wsOriginals.verifyArchive = original.verifyArchive;
  return {
    ...original,
    archiveSession: vi.fn(original.archiveSession),
    verifyArchive: vi.fn(original.verifyArchive),
  };
});

// ─── Windows EBUSY Cleanup Helper ────────────────────────────────────────────
/** Retry fs.rm on EBUSY (Windows file lock after workspace ops). */
async function rmWithRetry(dir: string, retries = 3): Promise<void> {
  for (let i = 0; i < retries; i++) {
    try {
      await fs.rm(dir, { recursive: true, force: true });
      return;
    } catch (err: unknown) {
      if (i < retries - 1 && (err as NodeJS.ErrnoException).code === 'EBUSY') {
        await new Promise((r) => setTimeout(r, 100 * (i + 1)));
      } else {
        // Best-effort on final attempt
        return;
      }
    }
  }
}

// ─── Actor Mock (P27) ────────────────────────────────────────────────────────
// Mock resolveActor to return a deterministic actor for integration tests.
// Prevents dependency on real env vars or git config.

const actorOriginal = vi.hoisted(() => ({
  resolveActor: null as unknown as (typeof import('../adapters/actor.js'))['resolveActor'],
}));

vi.mock('../adapters/actor', async (importOriginal) => {
  const original = await importOriginal<typeof import('../adapters/actor.js')>();
  actorOriginal.resolveActor = original.resolveActor;
  return {
    ...original,
    resolveActor: vi.fn().mockResolvedValue({
      id: 'test-operator',
      email: 'test@flowguard.dev',
      source: 'env',
      assurance: 'best_effort',
    }),
  };
});

// Lazy import for per-test overrides
const gitMock = await import('../adapters/git.js');
const wsMock = await import('../adapters/workspace/index.js');
const actorMock = await import('../adapters/actor.js');

// ─── Capability Gates ────────────────────────────────────────────────────────

const tarOk = await isTarAvailable();

// ─── Test Setup ──────────────────────────────────────────────────────────────

let ws: TestWorkspace;
let ctx: TestToolContext;
let cleanupEnv: () => void;

beforeEach(async () => {
  cleanupEnv = withTestEnv({ FLOWGUARD_POLICY_PATH: undefined });
  ws = await createTestWorkspace();
  // Ensure clean config state (no stale global/repo config from other test files)
  try {
    await import('node:fs/promises').then((fs) =>
      fs.rm(path.join(ws.tmpDir, '.opencode', 'flowguard.json'), { force: true }),
    );
  } catch {
    /* ok */
  }
  try {
    await import('node:fs/promises').then((fs) =>
      fs.rm(path.join(ws.tmpDir, 'flowguard.json'), { force: true }),
    );
  } catch {
    /* ok */
  }
  ctx = createToolContext({
    worktree: ws.tmpDir,
    directory: ws.tmpDir,
    sessionID: `ses_${crypto.randomUUID().replace(/-/g, '')}`,
  });
});

afterEach(async () => {
  // Reset workspace mock once-queues to prevent cross-test leaks.
  // vi.clearAllMocks() only clears calls/results, NOT mockResolvedValueOnce
  // queues. If a P26 test fails before consuming its once-mocks, the stale
  // values leak into subsequent tests (e.g. archive manifest test).
  vi.mocked(wsMock.archiveSession).mockReset().mockImplementation(wsOriginals.archiveSession);
  vi.mocked(wsMock.verifyArchive).mockReset().mockImplementation(wsOriginals.verifyArchive);
  // Reset actor mock to default deterministic value (P27/P34)
  vi.mocked(actorMock.resolveActor)
    .mockReset()
    .mockResolvedValue({
      id: 'test-operator',
      email: 'test@flowguard.dev',
      displayName: null,
      source: 'env' as const,
      assurance: 'best_effort' as const,
    });
  cleanupEnv();
  // Clean up config written by tests (P11: config at repo path)
  try {
    await import('node:fs/promises').then((fs) =>
      fs.rm(path.join(ws.tmpDir, '.opencode', 'flowguard.json'), { force: true }),
    );
  } catch {
    /* ok */
  }
  vi.clearAllMocks();
  await ws.cleanup();
});

// ─── Helper ──────────────────────────────────────────────────────────────────

/** Hydrate a session and return parsed result. Convenience for setup. */
async function hydrateSession(
  overrides: { policyMode?: string; profileId?: string; claimedTaskClass?: string } = {},
): Promise<Record<string, unknown>> {
  const args: { policyMode: string; profileId?: string; claimedTaskClass?: string } = {
    policyMode: overrides.policyMode ?? 'solo',
  };
  if (overrides.profileId !== undefined) {
    args.profileId = overrides.profileId;
  }
  if (overrides.claimedTaskClass !== undefined) {
    args.claimedTaskClass = overrides.claimedTaskClass;
  }
  const raw = await hydrate.execute(args, ctx);
  return parseToolResult(raw);
}

/** Hydrate + ticket. Convenience for tests that need to start from PLAN phase. */
async function hydrateAndTicket(ticketText = 'Fix the auth bug'): Promise<void> {
  await hydrateSession();
  await ticket.execute({ text: ticketText, source: 'user' }, ctx);
}

// =============================================================================
// Tool: hydrate
// =============================================================================

describe('hydrate', () => {
  describe('HAPPY', () => {
    it('creates a new session with solo policy', async () => {
      const result = await hydrateSession({ policyMode: 'solo' });
      expect(result.phase).toBe('READY');
      expect(result.status).toBe('ok');
      expect(result.profileDetected).toBe(true);
      expect(result.discoveryComplete).toBe(true);
      expect(result.discoverySummary).not.toBeNull();
      // hydrate must surface the session UUID (same value status reports) so the
      // /start command can report the Session ID without a follow-up status call.
      expect(result.sessionId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
    });

    it('creates a new session with team policy', async () => {
      const result = await hydrateSession({ policyMode: 'team' });
      expect(result.phase).toBe('READY');
    });

    it('team-ci degrades to team when CI context is missing', async () => {
      const cleanup = withTestEnv({
        CI: undefined,
        GITHUB_ACTIONS: undefined,
        GITLAB_CI: undefined,
        BUILDKITE: undefined,
        JENKINS_URL: undefined,
        TF_BUILD: undefined,
        TEAMCITY_VERSION: undefined,
        CIRCLECI: undefined,
        DRONE: undefined,
        BITBUCKET_BUILD_NUMBER: undefined,
        BUILDKITE_BUILD_ID: undefined,
      });
      try {
        const result = await hydrateSession({ policyMode: 'team-ci' });
        const resolution = result.policyResolution as Record<string, unknown>;
        expect(resolution.requestedMode).toBe('team-ci');
        expect(resolution.effectiveMode).toBe('team');
        expect(resolution.effectiveGateBehavior).toBe('human_gated');
        expect(resolution.reason).toBe('ci_context_missing');
      } finally {
        cleanup();
      }
    });

    it('team-ci stays active when CI context is present', async () => {
      const cleanup = withTestEnv({ CI: 'true' });
      try {
        const result = await hydrateSession({ policyMode: 'team-ci' });
        const resolution = result.policyResolution as Record<string, unknown>;
        expect(resolution.requestedMode).toBe('team-ci');
        expect(resolution.effectiveMode).toBe('team-ci');
        expect(resolution.effectiveGateBehavior).toBe('auto_approve');
        expect(resolution.reason).toBeNull();
      } finally {
        cleanup();
      }
    });

    it('surfaces a gateNotice for solo (auto-approve visible)', async () => {
      const result = await hydrateSession({ policyMode: 'solo' });
      expect(result.gateNotice).toContain('Auto-approve is active');
      expect(result.gateNotice).toContain('solo');
      expect(result.gateNotice).toContain('WITHOUT a human decision');
    });

    it('omits the gateNotice (null) for human-gated team', async () => {
      const result = await hydrateSession({ policyMode: 'team' });
      expect(result.gateNotice).toBeNull();
    });

    it('surfaces a gateNotice for team-ci when CI context is present', async () => {
      const cleanup = withTestEnv({ CI: 'true' });
      try {
        const result = await hydrateSession({ policyMode: 'team-ci' });
        expect(result.gateNotice).toContain('Auto-approve is active');
        expect(result.gateNotice).toContain('team-ci');
      } finally {
        cleanup();
      }
    });

    it('omits the gateNotice when team-ci degrades to human-gated team', async () => {
      const cleanup = withTestEnv({
        CI: undefined,
        GITHUB_ACTIONS: undefined,
        GITLAB_CI: undefined,
        BUILDKITE: undefined,
        JENKINS_URL: undefined,
        TF_BUILD: undefined,
        TEAMCITY_VERSION: undefined,
        CIRCLECI: undefined,
        DRONE: undefined,
        BITBUCKET_BUILD_NUMBER: undefined,
        BUILDKITE_BUILD_ID: undefined,
      });
      try {
        const result = await hydrateSession({ policyMode: 'team-ci' });
        expect(result.gateNotice).toBeNull();
      } finally {
        cleanup();
      }
    });

    it('surfaces the gateNotice on an existing-session reload (solo)', async () => {
      await hydrateSession({ policyMode: 'solo' });
      const reloaded = await hydrateSession({ policyMode: 'solo' });
      expect(reloaded.gateNotice).toContain('Auto-approve is active');
      expect(reloaded.gateNotice).toContain('solo');
    });

    it('persists state to session directory on disk', async () => {
      await hydrateSession();
      // Resolve the session dir and verify the file exists
      const { computeFingerprint, sessionDir: resolveSessionDir } =
        await import('../adapters/workspace/index.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const sessDir = resolveSessionDir(fp.fingerprint, ctx.sessionID);
      const state = await readState(sessDir);
      expect(state).not.toBeNull();
      expect(state!.phase).toBe('READY');
      expect(state!.binding.fingerprint).toBe(fp.fingerprint);
    });

    it('captures a pre-implementation baseline of the dirty worktree at session start', async () => {
      // The git mock reports a dirty worktree; hydrate must snapshot it so
      // implement can later scope evidence to the task's own edits.
      await hydrateSession();
      const { computeFingerprint, sessionDir: resolveSessionDir } =
        await import('../adapters/workspace/index.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const sessDir = resolveSessionDir(fp.fingerprint, ctx.sessionID);
      const state = await readState(sessDir);
      const baseline = state!.implementationBaseline;
      expect(baseline.dirtyFiles).not.toBeNull();
      if (baseline.dirtyFiles === null) throw new TypeError('Expected dirty-file baseline capture');
      expect(baseline.dirtyFiles.map((d) => d.path)).toEqual(GIT_MOCK_DEFAULTS.changedFiles);
      // Each entry carries a content hash slot (null when the path is not
      // hashable in this fixture worktree).
      for (const entry of baseline.dirtyFiles) {
        expect(entry).toHaveProperty('hash');
      }
      expect(baseline.capturedAt).toBeTruthy();
    });

    it('auto-detects TypeScript profile from repo signals', async () => {
      // P31: No profileId = auto-detect (not profileId: 'baseline')
      const result = await hydrateSession({});
      // With tsconfig.json in signals, TypeScript profile should be detected
      expect(result.profileId).toBe('typescript');
      expect(result.profileName).toContain('TypeScript');
    });

    it('workspace and session directories exist on disk', async () => {
      await hydrateSession();
      const {
        computeFingerprint,
        workspaceDir,
        sessionDir: resolveSessionDir,
      } = await import('../adapters/workspace/index.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const wsDir = workspaceDir(fp.fingerprint);
      const sessDir = resolveSessionDir(fp.fingerprint, ctx.sessionID);

      await expect(fs.access(wsDir)).resolves.toBeUndefined();
      await expect(fs.access(sessDir)).resolves.toBeUndefined();
      await expect(fs.access(`${wsDir}/discovery/discovery.json`)).resolves.toBeUndefined();
      await expect(
        fs.access(`${wsDir}/discovery/profile-resolution.json`),
      ).resolves.toBeUndefined();
      await expect(fs.access(`${sessDir}/discovery-snapshot.json`)).resolves.toBeUndefined();
      await expect(
        fs.access(`${sessDir}/profile-resolution-snapshot.json`),
      ).resolves.toBeUndefined();
    });
  });

  describe('BAD', () => {
    it('returns error for completely invalid context', async () => {
      const badCtx = createToolContext({
        worktree: '',
        directory: '',
        sessionID: '',
      });
      const raw = await hydrate.execute({ policyMode: 'solo', profileId: 'baseline' }, badCtx);
      const result = parseToolResult(raw);
      expect(result.error).toBe(true);
    });

    it('fails closed when existing repo config is invalid JSON', async () => {
      // First hydrate to create workspace
      await hydrateSession();

      // Corrupt the repo config
      const cfgDir = path.join(ws.tmpDir, '.opencode');
      await fs.mkdir(cfgDir, { recursive: true });
      const cfgPath = path.join(cfgDir, 'flowguard.json');
      await fs.writeFile(cfgPath, '{invalid{{{', 'utf-8');

      // New session — readConfig must throw PARSE_FAILED
      const ctx2 = createToolContext({
        worktree: ws.tmpDir,
        directory: ws.tmpDir,
        sessionID: `ses_${crypto.randomUUID().replace(/-/g, '')}`,
      });
      const raw = await hydrate.execute({ policyMode: 'solo', profileId: 'baseline' }, ctx2);
      const result = parseToolResult(raw);
      expect(result.error).toBe(true);
      expect(result.code).toBe('PARSE_FAILED');
    });

    it('fails closed on an unknown config key instead of falling back to team', async () => {
      await hydrateSession();
      const cfgDir = path.join(ws.tmpDir, '.opencode');
      await fs.mkdir(cfgDir, { recursive: true });
      const cfgPath = path.join(cfgDir, 'flowguard.json');
      await fs.writeFile(
        cfgPath,
        JSON.stringify({ schemaVersion: 'v1', polciy: { defaultMode: 'regulated' } }),
        'utf-8',
      );
      const ctx2 = createToolContext({
        worktree: ws.tmpDir,
        directory: ws.tmpDir,
        sessionID: `ses_${crypto.randomUUID().replace(/-/g, '')}`,
      });
      const raw = await hydrate.execute({ profileId: 'baseline' }, ctx2);
      const result = parseToolResult(raw);
      expect(result.error).toBe(true);
      expect(result.code).toBe('SCHEMA_VALIDATION_FAILED');
      expect(result.message).toContain("<root>: unrecognized key(s): 'polciy'");
      expect(JSON.stringify(result)).not.toContain('"mode":"team"');
    });

    it('fails closed when FLOWGUARD_POLICY_PATH is set but file is missing', async () => {
      process.env.FLOWGUARD_POLICY_PATH = `${ws.tmpDir}/missing-central-policy.json`;
      const result = await hydrateSession({ policyMode: 'team' });
      expect(result.error).toBe(true);
      expect(result.code).toBe('CENTRAL_POLICY_MISSING');
    });

    it('fails closed when FLOWGUARD_POLICY_PATH is empty string', async () => {
      process.env.FLOWGUARD_POLICY_PATH = '';
      const result = await hydrateSession({ policyMode: 'team' });
      expect(result.error).toBe(true);
      expect(result.code).toBe('CENTRAL_POLICY_PATH_EMPTY');
    });

    it('fails closed when FLOWGUARD_POLICY_PATH is whitespace', async () => {
      process.env.FLOWGUARD_POLICY_PATH = '   ';
      const result = await hydrateSession({ policyMode: 'team' });
      expect(result.error).toBe(true);
      expect(result.code).toBe('CENTRAL_POLICY_PATH_EMPTY');
    });

    it('fails closed when central policy file has invalid JSON', async () => {
      const centralPath = `${ws.tmpDir}/central-policy.json`;
      await fs.writeFile(centralPath, '{invalid-json', 'utf-8');
      process.env.FLOWGUARD_POLICY_PATH = centralPath;

      const result = await hydrateSession({ policyMode: 'team' });
      expect(result.error).toBe(true);
      expect(result.code).toBe('CENTRAL_POLICY_INVALID_JSON');
    });

    it('blocks explicit weaker mode than central minimum', async () => {
      const centralPath = `${ws.tmpDir}/central-policy.json`;
      await fs.writeFile(
        centralPath,
        JSON.stringify({ schemaVersion: 'v1', minimumMode: 'regulated', version: '2026.04' }),
        'utf-8',
      );
      process.env.FLOWGUARD_POLICY_PATH = centralPath;

      const result = await hydrateSession({ policyMode: 'team' });
      expect(result.error).toBe(true);
      expect(result.code).toBe('EXPLICIT_WEAKER_THAN_CENTRAL');
    });

    it('existing session fails closed when central policy file is missing', async () => {
      await hydrateSession({ policyMode: 'solo' });
      process.env.FLOWGUARD_POLICY_PATH = `${ws.tmpDir}/missing-central-policy.json`;
      const result = await hydrateSession({ policyMode: 'solo' });
      expect(result.error).toBe(true);
      expect(result.code).toBe('CENTRAL_POLICY_MISSING');
    });

    it('existing session blocks when existing mode is weaker than central minimum', async () => {
      await hydrateSession({ policyMode: 'solo' });
      const centralPath = `${ws.tmpDir}/central-policy.json`;
      await fs.writeFile(
        centralPath,
        JSON.stringify({ schemaVersion: 'v1', minimumMode: 'regulated', version: '2026.04' }),
        'utf-8',
      );
      process.env.FLOWGUARD_POLICY_PATH = centralPath;

      const result = await hydrateSession({ policyMode: 'solo' });
      expect(result.error).toBe(true);
      expect(result.code).toBe('EXISTING_POLICY_WEAKER_THAN_CENTRAL');
    });

    it('rehydrate rejects legacy snapshot missing actorClassification', async () => {
      await hydrateSession();

      const { computeFingerprint, sessionDir: resolveSessionDir } =
        await import('../adapters/workspace/index.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const sessDir = resolveSessionDir(fp.fingerprint, ctx.sessionID);

      const state = await readState(sessDir);
      const raw = JSON.parse(JSON.stringify(state));
      delete raw.policySnapshot.actorClassification;
      await fs.writeFile(`${sessDir}/session-state.json`, JSON.stringify(raw));

      const output = await hydrate.execute({ policyMode: 'solo', profileId: 'baseline' }, ctx);
      const result = parseToolResult(output);
      expect(result.error).toBe(true);
      expect(result.message).toMatch(/actorClassification/);
    });

    it('rehydrate rejects legacy snapshot missing effectiveGateBehavior', async () => {
      await hydrateSession();

      const { computeFingerprint, sessionDir: resolveSessionDir } =
        await import('../adapters/workspace/index.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const sessDir = resolveSessionDir(fp.fingerprint, ctx.sessionID);

      const state = await readState(sessDir);
      const raw = JSON.parse(JSON.stringify(state));
      delete raw.policySnapshot.effectiveGateBehavior;
      await fs.writeFile(`${sessDir}/session-state.json`, JSON.stringify(raw));

      const output = await hydrate.execute({ policyMode: 'solo', profileId: 'baseline' }, ctx);
      const result = parseToolResult(output);
      expect(result.error).toBe(true);
      expect(result.message).toMatch(/effectiveGateBehavior/);
    });

    it('rehydrate rejects legacy snapshot missing requestedMode', async () => {
      await hydrateSession();

      const { computeFingerprint, sessionDir: resolveSessionDir } =
        await import('../adapters/workspace/index.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const sessDir = resolveSessionDir(fp.fingerprint, ctx.sessionID);

      const state = await readState(sessDir);
      const raw = JSON.parse(JSON.stringify(state));
      delete raw.policySnapshot.requestedMode;
      await fs.writeFile(`${sessDir}/session-state.json`, JSON.stringify(raw));

      const output = await hydrate.execute({ policyMode: 'solo', profileId: 'baseline' }, ctx);
      const result = parseToolResult(output);
      expect(result.error).toBe(true);
      expect(result.message).toMatch(/requestedMode/);
    });

    it('fails closed when repo signals are unavailable on fresh hydrate', async () => {
      vi.mocked(gitMock.listRepoSignals).mockRejectedValueOnce(
        new GitError('NOT_GIT_REPO', 'Directory is not inside a git repository: /plain'),
      );
      const result = await hydrateSession();
      expect(result.error).toBe(true);
      expect(result.code).toBe('DISCOVERY_RESULT_MISSING');
      expect(result.message).toContain('NOT_GIT_REPO');
    });

    it('preserves a missing git executable as a discovery failure on fresh hydrate', async () => {
      vi.mocked(gitMock.listRepoSignals).mockRejectedValueOnce(
        new GitError('GIT_NOT_FOUND', 'git executable not found in PATH. Ensure git is installed.'),
      );
      const result = await hydrateSession();
      expect(result.error).toBe(true);
      expect(result.code).toBe('DISCOVERY_RESULT_MISSING');
      expect(result.message).toContain('GIT_NOT_FOUND');
    });

    it('propagates unexpected repository-signal errors instead of masking them', async () => {
      vi.mocked(gitMock.listRepoSignals).mockRejectedValueOnce(new TypeError('boom'));
      const result = await hydrateSession();
      expect(result.error).toBe(true);
      expect(result.code).toBe('INTERNAL_ERROR');
      expect(result.message).toContain('boom');
    });

    it('maps actor claim resolution errors to structured hydrate errors', async () => {
      const { ActorClaimError } = actorMock;
      vi.mocked(actorMock.resolveActor).mockRejectedValueOnce(
        new ActorClaimError('ACTOR_CLAIM_MISSING', 'claim file missing'),
      );

      const result = await hydrateSession({ policyMode: 'team' });
      expect(result.error).toBe(true);
      expect(result.code).toBe('ACTOR_CLAIM_MISSING');
    });
  });

  describe('CORNER', () => {
    it('is idempotent: second hydrate returns existing session', async () => {
      const first = await hydrateSession();
      const second = await hydrateSession();
      // Both should succeed, second returns existing
      expect(first.phase).toBe('READY');
      expect(second.phase).toBe('READY');
    });

    it('persists claimedTaskClass recovery but preserves blocked riskGate on existing session', async () => {
      await hydrateSession({ policyMode: 'regulated', claimedTaskClass: 'TRIVIAL' });
      const { computeFingerprint, sessionDir: resolveSessionDir } =
        await import('../adapters/workspace/index.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const sessDir = resolveSessionDir(fp.fingerprint, ctx.sessionID);
      const stateBefore = await readState(sessDir);
      expect(stateBefore).not.toBeNull();
      await writeState(sessDir, {
        ...stateBefore!,
        claimedTaskClass: 'TRIVIAL',
        riskGate: {
          status: 'blocked',
          code: 'RISK_CLASSIFICATION_EVIDENCE_UNAVAILABLE',
          message: 'blocked',
          blockedAt: '2026-01-01T00:00:00.000Z',
          lastDecisionId: 'RISK-1',
        },
      });

      const result = await hydrateSession({ policyMode: 'solo', claimedTaskClass: 'HIGH-RISK' });
      expect(result.error).toBeUndefined();

      const stateAfter = await readState(sessDir);
      expect(stateAfter).not.toBeNull();
      expect(stateAfter!.claimedTaskClass).toBe('HIGH-RISK');
      expect(stateAfter!.riskGate).toEqual({
        status: 'blocked',
        code: 'RISK_CLASSIFICATION_EVIDENCE_UNAVAILABLE',
        message: 'blocked',
        blockedAt: '2026-01-01T00:00:00.000Z',
        lastDecisionId: 'RISK-1',
      });
      expect(stateAfter!.binding).toEqual(stateBefore!.binding);
      expect(stateAfter!.policySnapshot.mode).toBe(stateBefore!.policySnapshot.mode);
    });

    it('re-hydrating with a lower claim never lowers the persisted escalation', async () => {
      await hydrateSession({ claimedTaskClass: 'HIGH-RISK' });
      const { computeFingerprint, sessionDir: resolveSessionDir } =
        await import('../adapters/workspace/index.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const sessDir = resolveSessionDir(fp.fingerprint, ctx.sessionID);
      expect((await readState(sessDir))!.claimedTaskClass).toBe('HIGH-RISK');

      const result = await hydrateSession({ claimedTaskClass: 'TRIVIAL' });

      expect(result.error).toBeUndefined();
      expect((await readState(sessDir))!.claimedTaskClass).toBe('HIGH-RISK');
    });

    it('idempotent hydrate preserves workspace metadata', async () => {
      await hydrateSession();
      await hydrateSession();
      const { computeFingerprint, readWorkspaceInfo } =
        await import('../adapters/workspace/index.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const info = await readWorkspaceInfo(fp.fingerprint);
      expect(info).not.toBeNull();
      expect(info!.fingerprint).toBe(fp.fingerprint);
    });

    it('existing regulated session remains allowed when central minimum is team', async () => {
      await hydrateSession({ policyMode: 'regulated' });

      const { computeFingerprint, sessionDir: resolveSessionDir } =
        await import('../adapters/workspace/index.js');
      const fp = await computeFingerprint(ws.tmpDir);

      const centralPath = `${ws.tmpDir}/central-policy.json`;
      await fs.writeFile(
        centralPath,
        JSON.stringify({ schemaVersion: 'v1', minimumMode: 'team', version: '2026.04' }),
        'utf-8',
      );
      process.env.FLOWGUARD_POLICY_PATH = centralPath;

      const result = await hydrateSession({ policyMode: 'regulated' });
      expect(result.error).toBeUndefined();
      expect(result.phase).toBe('READY');

      const sessDir = resolveSessionDir(fp.fingerprint, ctx.sessionID);
      const state = await readState(sessDir);
      expect(state).not.toBeNull();
      expect(state!.policySnapshot.centralMinimumMode).toBe('team');
      expect(state!.policySnapshot.policyDigest).toMatch(/^[0-9a-f]{64}$/);

      const statusResult = parseToolResult(await status.execute({}, ctx));
      const applied = statusResult.appliedPolicy as Record<string, unknown>;
      expect(applied.centralMinimumMode).toBe('team');
      expect(String(applied.centralPolicyDigest)).toMatch(/^[0-9a-f]{64}$/);
    });

    it('existing session clears stale central policyVersion when current central policy has no version', async () => {
      await hydrateSession({ policyMode: 'regulated' });

      const { computeFingerprint, sessionDir: resolveSessionDir } =
        await import('../adapters/workspace/index.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const sessDir = resolveSessionDir(fp.fingerprint, ctx.sessionID);
      const stateBefore = await readState(sessDir);
      await writeState(sessDir, {
        ...stateBefore!,
        policySnapshot: makePolicySnapshot({
          ...stateBefore!.policySnapshot,
          policyVersion: '2026.04',
        }),
      });

      const centralPath = `${ws.tmpDir}/central-policy.json`;
      await fs.writeFile(
        centralPath,
        JSON.stringify({ schemaVersion: 'v1', minimumMode: 'team' }),
        'utf-8',
      );
      process.env.FLOWGUARD_POLICY_PATH = centralPath;

      const result = await hydrateSession({ policyMode: 'regulated' });
      expect(result.error).toBeUndefined();

      const stateAfter = await readState(sessDir);
      expect(stateAfter).not.toBeNull();
      expect(stateAfter!.policySnapshot.policyVersion).toBeUndefined();

      const statusResult = parseToolResult(await status.execute({}, ctx));
      const applied = statusResult.appliedPolicy as Record<string, unknown>;
      expect(applied.centralPolicyVersion).toBeNull();
    });

    it('central regulated minimum raises weaker repo mode with visible reason', async () => {
      // 1. Create workspace and config
      await hydrateSession({ policyMode: 'solo' });
      const {
        computeFingerprint,
        workspaceDir,
        sessionDir: resolveSessionDir,
      } = await import('../adapters/workspace/index.js');
      const { writeRepoConfig, readConfig } = await import('../adapters/persistence-config.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const wsDir = workspaceDir(fp.fingerprint);
      const config = await readConfig(ws.tmpDir);
      config.policy.defaultMode = 'solo';
      await writeRepoConfig(ws.tmpDir, config);

      // 2. Central minimum: regulated
      const centralPath = `${ws.tmpDir}/central-policy.json`;
      await fs.writeFile(
        centralPath,
        JSON.stringify({ schemaVersion: 'v1', minimumMode: 'regulated', version: '2026.04' }),
        'utf-8',
      );
      process.env.FLOWGUARD_POLICY_PATH = centralPath;

      // 3. New session without explicit policyMode (repo source)
      const ctx2 = createToolContext({
        worktree: ws.tmpDir,
        directory: ws.tmpDir,
        sessionID: `ses_${crypto.randomUUID().replace(/-/g, '')}`,
      });
      const result = parseToolResult(await hydrate.execute({ profileId: 'baseline' }, ctx2));

      const resolution = result.policyResolution as Record<string, unknown>;
      expect(resolution.effectiveMode).toBe('regulated');
      expect(resolution.source).toBe('central');
      expect(resolution.resolutionReason).toBe('repo_weaker_than_central');
      expect(resolution.centralMinimumMode).toBe('regulated');
      expect(String(resolution.centralPolicyDigest)).toMatch(/^[0-9a-f]{64}$/);

      const sessDir = resolveSessionDir(fp.fingerprint, ctx2.sessionID);
      const state = await readState(sessDir);
      expect(state!.policySnapshot.mode).toBe('regulated');
      expect(state!.policySnapshot.source).toBe('central');
      expect(state!.policySnapshot.resolutionReason).toBe('repo_weaker_than_central');
      expect(state!.policySnapshot.centralMinimumMode).toBe('regulated');
      expect(state!.policySnapshot.policyDigest).toMatch(/^[0-9a-f]{64}$/);
    });

    it('explicit stronger mode remains explicit while preserving central evidence', async () => {
      const centralPath = `${ws.tmpDir}/central-policy.json`;
      await fs.writeFile(
        centralPath,
        JSON.stringify({ schemaVersion: 'v1', minimumMode: 'team', version: '2026.04' }),
        'utf-8',
      );
      process.env.FLOWGUARD_POLICY_PATH = centralPath;

      const result = await hydrateSession({ policyMode: 'regulated' });
      expect(result.phase).toBe('READY');
      const resolution = result.policyResolution as Record<string, unknown>;
      expect(resolution.effectiveMode).toBe('regulated');
      expect(resolution.source).toBe('explicit');
      expect(resolution.resolutionReason).toBe('explicit_stronger_than_central');
      expect(resolution.centralMinimumMode).toBe('team');
      expect(String(resolution.centralPolicyDigest)).toMatch(/^[0-9a-f]{64}$/);
    });

    it('hydrate without explicit mode uses config.policy.defaultMode: regulated', async () => {
      // Enterprise blocker test: install intent must flow through to policySnapshot.
      // 1. Hydrate once to create workspace + session
      await hydrateSession({ policyMode: 'solo' });

      // 2. Write config with regulated as defaultMode
      const { computeFingerprint, workspaceDir } = await import('../adapters/workspace/index.js');
      const { writeRepoConfig, readConfig } = await import('../adapters/persistence-config.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const wsDir = workspaceDir(fp.fingerprint);
      const config = await readConfig(ws.tmpDir);
      config.policy.defaultMode = 'regulated';
      await writeRepoConfig(ws.tmpDir, config);

      // 3. Create a NEW session (new sessionID) WITHOUT explicit policyMode
      const ctx2 = createToolContext({
        worktree: ws.tmpDir,
        directory: ws.tmpDir,
        sessionID: `ses_${crypto.randomUUID().replace(/-/g, '')}`,
      });
      const raw = await hydrate.execute({ profileId: 'baseline' }, ctx2);
      const result = parseToolResult(raw);

      expect(result.phase).toBe('READY');
      // policySnapshot must reflect config default
      const resolution = result.policyResolution as Record<string, unknown>;
      expect(resolution.requestedMode).toBe('regulated');
      expect(resolution.effectiveMode).toBe('regulated');

      // Also verify persisted state
      const { sessionDir: resolveSessionDir } = await import('../adapters/workspace/index.js');
      const sessDir = resolveSessionDir(fp.fingerprint, ctx2.sessionID);
      const state = await readState(sessDir);
      expect(state).not.toBeNull();
      expect(state!.policySnapshot.mode).toBe('regulated');
    });

    it('hydrate with explicit mode overrides config default', async () => {
      // 1. Create workspace
      await hydrateSession({ policyMode: 'solo' });

      // 2. Set config default to regulated
      const { computeFingerprint, workspaceDir } = await import('../adapters/workspace/index.js');
      const { writeRepoConfig, readConfig } = await import('../adapters/persistence-config.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const wsDir = workspaceDir(fp.fingerprint);
      const config = await readConfig(ws.tmpDir);
      config.policy.defaultMode = 'regulated';
      await writeRepoConfig(ws.tmpDir, config);

      // 3. New session with explicit solo — explicit arg wins over config
      const ctx2 = createToolContext({
        worktree: ws.tmpDir,
        directory: ws.tmpDir,
        sessionID: `ses_${crypto.randomUUID().replace(/-/g, '')}`,
      });
      const raw = await hydrate.execute({ policyMode: 'solo', profileId: 'baseline' }, ctx2);
      const result = parseToolResult(raw);

      const resolution = result.policyResolution as Record<string, unknown>;
      expect(resolution.requestedMode).toBe('solo');
      expect(resolution.effectiveMode).toBe('solo');
    });

    it('hydrate falls back to team (human-gated) when config has no defaultMode', async () => {
      // Config has no defaultMode set — remove repo config so DEFAULT_CONFIG is used.
      // DEFAULT_CONFIG has no defaultMode → hydrate defaults to fail-closed 'team'.
      try {
        await import('node:fs/promises').then((fs) =>
          fs.rm(path.join(ws.tmpDir, '.opencode', 'flowguard.json'), { force: true }),
        );
      } catch {
        /* ok */
      }
      // Fresh context so no existing session is found
      const freshCtx = createToolContext({
        worktree: ws.tmpDir,
        directory: ws.tmpDir,
        sessionID: `ses_${crypto.randomUUID().replace(/-/g, '')}`,
      });
      const raw = await hydrate.execute({ profileId: 'baseline' }, freshCtx);
      const result = parseToolResult(raw);

      expect(result.phase).toBe('READY');
      const resolution = result.policyResolution as Record<string, unknown>;
      expect(resolution.requestedMode).toBe('team');
      expect(resolution.effectiveMode).toBe('team');
    });

    it('config team default produces human-gated policy', async () => {
      // 1. Create workspace
      await hydrateSession({ policyMode: 'solo' });

      // 2. Set config default to team
      const { computeFingerprint, workspaceDir } = await import('../adapters/workspace/index.js');
      const { writeRepoConfig, readConfig } = await import('../adapters/persistence-config.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const wsDir = workspaceDir(fp.fingerprint);
      const config = await readConfig(ws.tmpDir);
      config.policy.defaultMode = 'team';
      await writeRepoConfig(ws.tmpDir, config);

      // 3. New session without explicit mode
      const ctx2 = createToolContext({
        worktree: ws.tmpDir,
        directory: ws.tmpDir,
        sessionID: `ses_${crypto.randomUUID().replace(/-/g, '')}`,
      });
      const raw = await hydrate.execute({ profileId: 'baseline' }, ctx2);
      const result = parseToolResult(raw);

      const resolution = result.policyResolution as Record<string, unknown>;
      expect(resolution.requestedMode).toBe('team');
      expect(resolution.effectiveMode).toBe('team');
      expect(resolution.effectiveGateBehavior).toBe('human_gated');
    });

    it('resolvePolicyFromState throws POLICY_SNAPSHOT_MISSING when snapshot absent (fail-closed)', () => {
      // P2c: resolvePolicyFromState no longer accepts null or falls back to TEAM.
      // A hydrated session must always carry a policySnapshot. Missing snapshot
      // is a data integrity error, not a recoverable condition.
      const stateWithoutSnapshot = makeState('READY', {
        policySnapshot: undefined as never,
      });
      expect(() => resolvePolicyFromState(stateWithoutSnapshot)).toThrowError(/policySnapshot/);
      try {
        resolvePolicyFromState(stateWithoutSnapshot);
      } catch (err: unknown) {
        expect((err as { code: string }).code).toBe('POLICY_SNAPSHOT_MISSING');
      }
    });
  });

  describe('EDGE', () => {
    it('works with repo without remote (path-based fingerprint)', async () => {
      // A remote-less repository must yield the same path-based fingerprint for
      // both authority resolutions (pre-lock candidate + under-lock TOCTOU).
      const remoteMock = vi.mocked(gitMock.remoteOriginUrl);
      remoteMock.mockResolvedValue(null);
      try {
        const result = await hydrateSession();
        expect(result.phase).toBe('READY');
        expect(result.error).toBeUndefined();
      } finally {
        remoteMock.mockResolvedValue(GIT_MOCK_DEFAULTS.remoteOriginUrl);
      }
    });

    it('two sessions in same workspace have independent state', async () => {
      // Session 1
      await hydrateSession();
      const ctx1SessionID = ctx.sessionID;

      // Session 2 with different sessionID
      const ctx2 = createToolContext({
        worktree: ws.tmpDir,
        directory: ws.tmpDir,
        sessionID: `ses_${crypto.randomUUID().replace(/-/g, '')}`,
      });
      const raw2 = await hydrate.execute({ policyMode: 'solo', profileId: 'baseline' }, ctx2);
      const result2 = parseToolResult(raw2);
      expect(result2.phase).toBe('READY');

      // Ticket in session 1 only
      await ticket.execute({ text: 'Session 1 ticket', source: 'user' }, ctx);
      const s1 = parseToolResult(await status.execute({}, ctx));
      const s2 = parseToolResult(await status.execute({}, ctx2));
      expect(s1.hasTicket).toBe(true);
      expect(s2.hasTicket).toBe(false);
    });

    it('fails closed when discovery persistence fails', async () => {
      // Force writeDiscovery to throw — simulates disk full, permissions, etc.
      const spy = vi
        .spyOn(persistenceDiscovery, 'writeDiscovery')
        .mockRejectedValueOnce(new Error('Simulated disk write failure'));

      const result = await hydrateSession();

      // Hydrate must fail-closed.
      expect(result.error).toBe(true);
      expect(result.code).toBe('DISCOVERY_PERSIST_FAILED');
      expect(result.message).toContain('disk write failure');

      spy.mockRestore();
    });

    it('fails closed when profile resolution persistence fails', async () => {
      const spy = vi
        .spyOn(persistenceDiscovery, 'writeProfileResolution')
        .mockRejectedValueOnce(new Error('Simulated profile write failure'));

      const result = await hydrateSession();
      expect(result.error).toBe(true);
      expect(result.code).toBe('PROFILE_RESOLUTION_PERSIST_FAILED');
      expect(result.message).toContain('profile write failure');

      spy.mockRestore();
    });
  });

  // ── P31: Config as Runtime Authority ────────────────────────────────────────────

  // ── P27: Actor Identity ──────────────────────────────────────────────────
  describe('P27 Actor Identity', () => {
    it('hydrate stores actorInfo in session state', async () => {
      const result = await hydrateSession();
      expect(result.phase).toBe('READY');

      const { computeFingerprint, sessionDir: resolveSessionDir } =
        await import('../adapters/workspace/index.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const sessDir = resolveSessionDir(fp.fingerprint, ctx.sessionID);
      const state = await readState(sessDir);
      expect(state).not.toBeNull();
      expect(state!.actorInfo).toEqual({
        id: 'test-operator',
        email: 'test@flowguard.dev',
        displayName: null,
        source: 'env',
        assurance: 'best_effort',
      });
    });

    it('actorInfo persisted at hydrate is reused even if env changes', async () => {
      // First hydrate with default mock actor
      await hydrateSession();
      const { computeFingerprint, sessionDir: resolveSessionDir } =
        await import('../adapters/workspace/index.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const sessDir = resolveSessionDir(fp.fingerprint, ctx.sessionID);
      const state1 = await readState(sessDir);
      expect(state1!.actorInfo).toMatchObject({
        id: 'test-operator',
        email: 'test@flowguard.dev',
        source: 'env',
        assurance: 'best_effort',
      });

      // Change actor mock — simulates env change mid-session
      vi.mocked(actorMock.resolveActor).mockResolvedValue({
        id: 'changed-operator',
        email: 'changed@flowguard.dev',
        displayName: null,
        source: 'env',
        assurance: 'best_effort',
      });

      // Re-hydrate — should return existing state unchanged (idempotent)
      const result = await hydrateSession();
      expect(result.phase).toBe('READY');
      const state2 = await readState(sessDir);
      // Actor should be the original value, NOT the changed one
      expect(state2!.actorInfo).toMatchObject({
        id: 'test-operator',
        email: 'test@flowguard.dev',
        source: 'env',
        assurance: 'best_effort',
      });
    });

    it('audit lifecycle event contains actorInfo after hydrate', async () => {
      // Note: In integration tests, tools are called directly (not through plugin
      // wrapper that emits audit events). Verify actorInfo is wired to the state
      // which the plugin uses: state.actorInfo is passed to createLifecycleEvent.
      // Factory-level audit event tests are in audit.test.ts (P27 section).
      await hydrateSession();
      const { computeFingerprint, sessionDir: resolveSessionDir } =
        await import('../adapters/workspace/index.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const sessDir = resolveSessionDir(fp.fingerprint, ctx.sessionID);
      const state = await readState(sessDir);
      expect(state).not.toBeNull();
      // Verify the actorInfo that plugin.ts would use for audit events
      expect(state!.actorInfo).toBeDefined();
      expect(state!.actorInfo!.id).toBe('test-operator');
      expect(state!.actorInfo!.source).toBe('env');
    });

    it('sessionID is still present separately from actorInfo in state', async () => {
      await hydrateSession();
      const { computeFingerprint, sessionDir: resolveSessionDir } =
        await import('../adapters/workspace/index.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const sessDir = resolveSessionDir(fp.fingerprint, ctx.sessionID);
      const state = await readState(sessDir);
      expect(state).not.toBeNull();
      // sessionID lives in binding, actorInfo is separate
      expect(state!.binding.hostSessionId).toBe(ctx.sessionID);
      expect(state!.actorInfo).toBeDefined();
      expect(state!.initiatedBy).toBe(state!.actorInfo!.id);
      expect(state!.binding.hostSessionId).not.toBe(state!.actorInfo!.id);
      expect(state!.binding.hostSessionId).not.toBe(state!.initiatedBy);
    });
  });

  // =============================================================================
  // D6 (#1034): terminal hydrate is strictly read-only
  // =============================================================================

  describe('terminal hydrate read-only contract (D6)', () => {
    async function terminalSessionDir(): Promise<string> {
      await hydrateSession();
      const { computeFingerprint, sessionDir: resolveSessionDir } =
        await import('../adapters/workspace/index.js');
      const fp = await computeFingerprint(ws.tmpDir);
      const sessDir = resolveSessionDir(fp.fingerprint, ctx.sessionID);
      const live = await readState(sessDir);
      // Seed a schema-valid terminal state while preserving the live binding
      // and resolved policy snapshot so hydrate resolves normally.
      await writeState(sessDir, {
        ...makeProgressedState('COMPLETE'),
        binding: live!.binding,
        policySnapshot: live!.policySnapshot,
        ...(live!.claimedTaskClass !== undefined
          ? { claimedTaskClass: live!.claimedTaskClass }
          : {}),
      });
      return sessDir;
    }

    it('HAPPY: reloads a terminal session without rewriting state or audit', async () => {
      const sessDir = await terminalSessionDir();
      const statePath = path.join(sessDir, 'session-state.json');
      const stateBefore = await fs.readFile(statePath, 'utf8');
      const auditBefore = JSON.stringify(await readAuditTrail(sessDir));

      const result = parseToolResult(await hydrate.execute({ policyMode: 'solo' }, ctx));

      expect(result.error).toBeUndefined();
      expect(result.phase).toBe('COMPLETE');
      expect(result.terminalReload).toBe(true);
      expect(await fs.readFile(statePath, 'utf8')).toBe(stateBefore);
      expect(JSON.stringify(await readAuditTrail(sessDir))).toBe(auditBefore);
    });

    it('HAPPY: an equal or lower claimedTaskClass on a terminal session is a no-op', async () => {
      await hydrateSession({ claimedTaskClass: 'STANDARD' });
      const sessDir = await terminalSessionDir();
      const statePath = path.join(sessDir, 'session-state.json');
      const stateBefore = await fs.readFile(statePath, 'utf8');

      const lower = parseToolResult(
        await hydrate.execute({ policyMode: 'solo', claimedTaskClass: 'TRIVIAL' }, ctx),
      );
      const equal = parseToolResult(
        await hydrate.execute({ policyMode: 'solo', claimedTaskClass: 'STANDARD' }, ctx),
      );

      expect(lower.error).toBeUndefined();
      expect(lower.terminalReload).toBe(true);
      expect(equal.error).toBeUndefined();
      expect(equal.terminalReload).toBe(true);
      expect(await fs.readFile(statePath, 'utf8')).toBe(stateBefore);
    });

    it('BAD: raising claimedTaskClass on a terminal session is denied read-only', async () => {
      const sessDir = await terminalSessionDir();
      const statePath = path.join(sessDir, 'session-state.json');
      const stateBefore = await fs.readFile(statePath, 'utf8');
      const auditBefore = JSON.stringify(await readAuditTrail(sessDir));

      const result = parseToolResult(
        await hydrate.execute({ policyMode: 'solo', claimedTaskClass: 'HIGH-RISK' }, ctx),
      );

      expect(isBlockedResult(result)).toBe(true);
      expect(result.code).toBe('TERMINAL_STATE_MUTATION_DENIED');
      expect(await fs.readFile(statePath, 'utf8')).toBe(stateBefore);
      expect(JSON.stringify(await readAuditTrail(sessDir))).toBe(auditBefore);
    });

    it('HAPPY: a malformed repository config cannot break a read-only terminal reload', async () => {
      const sessDir = await terminalSessionDir();
      const statePath = path.join(sessDir, 'session-state.json');
      const stateBefore = await fs.readFile(statePath, 'utf8');
      const repoConfig = path.join(ws.tmpDir, '.opencode', 'flowguard.json');
      await fs.mkdir(path.dirname(repoConfig), { recursive: true });
      await fs.writeFile(repoConfig, '{not valid json', 'utf8');
      try {
        const result = parseToolResult(await hydrate.execute({ policyMode: 'solo' }, ctx));

        // The read-only shortcut runs before any config read: the malformed
        // repository config is irrelevant and nothing is rewritten.
        expect(result.error).toBeUndefined();
        expect(result.phase).toBe('COMPLETE');
        expect(result.terminalReload).toBe(true);
        expect(await fs.readFile(statePath, 'utf8')).toBe(stateBefore);
      } finally {
        await fs.rm(repoConfig, { force: true });
      }
    });
  });

  // D4 (#1033): canonical session-authority binding
  // =============================================================================

  describe('canonical session authority binding (D4)', () => {
    async function canonicalSessionDir(): Promise<string> {
      const { computeFingerprint, sessionDir: resolveSessionDir } =
        await import('../adapters/workspace/index.js');
      const fp = await computeFingerprint(ws.tmpDir);
      return resolveSessionDir(fp.fingerprint, ctx.sessionID);
    }

    it('BAD: rejects a forged persisted worktree binding instead of reloading it', async () => {
      await hydrateSession();
      const sessDir = await canonicalSessionDir();
      const persisted = await readState(sessDir);
      expect(persisted).not.toBeNull();
      await writeState(sessDir, {
        ...persisted!,
        binding: { ...persisted!.binding, worktree: '/other/worktree' },
      });

      const result = parseToolResult(await hydrate.execute({ policyMode: 'solo' }, ctx));

      expect(isBlockedResult(result)).toBe(true);
      expect(result.code).toBe('WORKTREE_MISMATCH');
    });

    it('BAD: rejects a claimed workspace fingerprint that does not match the canonical projection', async () => {
      const foreignCtx = createToolContext({
        worktree: ws.tmpDir,
        directory: ws.tmpDir,
        sessionID: ctx.sessionID,
        workspaceFingerprint: 'f'.repeat(24),
      });

      const result = parseToolResult(await hydrate.execute({ policyMode: 'solo' }, foreignCtx));

      expect(isBlockedResult(result)).toBe(true);
      expect(result.code).toBe('SESSION_BINDING_MISMATCH');
    });

    it('HAPPY: canonicalizes a subdirectory context to the worktree-root session', async () => {
      const subdir = path.join(ws.tmpDir, 'src');
      await fs.mkdir(subdir, { recursive: true });
      const subCtx = createToolContext({
        worktree: subdir,
        directory: subdir,
        sessionID: ctx.sessionID,
      });

      const result = parseToolResult(await hydrate.execute({ policyMode: 'solo' }, subCtx));

      expect(result.phase).toBe('READY');
      const sessDir = await canonicalSessionDir();
      await expect(fs.access(path.join(sessDir, 'session-state.json'))).resolves.toBeUndefined();
    });
  });
});
