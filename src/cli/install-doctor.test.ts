/**
 * @module cli/install-doctor.test
 * @description Tests for the doctor() CLI function and its check subroutines.
 * @test-policy HAPPY, BAD, CORNER, EDGE, PERF — all five categories present.
 */

import { describe, it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import {
  install,
  uninstall,
  doctor,
  hasNonFlowGuardInstructions,
  FLOWGUARD_INSTRUCTION_ENTRIES,
} from './install.js';
import { checkPluginActivation } from './doctor-plugin.js';
import { checkLastSessionHandshake } from './doctor-handshake.js';
import {
  COMMANDS,
  MANDATES_FILENAME,
  mandatesInstructionEntry,
  PLUGIN_RELATIVE_PATH,
} from './templates.js';
import { measureAsync } from '../test-policy.js';
import { SHIPPED_EXECUTABLE_CHECK } from './install-types.js';
import { checkShippedExecutables } from './doctor-executables.js';
import { checkBuildInfo } from './doctor-build-info.js';
import {
  VERSION,
  tmpDir,
  repoArgs,
  globalArgs,
  createMockTarball,
  setupCliTestEnvironment,
} from './install-test-helpers.test.js';
import { withTestEnv } from '../integration/test-helpers.js';
import { FIXED_TIME, makeState, PLAN_REVIEW_ASSURANCE } from '../fixtures.js';
import { writeState } from '../adapters/persistence.js';
import { initWorkspace, writeSessionPointer } from '../adapters/workspace/init.js';

// ─── Mock: child_process ──────────────────────────────────────────────────────
vi.mock('node:child_process', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:child_process')>();
  const mockImpl = (
    cmd: string,
    args?: string[] | { cwd?: string; stdio?: unknown; timeout?: number },
    opts?: { cwd?: string; stdio?: unknown; timeout?: number },
  ) => {
    const isVersion =
      typeof cmd === 'string' &&
      (cmd.includes('--version') || (Array.isArray(args) && args[0] === '--version'));
    if (isVersion) return Buffer.from('1.0.0\n');
    const cwd =
      (typeof opts === 'object' && opts?.cwd) ||
      (typeof args === 'object' && !Array.isArray(args) && args?.cwd);
    if (cwd) {
      const corePath = path.join(cwd, 'node_modules', '@flowguard', 'core');
      mkdirSync(corePath, { recursive: true });
      return Buffer.from('');
    }
    return Buffer.from('');
  };
  return {
    ...original,
    execFileSync: vi.fn(mockImpl),
    execSync: vi.fn(mockImpl),
  };
});

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    readFile: vi.fn((...args: Parameters<typeof actual.readFile>) => actual.readFile(...args)),
    unlink: vi.fn((...args: Parameters<typeof actual.unlink>) => actual.unlink(...args)),
  };
});

setupCliTestEnvironment();

// ─── doctor ───────────────────────────────────────────────────────────────────

describe('cli/doctor', () => {
  // ─── HAPPY ─────────────────────────────────────────────────
  describe('HAPPY', () => {
    it('all checks pass after fresh install', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      const checks = await doctor(repoArgs({ action: 'doctor' }));
      // This test validates installed config/trust artifacts in the target dir,
      // NOT the FlowGuard package's own shipped-binary surface: the mock core is
      // vendored without real dist/ bins and the dev tree's dist/ is a gitignored
      // build artifact, so shipped-executable checks are covered separately in
      // doctor-executables.test.ts and filtered out here.
      const fileChecks = checks.filter(
        (c) =>
          !c.file.startsWith('trust://') &&
          c.check !== SHIPPED_EXECUTABLE_CHECK &&
          c.check !== 'opencode-native-v2-installation' &&
          !c.check?.startsWith('policy-') &&
          !c.file.includes('build-info.json'),
      );
      const allOk = fileChecks.every((c) => c.status === 'ok');
      expect(allOk).toBe(true);
      const activation = checks.find((c) => c.file === 'trust://opencode/activation');
      expect(activation?.status).toBe('warn');
      expect(activation?.detail).toContain('/reload forces rediscovery');
      expect(activation?.detail).toContain('activation remains NOT_VERIFIED');
      expect(activation?.detail).not.toContain('restart still required');
    });

    it('reports Claude Code trust and capability projection without claiming runtime activation', async () => {
      const tarball = await createMockTarball();
      await install(
        repoArgs({ coreTarball: tarball, installPlatform: 'claude-code', force: true }),
      );

      const checks = await doctor(repoArgs({ action: 'doctor', installPlatform: 'claude-code' }));

      expect(checks.some((c) => c.file.includes(path.join('.claude', 'flowguard-plugin')))).toBe(
        true,
      );
      const runtime = checks.find((c) => c.file === 'trust://claude-code/runtime');
      expect(runtime?.status).toBe('info');
      expect(runtime?.detail).toContain('NOT_VERIFIED_RUNTIME');
      const approval = checks.find((c) => c.file === 'trust://claude-code/approval-primitive');
      expect(approval?.detail).toContain('FlowGuard /review-decision');
    });

    it('reports Codex trust caveats, marketplace status, and native load as not verified', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball, installPlatform: 'codex', force: true }));

      const checks = await doctor(repoArgs({ action: 'doctor', installPlatform: 'codex' }));

      const runtime = checks.find((c) => c.file === 'trust://codex/runtime');
      expect(runtime?.detail).toContain('NOT_VERIFIED_NATIVE_LOAD');
      const hooks = checks.find((c) => c.file === 'trust://codex/hook-semantics');
      expect(hooks?.detail).toContain('[features].plugin_hooks = true');
      expect(hooks?.detail).toContain('/hooks trust review');
      const receipt = checks.filter((c) => c.file === 'trust://codex/receipt-preservation');
      expect(receipt.some((c) => c.detail?.includes('not preserved by host transport'))).toBe(true);
      const marketplace = checks.find((c) => c.file.endsWith('marketplace.json'));
      expect(marketplace?.detail).toContain('INSTALLED_AND_REGISTERED');
    });

    it('HAPPY: validates instructions from opencode.jsonc with comments', async () => {
      const tarball = await createMockTarball();
      await fs.writeFile(
        path.join(tmpDir, 'opencode.jsonc'),
        `{
  // OpenCode project config
  "instructions": []
}`,
        'utf-8',
      );
      await install(repoArgs({ coreTarball: tarball }));

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const ocCheck = checks.find(
        (c) => c.file.endsWith('opencode.jsonc') && c.check === 'opencode-native-v2-installation',
      );
      expect(ocCheck).toBeDefined();
      expect(ocCheck?.status).toBe('warn');
    });

    it('returns the current native installation check count', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      const checks = await doctor(repoArgs({ action: 'doctor' }));
      // Derive the shipped-executable count from the same package.json bin SSOT
      // doctor uses, so adding a bin entry does not require touching this magic sum.
      const executableChecks = checkShippedExecutables().length;
      const buildInfoChecks = checkBuildInfo().length;
      const expectedChecks =
        Object.keys(COMMANDS).length + 10 + 12 + 1 + executableChecks + buildInfoChecks + 3;
      expect(checks.length).toBe(expectedChecks);
    });
  });

  // ─── BAD ───────────────────────────────────────────────────
  describe('BAD', () => {
    it('reports missing files on empty dir', async () => {
      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const missing = checks.filter((c) => c.status === 'missing');
      expect(missing.length).toBeGreaterThan(0);
    });

    it('BAD: malformed opencode.jsonc reports explicit JSONC error', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      const jsoncPath = path.join(tmpDir, 'opencode.jsonc');
      await fs.writeFile(jsoncPath, '{ "instructions": [ }', 'utf-8');

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const errorCheck = checks.find(
        (c) => c.file.endsWith('opencode.jsonc') && c.status === 'error',
      );
      expect(errorCheck?.detail).toContain('Cannot validate');
    });

    it('reports error not missing for native plugin read failures including Buffer paths', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));

      const toolPath = path.join(tmpDir, '.opencode', PLUGIN_RELATIVE_PATH);
      const realImpl = vi.mocked(fs.readFile).getMockImplementation()!;
      vi.mocked(fs.readFile).mockImplementation((...args: Parameters<typeof fs.readFile>) => {
        const p =
          args[0] instanceof Buffer
            ? args[0].toString()
            : typeof args[0] === 'string'
              ? args[0]
              : (args[0] as URL).pathname;
        if (p.replace(/\\/g, '/').includes(PLUGIN_RELATIVE_PATH))
          return Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' }));
        return realImpl(...args);
      });

      try {
        const checks = await doctor(repoArgs({ action: 'doctor' }));
        const toolCheck = checks.find(
          (c) => c.file === toolPath || c.file.replace(/\\/g, '/').includes(PLUGIN_RELATIVE_PATH),
        );
        expect(toolCheck).toBeDefined();
        expect(toolCheck!.status).toBe('error');
      } finally {
        vi.mocked(fs.readFile).mockImplementation(realImpl);
      }
    });

    it('reports error not missing when plugin wrapper is unreadable (EACCES)', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));

      const pluginPath = path.join(tmpDir, '.opencode', PLUGIN_RELATIVE_PATH);
      const realImpl = vi.mocked(fs.readFile).getMockImplementation()!;
      vi.mocked(fs.readFile).mockImplementation((...args: Parameters<typeof fs.readFile>) => {
        const p = typeof args[0] === 'string' ? args[0] : String(args[0]);
        if (p.replace(/\\/g, '/').includes(PLUGIN_RELATIVE_PATH))
          return Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' }));
        return realImpl(...args);
      });

      try {
        const checks = await doctor(repoArgs({ action: 'doctor' }));
        const pluginCheck = checks.find(
          (c) => c.file && c.file.replace(/\\/g, '/').includes(PLUGIN_RELATIVE_PATH),
        );
        expect(pluginCheck).toBeDefined();
        expect(pluginCheck!.status).toBe('error');
      } finally {
        vi.mocked(fs.readFile).mockImplementation(realImpl);
      }
    });

    it('reports error not missing when package.json is unreadable (EACCES)', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));

      const pkgPath = path.join(tmpDir, '.opencode', 'package.json');
      const realImpl = vi.mocked(fs.readFile).getMockImplementation()!;
      vi.mocked(fs.readFile).mockImplementation((...args: Parameters<typeof fs.readFile>) => {
        const p = typeof args[0] === 'string' ? args[0] : String(args[0]);
        if (p.replace(/\\/g, '/').includes('.opencode/package.json'))
          return Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' }));
        return realImpl(...args);
      });

      try {
        const checks = await doctor(repoArgs({ action: 'doctor' }));
        const pkgCheck = checks.find(
          (c) => c.file && c.file.replace(/\\/g, '/').includes('.opencode/package.json'),
        );
        expect(pkgCheck).toBeDefined();
        expect(pkgCheck!.status).toBe('error');
      } finally {
        vi.mocked(fs.readFile).mockImplementation(realImpl);
      }
    });

    it('reports error not missing when command wrapper is unreadable (EACCES)', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));

      const cmdPath = path.join(tmpDir, '.opencode', 'commands', 'plan.md');
      const realImpl = vi.mocked(fs.readFile).getMockImplementation()!;
      vi.mocked(fs.readFile).mockImplementation((...args: Parameters<typeof fs.readFile>) => {
        const p = typeof args[0] === 'string' ? args[0] : String(args[0]);
        if (p.replace(/\\/g, '/').includes('commands/plan.md'))
          return Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' }));
        return realImpl(...args);
      });

      try {
        const checks = await doctor(repoArgs({ action: 'doctor' }));
        const cmdCheck = checks.find(
          (c) => c.file && c.file.replace(/\\/g, '/').includes('commands/plan.md'),
        );
        expect(cmdCheck).toBeDefined();
        expect(cmdCheck!.status).toBe('error');
      } finally {
        vi.mocked(fs.readFile).mockImplementation(realImpl);
      }
    });

    it('reports error not missing when opencode.json is unreadable (EACCES)', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));

      const opencodePath = path.join(tmpDir, 'opencode.json');
      await fs.writeFile(opencodePath, '{}');
      const realImpl = vi.mocked(fs.readFile).getMockImplementation()!;
      vi.mocked(fs.readFile).mockImplementation((...args: Parameters<typeof fs.readFile>) => {
        const p = typeof args[0] === 'string' ? args[0] : String(args[0]);
        // Match opencode.json at project root, not inside .opencode/
        const norm = p.replace(/\\/g, '/');
        if (norm.endsWith('/opencode.json') && !norm.includes('.opencode/'))
          return Promise.reject(Object.assign(new Error('EACCES'), { code: 'EACCES' }));
        return realImpl(...args);
      });

      try {
        const checks = await doctor(repoArgs({ action: 'doctor' }));
        const ocCheck = checks.find((c) => c.file && c.file.includes('opencode.json'));
        expect(ocCheck).toBeDefined();
        expect(ocCheck!.status).toBe('error');
      } finally {
        vi.mocked(fs.readFile).mockImplementation(realImpl);
      }
    });
  });

  // ─── CORNER ────────────────────────────────────────────────
  describe('CORNER', () => {
    it('detects a modified native plugin', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      const toolPath = path.join(tmpDir, '.opencode', PLUGIN_RELATIVE_PATH);
      await fs.writeFile(toolPath, '// tampered content', 'utf-8');

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const toolCheck = checks.find((c) =>
        c.file.replace(/\\/g, '/').endsWith(PLUGIN_RELATIVE_PATH),
      );
      expect(toolCheck?.status).toBe('modified');
    });

    // ─── P12 ──────────────────────────────────────────────────
    it('P12: missing plugin file reports missing', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      const pluginPath = path.join(tmpDir, '.opencode', PLUGIN_RELATIVE_PATH);
      await fs.unlink(pluginPath);

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const pluginCheck = checks.find((c) =>
        c.file.replace(/\\/g, '/').endsWith(PLUGIN_RELATIVE_PATH),
      );
      expect(pluginCheck?.status).toBe('missing');
    });

    async function initGitRoot(): Promise<string> {
      const root = await fs.realpath(await fs.mkdtemp(path.join(tmpDir, 'handshake-root-')));
      const actual =
        await vi.importActual<typeof import('node:child_process')>('node:child_process');
      actual.execFileSync('git', ['init', '-q'], { cwd: root });
      return root;
    }

    it('P12: pending obligation without handshake reports error', async () => {
      const configDir = path.join(tmpDir, '.config', 'opencode');
      await fs.mkdir(configDir, { recursive: true });
      const restoreEnv = withTestEnv({ OPENCODE_CONFIG_DIR: configDir });
      try {
        const root = await initGitRoot();
        const sessionId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
        const workspace = await initWorkspace(root, sessionId);
        const baseObligation = PLAN_REVIEW_ASSURANCE.obligations[0];
        if (!baseObligation) throw new TypeError('missing fixture obligation');
        await writeState(
          workspace.sessionDir,
          makeState('READY', {
            id: sessionId,
            flowguardSessionId: sessionId,
            binding: {
              hostSessionId: sessionId,
              worktree: root,
              fingerprint: workspace.fingerprint,
              resolvedAt: FIXED_TIME,
            },
            reviewAssurance: {
              ...PLAN_REVIEW_ASSURANCE,
              obligations: [
                {
                  ...baseObligation,
                  status: 'pending',
                  pluginHandshakeAt: null,
                  invocationId: null,
                  fulfilledAt: null,
                  consumedAt: null,
                },
              ],
            },
          }),
        );
        await writeSessionPointer(workspace.fingerprint, sessionId, workspace.sessionDir);

        const checks = await checkLastSessionHandshake('global');
        expect(checks.length).toBeGreaterThan(0);
        const [check] = checks;
        if (!check) throw new TypeError('expected handshake check');
        expect(check.status).toBe('error');
        expect(check.detail).toContain('plugin handshake');
      } finally {
        restoreEnv();
      }
    });

    it('P12: checkLastSessionHandshake returns empty for repo scope', async () => {
      const checks = await checkLastSessionHandshake('repo');
      expect(checks).toEqual([]);
    });

    it('P12: invalid pointer (missing canonical fields) reports warn', async () => {
      const configDir = path.join(tmpDir, '.config', 'opencode');
      await fs.mkdir(configDir, { recursive: true });
      const restoreEnv = withTestEnv({ OPENCODE_CONFIG_DIR: configDir });

      try {
        await fs.writeFile(
          path.join(configDir, 'SESSION_POINTER.json'),
          JSON.stringify({ worktree: '/tmp/test' }),
          'utf-8',
        );
        const checks = await checkLastSessionHandshake('global');
        expect(checks.length).toBe(1);
        const [check] = checks;
        if (!check) throw new TypeError('expected handshake check');
        expect(check.status).toBe('warn');
        expect(check.detail).toContain('canonical pointer');
      } finally {
        restoreEnv();
      }
    });

    it('P12: valid pointer but missing session-state reports warn', async () => {
      const configDir = path.join(tmpDir, '.config', 'opencode');
      await fs.mkdir(configDir, { recursive: true });
      const restoreEnv = withTestEnv({ OPENCODE_CONFIG_DIR: configDir });

      try {
        const root = await initGitRoot();
        const sessionId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
        const workspace = await initWorkspace(root, sessionId);
        await writeSessionPointer(workspace.fingerprint, sessionId, workspace.sessionDir);

        const checks = await checkLastSessionHandshake('global');
        expect(checks.length).toBe(1);
        const [check] = checks;
        if (!check) throw new TypeError('expected handshake check');
        expect(check.status).toBe('warn');
        expect(check.detail).toContain('Session state');
      } finally {
        restoreEnv();
      }
    });

    it('detects modified flowguard-mandates.md (digest mismatch)', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      const mandatesPath = path.join(tmpDir, '.opencode', MANDATES_FILENAME);
      const original = await fs.readFile(mandatesPath, 'utf-8');
      const modified = original.replace(
        'You are a senior software engineering agent.',
        'You are a modified agent.',
      );
      const body = modified.split('\n\n').slice(1).join('\n\n');
      const digest = createHash('sha256').update(body, 'utf-8').digest('hex');
      await fs.writeFile(
        mandatesPath,
        modified.replace(/sha256:[a-f0-9]{64}/, `sha256:${digest}`),
        'utf-8',
      );

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const mandatesCheck = checks.find((c) => c.file.includes(MANDATES_FILENAME));
      expect(mandatesCheck?.status).toBe('modified');
      expect(mandatesCheck?.detail).toContain('digest mismatch');
    });

    it('detects unmanaged flowguard-mandates.md (no header)', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      const mandatesPath = path.join(tmpDir, '.opencode', MANDATES_FILENAME);
      await fs.writeFile(mandatesPath, '# Just a plain file\n', 'utf-8');

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const mandatesCheck = checks.find((c) => c.file.includes(MANDATES_FILENAME));
      expect(mandatesCheck?.status).toBe('unmanaged');
    });

    it('detects missing @flowguard/core in package.json', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      const pkgPath = path.join(tmpDir, '.opencode', 'package.json');
      const content = JSON.parse(await fs.readFile(pkgPath, 'utf-8'));
      delete content.dependencies['@flowguard/core'];
      await fs.writeFile(pkgPath, JSON.stringify(content, null, 2), 'utf-8');

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const pkgCheck = checks.find((c) => c.file.includes('package.json'));
      expect(pkgCheck?.status).toBe('error');
    });

    it('rejects obsolete global FlowGuard instructions instead of requiring them', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      const ocPath = path.join(tmpDir, 'opencode.json');
      const content = { instructions: [mandatesInstructionEntry('repo')] };
      await fs.writeFile(ocPath, JSON.stringify(content, null, 2), 'utf-8');

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const ocCheck = checks.find((c) => c.file.includes('opencode.json') && c.status === 'error');
      expect(ocCheck).toBeDefined();
      expect(ocCheck?.detail).toContain('fresh V2 install');
    });

    it('activation: reports warn — activation is NOT_VERIFIED (never claims supported)', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const compat = checks.find((c) => c.check === 'opencode-native-v2-installation');
      expect(compat).toBeDefined();
      expect(compat?.status).toBe('warn');
      expect(compat?.detail).toContain('INACTIVE parity');
      expect(compat?.detail).toContain('NOT_VERIFIED');
      expect(compat?.detail).toContain('does not activate');
      expect(compat?.detail).not.toContain('supported');
      expect(compat?.detail).not.toContain('instruction source configured');
    });

    it('activation: desktop-owned config reports warn (NOT_VERIFIED, not error)', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      const ocPath = path.join(tmpDir, 'opencode.json');
      const content: Record<string, unknown> = {};
      // Simulate a desktop-owned config (plugin field present).
      content.plugin = ['some-desktop-plugin'];
      await fs.writeFile(ocPath, JSON.stringify(content, null, 2), 'utf-8');

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const compat = checks.find((c) => c.check === 'opencode-native-v2-installation');
      expect(compat?.status).toBe('warn');
      expect(compat?.detail).toContain('does not activate');
      expect(compat?.detail).not.toContain('instruction source configured');
      expect(
        checks.some((c) => c.check === 'opencode-native-v2-installation' && c.status === 'error'),
      ).toBe(false);
    });

    it('does not classify customer AGENTS.md as a FlowGuard instruction', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      const ocPath = path.join(tmpDir, 'opencode.json');
      const content = { instructions: ['AGENTS.md'] };
      await fs.writeFile(ocPath, JSON.stringify(content, null, 2), 'utf-8');

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const configCheck = checks.find(
        (c) => c.file.includes('opencode.json') && c.status === 'warn',
      );
      expect(configCheck).toBeDefined();
    });

    it('reports missing config as error', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      await fs.unlink(path.join(tmpDir, '.opencode', 'flowguard.json'));

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const configCheck = checks.find((c) =>
        c.file.replace(/\\/g, '/').endsWith('/flowguard.json'),
      );
      expect(configCheck?.status).toBe('error');
      expect(configCheck?.detail).toContain('CONFIG_MISSING');
    });

    it('does not create workspace.json when only flowguard.json is missing', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));

      const { ensureWorkspace: findWs } = await import('../adapters/workspace/index.js');
      const { workspaceDir: wsDir } = await findWs(process.cwd());
      await fs.unlink(path.join(wsDir, 'workspace.json'));

      await doctor(repoArgs({ action: 'doctor' }));
      const recreated = existsSync(path.join(wsDir, 'workspace.json'));
      expect(recreated).toBe(false);
    });

    // ─── #106: scope-aware config check ───────────────────────
    it('#106: doctor --install-scope global with valid global config from inside a repo checks global', async () => {
      const tarball = await createMockTarball();
      // Install in repo scope (creates .opencode/flowguard.json)
      await install(repoArgs({ coreTarball: tarball }));
      // Also write a global config
      const { writeGlobalConfig } = await import('../adapters/persistence-config.js');
      const { DEFAULT_CONFIG } = await import('../config/flowguard-config.js');
      await writeGlobalConfig(structuredClone(DEFAULT_CONFIG));

      const checks = await doctor(globalArgs({ action: 'doctor' }));
      const configCheck = checks.find((c) =>
        c.file.replace(/\\/g, '/').endsWith('/flowguard.json'),
      );
      expect(configCheck).toBeDefined();
      expect(configCheck!.status).toBe('ok');
      // Should point to global path, not repo path
      expect(configCheck!.file.replace(/\\/g, '/')).not.toContain('.opencode/flowguard.json');
    });

    it('#106: doctor --install-scope global with missing global config reports CONFIG_MISSING even if cwd has repo config', async () => {
      const tarball = await createMockTarball();
      // Install in repo scope (creates .opencode/flowguard.json)
      await install(repoArgs({ coreTarball: tarball }));
      // Global config does NOT exist (tmpDir is OPENCODE_CONFIG_DIR, no flowguard.json there directly)
      // Note: install writes repo config to .opencode/flowguard.json, not global

      const checks = await doctor(globalArgs({ action: 'doctor' }));
      const configCheck = checks.find((c) => c.detail?.includes('CONFIG_MISSING'));
      expect(configCheck).toBeDefined();
      expect(configCheck!.status).toBe('error');
    });

    it('#106: doctor --install-scope repo with valid repo config reports ok', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const configCheck = checks.find((c) =>
        c.file.replace(/\\/g, '/').endsWith('/flowguard.json'),
      );
      expect(configCheck?.status).toBe('ok');
    });

    it('#106: doctor --install-scope repo with missing repo config reports CONFIG_MISSING', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      // Remove repo config
      await fs.unlink(path.join(tmpDir, '.opencode', 'flowguard.json'));

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const configCheck = checks.find((c) => c.detail?.includes('CONFIG_MISSING'));
      expect(configCheck).toBeDefined();
      expect(configCheck!.status).toBe('error');
    });

    it('#106: doctor --install-scope repo with missing repo config but valid global config still reports repo CONFIG_MISSING (no fallback)', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      // Write global config
      const { writeGlobalConfig } = await import('../adapters/persistence-config.js');
      const { DEFAULT_CONFIG } = await import('../config/flowguard-config.js');
      await writeGlobalConfig(structuredClone(DEFAULT_CONFIG));
      // Remove repo config
      await fs.unlink(path.join(tmpDir, '.opencode', 'flowguard.json'));

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const configCheck = checks.find((c) => c.detail?.includes('CONFIG_MISSING'));
      expect(configCheck).toBeDefined();
      expect(configCheck!.status).toBe('error');
      expect(configCheck!.detail).toContain('repo config');
    });

    // ─── #107: desktop task-hardening warning ──────────────────
    it('rejects duplicate obsolete FlowGuard configuration without endorsing task permissions', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      // Overwrite opencode.json to simulate desktop-owned config with plugin but no hardening
      const ocPath = path.join(tmpDir, 'opencode.json');
      await fs.writeFile(
        ocPath,
        JSON.stringify(
          {
            plugin: ['flowguard-audit'],
            instructions: [mandatesInstructionEntry('repo')],
          },
          null,
          2,
        ),
        'utf-8',
      );

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const conflict = checks.find(
        (c) => c.status === 'error' && c.detail?.includes('duplicate FlowGuard'),
      );
      expect(conflict).toBeDefined();
    });

    it('does not treat old task hardening as native plugin load proof', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      const ocPath = path.join(tmpDir, 'opencode.json');
      const content: Record<string, unknown> = {};
      content.plugin = ['flowguard-audit'];
      content.agent = {
        build: {
          permission: {
            task: { '*': 'deny', 'flowguard-reviewer': 'allow' },
          },
        },
      };
      await fs.writeFile(ocPath, JSON.stringify(content, null, 2), 'utf-8');

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const warnCheck = checks.find(
        (c) => c.status === 'warn' && c.detail?.includes('task hardening'),
      );
      expect(warnCheck).toBeUndefined();
      expect(
        checks.some((c) => c.status === 'error' && c.detail?.includes('duplicate FlowGuard')),
      ).toBe(true);
    });

    it('does not demand a global task-permission rewrite for native discovery', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      // Remove plugin field from opencode.json
      const ocPath = path.join(tmpDir, 'opencode.json');
      const content: Record<string, unknown> = {};
      delete content.plugin;
      await fs.writeFile(ocPath, JSON.stringify(content, null, 2), 'utf-8');

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const warnCheck = checks.find(
        (c) => c.status === 'warn' && c.detail?.includes('task hardening'),
      );
      expect(warnCheck).toBeUndefined();
    });

    it('keeps customer instructions without requiring task hardening', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      // Overwrite: no plugin field, but has non-FlowGuard instruction → desktop-owned
      const ocPath = path.join(tmpDir, 'opencode.json');
      await fs.writeFile(
        ocPath,
        JSON.stringify(
          {
            instructions: ['some-desktop-owned.md'],
          },
          null,
          2,
        ),
        'utf-8',
      );

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const warnCheck = checks.find(
        (c) => c.status === 'warn' && c.detail?.includes('task hardening'),
      );
      expect(warnCheck).toBeUndefined();
    });

    it('rejects an obsolete FlowGuard registration instead of requesting global mandate instructions', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      // Overwrite with desktop-owned config: has plugin, no instruction, no hardening
      const ocPath = path.join(tmpDir, 'opencode.json');
      await fs.writeFile(
        ocPath,
        JSON.stringify(
          {
            plugin: ['flowguard-audit'],
            instructions: [],
          },
          null,
          2,
        ),
        'utf-8',
      );

      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const warnCheck = checks.find(
        (c) => c.status === 'warn' && c.detail?.includes('task hardening'),
      );
      expect(checks.map((c) => c.status)).not.toContain('instruction_missing');
      expect(warnCheck).toBeUndefined();
      expect(
        checks.some((c) => c.status === 'error' && c.detail?.includes('duplicate FlowGuard')),
      ).toBe(true);
    });
  });

  // ─── EDGE ─────────────────────────────────────────────────
  describe('EDGE', () => {
    it('doctor after uninstall reports all missing', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      await uninstall(repoArgs({ action: 'uninstall' }));
      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const missing = checks.filter((c) => c.status === 'missing');
      expect(missing.length).toBeGreaterThanOrEqual(Object.keys(COMMANDS).length + 3);
    });

    it('doctor reports "defaults only" for fresh install config (not customized)', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const cfgCheck = checks.find((c) => c.file.includes('flowguard.json') && c.status === 'ok');
      expect(cfgCheck?.detail).toContain('defaults only');
    });

    it('EDGE: prefers opencode.jsonc over opencode.json for instruction checks', async () => {
      const tarball = await createMockTarball();
      await fs.writeFile(path.join(tmpDir, 'opencode.jsonc'), '{ "instructions": [] }', 'utf-8');
      await fs.writeFile(path.join(tmpDir, 'opencode.json'), '{ "instructions": [] }', 'utf-8');
      await install(repoArgs({ coreTarball: tarball }));

      const checks = await doctor(repoArgs({ action: 'doctor' }));

      expect(checks.some((c) => c.file.endsWith('opencode.jsonc') && c.status === 'warn')).toBe(
        true,
      );
      expect(checks.some((c) => c.file.endsWith('opencode.json') && c.status === 'ok')).toBe(false);
    });

    it('doctor reports CONFIG_MISSING after uninstall removes flowguard.json', async () => {
      const tarball = await createMockTarball();
      await install(repoArgs({ coreTarball: tarball }));
      await uninstall(repoArgs({ action: 'uninstall' }));
      const checks = await doctor(repoArgs({ action: 'doctor' }));
      const cfgCheck = checks.find(
        (c) => c.file.includes('flowguard.json') && c.detail?.includes('CONFIG_MISSING'),
      );
      expect(cfgCheck).toBeDefined();
    });
  });

  // ─── PERF ──────────────────────────────────────────────────
  describe('PERF', () => {
    it('doctor completes in < 200ms', async () => {
      await install(repoArgs());
      const { elapsedMs } = await measureAsync(async () => {
        await doctor(repoArgs({ action: 'doctor' }));
      });
      expect(elapsedMs).toBeLessThan(200);
    });
  });

  describe('SMOKE', () => {
    it('SMOKE: doctor returns all ok after JSONC-backed install', async () => {
      const tarball = await createMockTarball();
      await fs.writeFile(path.join(tmpDir, 'opencode.jsonc'), '{}', 'utf-8');
      await install(repoArgs({ coreTarball: tarball }));

      const checks = await doctor(repoArgs({ action: 'doctor' }));

      expect(
        checks
          .filter(
            (c) =>
              !c.file.startsWith('trust://') &&
              c.check !== SHIPPED_EXECUTABLE_CHECK &&
              c.check !== 'opencode-native-v2-installation' &&
              !c.check?.startsWith('policy-') &&
              !c.file.includes('build-info.json'),
          )
          .every((c) => c.status === 'ok'),
      ).toBe(true);
    });
  });

  describe('E2E', () => {
    it('E2E: doctor observes install and uninstall state for JSONC-backed repo', async () => {
      const tarball = await createMockTarball();
      await fs.writeFile(path.join(tmpDir, 'opencode.jsonc'), '{}', 'utf-8');

      await install(repoArgs({ coreTarball: tarball }));
      const installedChecks = await doctor(repoArgs({ action: 'doctor' }));
      expect(
        installedChecks
          .filter(
            (c) =>
              !c.file.startsWith('trust://') &&
              c.check !== SHIPPED_EXECUTABLE_CHECK &&
              c.check !== 'opencode-native-v2-installation' &&
              !c.check?.startsWith('policy-') &&
              !c.file.includes('build-info.json'),
          )
          .every((c) => c.status === 'ok'),
      ).toBe(true);

      await uninstall(repoArgs({ action: 'uninstall' }));
      const uninstalledChecks = await doctor(repoArgs({ action: 'doctor' }));
      expect(
        uninstalledChecks.some(
          (c) =>
            c.file.replace(/\\/g, '/').endsWith(PLUGIN_RELATIVE_PATH) && c.status === 'missing',
        ),
      ).toBe(true);
      expect(uninstalledChecks.some((c) => c.detail?.includes('CONFIG_MISSING'))).toBe(true);
    });
  });
});

// ─── hasNonFlowGuardInstructions ──────────────────────────────────────────────
describe('cli/hasNonFlowGuardInstructions', () => {
  it('returns false for empty array', () => {
    expect(hasNonFlowGuardInstructions([])).toBe(false);
  });

  it('distinguishes FlowGuard-owned entries from customer instructions', () => {
    expect(hasNonFlowGuardInstructions(['flowguard-mandates.md'])).toBe(false);
    expect(hasNonFlowGuardInstructions(['.opencode/flowguard-mandates.md'])).toBe(false);
    expect(hasNonFlowGuardInstructions(['AGENTS.md'])).toBe(true);
    expect(
      hasNonFlowGuardInstructions([
        'flowguard-mandates.md',
        '.opencode/flowguard-mandates.md',
        'AGENTS.md',
      ]),
    ).toBe(true);
  });

  it('returns true for non-FlowGuard entries', () => {
    expect(hasNonFlowGuardInstructions(['some-desktop-owned.md'])).toBe(true);
    expect(hasNonFlowGuardInstructions(['cursor-rules.md'])).toBe(true);
  });

  it('returns true when mixed with FlowGuard entries', () => {
    expect(hasNonFlowGuardInstructions(['flowguard-mandates.md', 'my-custom-rules.md'])).toBe(true);
  });

  it('uses exact match — substring of FlowGuard entry is desktop-owned', () => {
    // "my-flowguard-mandates-notes.md" contains "flowguard-mandates" as substring
    // but is NOT a FlowGuard-owned entry
    expect(hasNonFlowGuardInstructions(['my-flowguard-mandates-notes.md'])).toBe(true);
    expect(hasNonFlowGuardInstructions(['AGENTS.md.backup'])).toBe(true);
  });

  it('FLOWGUARD_INSTRUCTION_ENTRIES contains exactly the known entries', () => {
    expect(FLOWGUARD_INSTRUCTION_ENTRIES).toContain('flowguard-mandates.md');
    expect(FLOWGUARD_INSTRUCTION_ENTRIES).toContain('.opencode/flowguard-mandates.md');
    expect(FLOWGUARD_INSTRUCTION_ENTRIES).not.toContain('AGENTS.md');
    expect(FLOWGUARD_INSTRUCTION_ENTRIES).toHaveLength(2);
  });
});
