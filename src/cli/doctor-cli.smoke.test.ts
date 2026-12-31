/**
 * @module cli/doctor-cli.smoke.test
 * @description Build-dependent smoke tests for the `doctor` CLI exit code (#423).
 *
 * doctor() validates the shipped `dist/` executable surface of the *running*
 * FlowGuard package (package.json `bin` SSOT). A successful `main(['doctor'])`
 * exit therefore requires a built `dist/` — these assertions belong in the
 * build-dependent `smoke` project, not the no-build `unit` project (see
 * vitest.config.ts project taxonomy). The config-health logic itself is covered
 * build-independently in install-doctor.test.ts and install-cli.test.ts.
 *
 * @test-policy HAPPY, EDGE — full-doctor success exit-code paths over built dist.
 */

import { describe, it, expect, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { mkdirSync } from 'node:fs';
import { main } from './install.js';
import { tmpDir, createMockTarball, setupCliTestEnvironment } from './install-test-helpers.test.js';
import { withTestEnv } from '../integration/test-helpers.js';

// ─── Mock: child_process ──────────────────────────────────────────────────────
// Stubs auto-install/version probes and the plugin-import execSync so doctor's
// config-health path is exercised without spawning real processes. The shipped-
// executable check reads the real built dist via node:fs (NOT mocked). Inlined
// (not via childProcessMockFactory) because vi.mock is hoisted above imports.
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

setupCliTestEnvironment();

describe('cli/main doctor exit code (build-dependent, #423)', () => {
  describe('HAPPY', () => {
    it('returns 0 for doctor after install (repo scope)', async () => {
      const tarball = await createMockTarball();
      await main(['install', '--install-scope', 'repo', '--core-tarball', tarball]);
      const code = await main(['doctor', '--install-scope', 'repo']);
      expect(code).toBe(0);
    });

    it.each(['opencode', 'claude-code', 'codex'] as const)(
      'strict installation gate passes after a correct %s install while keeping readiness NOT_VERIFIED',
      async (host) => {
        const tarball = await createMockTarball();
        await main([
          'install',
          '--host',
          host,
          '--install-scope',
          'repo',
          '--core-tarball',
          tarball,
        ]);
        expect(await main(['doctor', '--host', host, '--install-scope', 'repo'])).toBe(0);
        expect(await main(['doctor', '--host', host, '--install-scope', 'repo', '--strict'])).toBe(
          0,
        );
      },
    );
  });

  describe('EDGE', () => {
    it.each([
      ['opencode', 'repo'],
      ['opencode', 'global'],
      ['claude-code', 'repo'],
      ['claude-code', 'global'],
      ['codex', 'repo'],
      ['codex', 'global'],
    ] as const)(
      'fails the real doctor CLI for missing, empty, whitespace, malformed and unknown-key configs (%s/%s)',
      async (host, scope) => {
        const home = path.join(tmpDir, `home-${host}-${scope}`);
        const opencodeDir = path.join(tmpDir, `opencode-${scope}`);
        const claudeDir = path.join(tmpDir, `claude-${scope}`);
        const restore = withTestEnv({
          HOME: home,
          OPENCODE_CONFIG_DIR: scope === 'global' ? opencodeDir : path.join(tmpDir, '.opencode'),
          CLAUDE_CONFIG_DIR: claudeDir,
        });
        try {
          const tarball = await createMockTarball();
          expect(
            await main([
              'install',
              '--host',
              host,
              '--install-scope',
              scope,
              '--core-tarball',
              tarball,
              '--no-restart-host',
            ]),
          ).toBe(0);

          const target =
            host === 'opencode'
              ? scope === 'global'
                ? opencodeDir
                : path.join(tmpDir, '.opencode')
              : host === 'claude-code'
                ? scope === 'global'
                  ? claudeDir
                  : path.join(tmpDir, '.claude')
                : scope === 'global'
                  ? path.join(home, '.codex', 'plugins', 'flowguard')
                  : path.join(tmpDir, '.agents', 'plugins', 'flowguard');
          const configPath = path.join(target, 'flowguard.json');
          await fs.rm(configPath, { force: true });
          for (const strict of [false, true]) {
            expect(
              await main([
                'doctor',
                '--host',
                host,
                '--install-scope',
                scope,
                ...(strict ? ['--strict'] : []),
              ]),
              `${host}/${scope} missing config strict=${String(strict)}`,
            ).toBe(1);
          }

          for (const [label, content] of [
            ['empty', ''],
            ['whitespace', '   \n'],
            ['malformed JSON', '{'],
            [
              'unknown key',
              JSON.stringify({
                schemaVersion: 'v1',
                policy: { defaultMode: 'team', unknownPolicyKey: true },
              }),
            ],
          ] as const) {
            await fs.writeFile(configPath, content, 'utf-8');
            for (const strict of [false, true]) {
              expect(
                await main([
                  'doctor',
                  '--host',
                  host,
                  '--install-scope',
                  scope,
                  ...(strict ? ['--strict'] : []),
                ]),
                `${host}/${scope} ${label} strict=${String(strict)}`,
              ).toBe(1);
            }
          }
        } finally {
          restore();
        }
      },
    );

    it('doctor returns 0 when only warn checks present (no errors)', async () => {
      const tarball = await createMockTarball();
      await main(['install', '--install-scope', 'repo', '--core-tarball', tarball]);
      // Native customer configuration requires no global mandates or task rewrites.
      const ocPath = path.join(tmpDir, 'opencode.json');
      await fs.writeFile(
        ocPath,
        JSON.stringify(
          {
            plugins: ['customer-plugin'],
            instructions: ['CUSTOM.md'],
          },
          null,
          2,
        ),
        'utf-8',
      );
      const code = await main(['doctor', '--install-scope', 'repo']);
      // Runtime acceptance remains an honest warning, not an invented activation PASS.
      expect(code).toBe(0);
      // Strict is an installation/configuration gate; operational runtime/trust
      // warnings remain NOT_VERIFIED and do not fail a correct installation.
      expect(await main(['doctor', '--strict', '--install-scope', 'repo'])).toBe(0);
    });

    it('doctor --strict fails an installation/configuration warning', async () => {
      const tarball = await createMockTarball();
      await main(['install', '--install-scope', 'repo', '--core-tarball', tarball]);
      const agentPath = path.join(tmpDir, '.opencode', 'agents', 'flowguard-reviewer.md');
      await fs.writeFile(agentPath, '# missing frontmatter\n', 'utf-8');
      expect(await main(['doctor', '--install-scope', 'repo'])).toBe(0);
      expect(await main(['doctor', '--strict', '--install-scope', 'repo'])).toBe(1);
    });
    it('returns 1 for obsolete FlowGuard registration instead of treating it as a warning', async () => {
      await main([
        'install',
        '--install-scope',
        'repo',
        '--core-tarball',
        await createMockTarball(),
      ]);
      await fs.writeFile(path.join(tmpDir, 'opencode.json'), '{"plugin":["flowguard-audit"]}');
      expect(await main(['doctor', '--install-scope', 'repo'])).toBe(1);
    });
  });
});
