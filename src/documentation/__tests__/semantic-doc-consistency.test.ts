/**
 * @module documentation/__tests__/semantic-doc-consistency
 * @description Cross-document semantic consistency checks for release channels,
 * native host baseline references, archive/session lifecycle, and doctor output.
 *
 * @test-policy HAPPY, BAD, CORNER, EDGE
 */

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ARCHIVE_MANIFEST_SCHEMA_VERSION } from '../../archive/types.js';
import { formatDoctor, getUsage } from '../../cli/install-output.js';
import { TERMINAL, TRANSITIONS } from '../../machine/topology.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function read(relativePath: string): string {
  return readFileSync(join(REPO_ROOT, relativePath), 'utf-8').replace(/\r\n/g, '\n');
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(read(relativePath)) as T;
}

describe('semantic documentation consistency', () => {
  it('keeps release status consistent across README and product one-pager for the current Technical Preview', () => {
    const version = read('VERSION').trim();
    const readme = read('README.md');
    const onePager = read('PRODUCT_ONE_PAGER.md');
    const identity = read('PRODUCT_IDENTITY.md');

    expect(version).toBe('2.0.0-tp.4');
    expect(readme).toContain(`**Version:** ${version} – Technical Preview`);
    expect(readme).toContain(`**Current Technical Preview**`);
    expect(readme).toContain(`**${version} – Technical Preview**`);
    expect(readme).toContain('not recommended');
    expect(readme).not.toContain('(develop snapshot)');
    expect(readme).not.toContain('Current Development Snapshot');

    expect(onePager).toContain(`**Current Technical Preview:** **${version} – Technical Preview**`);
    expect(onePager).toContain('Previous published artifact:');
    expect(onePager).toContain('2.0.0-tp.3');
    expect(identity).toContain(`- **Current Technical Preview:** ${version}`);
    expect(identity).toContain(`- **Version:** ${version} – Technical Preview`);
    expect(identity).toContain('Previous Published Technical Preview:** 2.0.0-tp.3');

    for (const path of ['README.md', 'docs/index.md', 'docs/release-policy.md']) {
      expect(read(path), `${path} must link the documentation channel guide`).toContain(
        'documentation-channels.md',
      );
    }
    const channels = read('docs/documentation-channels.md');
    expect(channels).toContain('## Published Release Documentation');
    expect(channels).toContain('## Develop Snapshot Documentation');
    expect(channels).toContain('GitHub Releases');
    expect(channels).toContain('`VERSION`');
    expect(channels).toContain('is not the contract for any published');
    expect(channels).toContain('release-v2.0.0-tp.4.md');
    expect(channels).toContain('release-v2.0.0-tp.3.md');
  });

  it('separates current v2.0.0-tp.4 guidance, historical v2.0.0-tp.3 guidance, and local builds', () => {
    const readme = read('README.md');
    const publishedStart = readme.indexOf(
      '#### Path A — Technical Preview release artifact (`2.0.0-tp.4`)',
    );
    const localStart = readme.indexOf('#### Path B — Local build from the matching commit');
    const nextSection = readme.indexOf('### Developer / Dogfood Install from Source');
    expect(publishedStart).toBeGreaterThan(-1);
    expect(localStart).toBeGreaterThan(publishedStart);
    expect(nextSection).toBeGreaterThan(localStart);

    const published = readme.slice(publishedStart, localStart).replace(/\s+/g, ' ');
    const local = readme.slice(localStart, nextSection).replace(/\s+/g, ' ');
    expect(published).toContain('release-v2.0.0-tp.4.md');
    expect(published).toContain('flowguard-core-2.0.0-tp.4.tgz');
    expect(published).toContain('checksums.sha256');
    expect(published).toContain('same directory');
    expect(published).toContain('v2.0.0-tp.3');
    expect(published).toContain('not recommended');
    expect(local).toContain('matching commit');
    expect(local).toContain('--dry-run');
    expect(local).toContain('doctor --strict');
    expect(local).toContain('policy-preserving `--force`');
    expect(local).toContain('--allow-policy-downgrade');
    expect(local).toContain('v2.0.0-tp.4');

    const currentGuide = read('docs/release-v2.0.0-tp.4.md');
    expect(currentGuide).toContain(
      'https://github.com/koeppben23/governed-runtime/releases/tag/v2.0.0-tp.4',
    );
    expect(currentGuide).toContain('flowguard-core-2.0.0-tp.4.tgz');
    expect(currentGuide).toContain('EXPECTED_SHA256');
    expect(currentGuide).toContain('ACTUAL_SHA256');
    expect(currentGuide.indexOf('EXPECTED_SHA256')).toBeLessThan(
      currentGuide.indexOf('npx --package ./flowguard-core-2.0.0-tp.4.tgz'),
    );
    expect(currentGuide).toContain('OpenCode CLI/Server `2.2.5` on macOS arm64');
    expect(currentGuide).toContain('Node.js `22.22.2` is the recorded reference environment');
    expect(currentGuide).toContain('`cross-spawn` `7.1.2`');
    expect(currentGuide).toContain('2027-01-15');
    expect(currentGuide).toContain('not a vulnerability-free');
    expect(currentGuide).toContain('R2 remains');
    expect(currentGuide).toContain('R4 remains');
    expect(currentGuide).toContain('`/hydrate` only reloads an already authorized');
    expect(currentGuide).toContain('cannot activate');
    const currentCommands = [...currentGuide.matchAll(/```bash\n([\s\S]*?)```/g)]
      .map((match) => match[1] ?? '')
      .join('\n');
    expect(currentCommands).toContain(
      'npx --package ./flowguard-core-2.0.0-tp.4.tgz flowguard install',
    );
    expect(currentCommands).toContain(
      'npx --package ./flowguard-core-2.0.0-tp.4.tgz flowguard doctor',
    );
    expect(currentCommands).toContain(
      'npx --package ./flowguard-core-2.0.0-tp.4.tgz flowguard uninstall',
    );
    expect(currentCommands).toContain(
      'npx --package ./flowguard-core-2.0.0-tp.4.tgz flowguard inspect\n',
    );
    expect(currentCommands).toContain('flowguard inspect --session "$SESSION_ID"');
    expect(currentCommands).not.toContain('/hydrate');
    expect(currentGuide).toContain("SESSION_ID='paste-session-id-from-the-list'");
    const currentAllCodeBlocks = [...currentGuide.matchAll(/```[^\n]*\n([\s\S]*?)```/g)]
      .map((match) => match[1] ?? '')
      .join('\n');
    expect(currentAllCodeBlocks).toContain('/start');
    expect(currentAllCodeBlocks).not.toContain('/hydrate');

    const guide = read('docs/release-v2.0.0-tp.3.md');
    const normalizedGuide = guide.replace(/\s+/g, ' ');
    expect(guide).toContain(
      'https://github.com/koeppben23/governed-runtime/releases/tag/v2.0.0-tp.3',
    );
    expect(guide).toContain('flowguard-core-2.0.0-tp.3.tgz');
    expect(guide).toContain('EXPECTED_SHA256');
    expect(guide).toContain('ACTUAL_SHA256');
    expect(guide.indexOf('EXPECTED_SHA256')).toBeLessThan(
      guide.indexOf('npx --package ./flowguard-core-2.0.0-tp.3.tgz'),
    );
    expect(normalizedGuide).toContain('## What v2.0.0-tp.3 Does Not Include');
    expect(normalizedGuide).toContain('They are **not** available in `v2.0.0-tp.3`');
    expect(normalizedGuide).not.toContain('Node.js 20, 22, or 24');
    expect(normalizedGuide).toContain('Node.js **22.22.2** is the recorded reference environment');
    for (const dependency of [
      '`@effect/platform-node` 4.1.0',
      '`@effect/platform-node-shared` 4.1.0',
      '`undici` 8.13.1',
    ]) {
      expect(normalizedGuide, `release guide must cite ${dependency}`).toContain(dependency);
    }
    expect(normalizedGuide).toContain('require Node.js `>=22.19.0`');
    expect(normalizedGuide).toContain('Do not use Node.js 20 or Node.js 22 below 22.19.0');
    expect(normalizedGuide).toContain(
      'runtime compatibility with this artifact is not independently verified',
    );
    const executableCommands = [...guide.matchAll(/```bash\n([\s\S]*?)```/g)]
      .map((match) => match[1] ?? '')
      .join('\n');
    expect(executableCommands).not.toContain('--dry-run');
    expect(executableCommands).not.toContain('--strict');
    expect(executableCommands).not.toContain('--allow-policy-downgrade');
    expect(executableCommands).toContain(
      'npx --package ./flowguard-core-2.0.0-tp.3.tgz flowguard install',
    );
    expect(executableCommands).toContain(
      'npx --package ./flowguard-core-2.0.0-tp.3.tgz flowguard doctor',
    );
    expect(executableCommands).toContain(
      'npx --package ./flowguard-core-2.0.0-tp.3.tgz flowguard uninstall',
    );
    expect(normalizedGuide).toContain(
      '### 4. Activate Governance and Complete the First Governed Workflow',
    );
    expect(normalizedGuide).toContain(
      '`/start` → `/task` → `/plan` → `/approve` → `/implement` → `/approve` → `/export`',
    );
    expect(normalizedGuide).toContain('`/hydrate` only reloads an already authorized session');
    expect(normalizedGuide).toContain('cannot activate');
    expect(normalizedGuide).toContain('/status');
    expect(executableCommands).toContain(
      'npx --package ./flowguard-core-2.0.0-tp.3.tgz flowguard inspect\n',
    );
    expect(executableCommands).toContain('flowguard inspect --session "$SESSION_ID"');

    const installation = read('docs/installation.md').replace(/\s+/g, ' ');
    expect(installation).toContain('built from the matching commit');
    expect(installation).toContain(
      'The current `v2.0.0-tp.4` artifact is documented in the [version-bound release guide](./release-v2.0.0-tp.4.md)',
    );
    expect(installation).toContain('historical `v2.0.0-tp.3` artifact');
    expect(installation).toContain(
      'GitHub Releases hosts only published, version-bound release artifacts',
    );
    expect(installation).not.toContain(
      'Download `flowguard-core-{version}.tgz` and `checksums.sha256` from the [Releases page]',
    );

    for (const path of ['docs/installation.md', 'docs/quick-start.md', 'docs/index.md']) {
      const content = read(path);
      expect(content, `${path} must link the current release guide`).toContain(
        'release-v2.0.0-tp.4.md',
      );
      expect(content, `${path} must retain the historical release guide`).toContain(
        'release-v2.0.0-tp.3.md',
      );
    }
  });

  it('uses native /start activation in CLI help and policy documentation', () => {
    const usage = getUsage();
    expect(usage).toContain(
      'flowguard run --host opencode -- "Inspect the project without activating FlowGuard"',
    );
    expect(usage).not.toMatch(/flowguard run[^\n]*\/start/);
    expect(usage.split('\n').map((line) => line.trim())).toContain('/start team-ci');
    expect(usage).not.toContain('/hydrate');
    const policies = read('docs/policies.md');
    const setting = policies.slice(
      policies.indexOf('## Setting Policy Mode'),
      policies.indexOf('## Review Challenge Policy'),
    );
    expect(setting).toContain('/start regulated');
    expect(setting).not.toContain('/hydrate policyMode=');
    expect(setting).toContain('`/hydrate` only reloads an already authorized');
  });

  it('removes stale release-version examples from current product docs', () => {
    expect(read('docs/delivery-scope.md')).not.toContain('FlowGuard 1.2.0');
    const multiPlatform = read('docs/multi-platform-deployment.md');
    expect(multiPlatform).not.toContain('1.2.0-tp.1');
    expect(multiPlatform).toContain('FLOWGUARD_VERSION=2.0.0-tp.4');
    expect(read('PRODUCT_ONE_PAGER.md')).not.toContain('releases/tag/v2.0.0-tp.2');
  });

  it('consolidates native baseline values in the canonical baseline page and JSON authorities', () => {
    const api = readJson<{
      packages: Record<string, string>;
    }>('.sdk-baselines/opencode/version.json');
    const candidate = readJson<{
      package: string;
      version: string;
    }>('.sdk-baselines/opencode/cli-candidate.json');
    const historical = readJson<{
      package: string;
      version: string;
    }>('.sdk-baselines/opencode/host-version.json');
    const baseline = read('docs/native-host-baseline.md');

    for (const [pkg, version] of Object.entries(api.packages)) {
      expect(baseline, `missing ${pkg} authority value`).toContain(`\`${pkg}\``);
      expect(baseline, `missing ${pkg} version`).toContain(`\`${version}\``);
    }
    expect(baseline).toContain(`\`${candidate.package}\``);
    expect(baseline).toContain(`\`${candidate.version}\``);
    expect(baseline).toContain(`opencode v${candidate.version}`);
    expect(baseline).toContain('not ACTIVE product or Desktop certification');
    expect(baseline).toContain(`\`${historical.package}\``);
    expect(baseline).toContain(`\`${historical.version}\``);
    expect(baseline).toContain('**not V2 certification**');

    const installation = read('docs/installation.md');
    expect(installation).toContain('native-host-baseline.md');
    expect(installation).not.toContain('native API baseline: 2.6.7');

    const debugging = read('docs/development/debugging.md');
    expect(debugging).toContain('native-host-baseline.md');
    expect(debugging).not.toContain(`opencode v${candidate.version}`);
    expect(debugging).not.toContain('`@opencode/plugin` / `@opencode/client` 2.6.7');

    expect(read('docs/platform-limitations.md')).toContain('native-host-baseline.md');
    expect(read('docs/troubleshooting.md')).toContain(
      `npm install -g ${candidate.package}@${candidate.version}`,
    );
    expect(read('docs/ux/1196-desktop-product-slice.md')).not.toContain(
      "repository's current native API baseline",
    );
    const attackMatrix = read('docs/opencode-host-boundary-attack-matrix.md');
    expect(attackMatrix).toContain('Historical V1 finding');
    expect(attackMatrix).toContain('native-host-baseline.md');
    const mut4 = read('docs/development/mut4-host-completion.md');
    expect(mut4).toContain('Host at execution: OpenCode **1.19.3**');
    expect(mut4).not.toContain('pinned by `.sdk-baselines/opencode/host-version.json`');
    expect(mut4).toContain('native-host-baseline.md');
  });

  it('synchronizes archive manifest, digest fields, and terminal-session eligibility', () => {
    const archive = read('docs/archive.md');
    const trust = read('docs/trust-boundaries.md');
    const architectureMap = read('docs/development/architecture-map.md');

    for (const content of [archive, trust, architectureMap]) {
      expect(content).toContain(ARCHIVE_MANIFEST_SCHEMA_VERSION);
    }
    expect(trust).not.toContain('Archive manifest v2 folds');
    for (const field of [
      'schemaVersion',
      'layoutVersion',
      'sessionId',
      'fingerprint',
      'policyMode',
      'discoveryDigest',
      'auditChainHead',
      'auditEventCount',
    ]) {
      expect(trust, `trust boundary omits digest field ${field}`).toContain(`\`${field}\``);
      expect(archive, `archive integrity header omits digest field ${field}`).toContain(
        `\`${field}\``,
      );
    }

    const nonAbortedTerminal = [...TERMINAL].filter((phase) => phase !== 'ABORTED');
    expect(nonAbortedTerminal.length).toBeGreaterThan(0);
    for (const phase of nonAbortedTerminal) {
      expect(archive, `archive eligibility omits terminal phase ${phase}`).toContain(
        `\`${phase}\``,
      );
      expect(read('docs/commands.md'), `commands /archive omits terminal phase ${phase}`).toContain(
        `\`${phase}\``,
      );
    }
    expect(archive).toContain('Aborted sessions');
    expect(archive).not.toContain('When a session reaches COMPLETE phase');
    expect(read('docs/commands.md')).toContain('**Eligible phases:**');
    expect(read('docs/commands.md')).not.toMatch(/\*\*Phase:\*\* COMPLETE\n\*\*Creates:\*\*/);
    expect(read('docs/phases.md')).toContain('non-aborted terminal phases');

    const retention = read('docs/retention-recovery.md');
    expect(retention).toContain('terminal, non-aborted');
    expect(retention).toContain('aborted session is not exportable as a verifiable audit package');
    expect(retention).not.toContain('| 1    | `/review`');
    expect(retention).not.toContain('Archive or export according to phase');
    expect(retention).toContain('Run `/export`');
    expect(retention).toContain('admissible only in `EXPORT_READY`');
    expect(retention).toMatch(/Run `\/archive` only in terminal, non-aborted phases/);
    expect(retention).toContain('Preserve evidence for analysis only');
    expect(retention).toContain('retained for analysis only');
    const upgrade = read('docs/upgrade-rollback.md');
    expect(upgrade).toContain('run `/export` only in');
    expect(upgrade).not.toContain('Archive or export with the matching release');
    expect(archive).toContain('are not archivable');
    for (const document of [archive, retention]) {
      expect(document).toContain('regulated-{sessionId}.tar.gz');
      expect(document).toContain('export-{sessionId}.tar.gz');
    }

    expect(upgrade).not.toContain('pre-v10 state');
    expect(upgrade).toContain(ARCHIVE_MANIFEST_SCHEMA_VERSION);
    expect(upgrade).toContain('no in-place migration');
    expect(read('docs/commands.md')).not.toContain(
      '`verificationCandidates` are planner outputs only (never auto-executed by FlowGuard).',
    );
    expect(read('docs/commands.md')).toContain('VALIDATION automatically executes');
  });

  it('derives regulated completion semantics from topology and rejects approval-only completion docs', () => {
    const approvalTarget = TRANSITIONS.get('EVIDENCE_REVIEW')?.get('APPROVE');
    const exportTarget = TRANSITIONS.get('EXPORT_READY')?.get('EXPORT_MATERIALIZED');
    expect(approvalTarget).toBe('EXPORT_READY');
    expect(exportTarget).toBe('COMPLETE');
    const sequence = `EVIDENCE_REVIEW → APPROVE → ${approvalTarget} → EXPORT_MATERIALIZED → ${exportTarget}`;
    for (const path of ['docs/archive.md', 'docs/commands.md', 'docs/security-hardening.md']) {
      const content = read(path);
      expect(content, path).toContain(sequence);
      expect(content, path).not.toMatch(
        /EVIDENCE_REVIEW\s*(?:→|->)\s*APPROVE\s*(?:→|->)\s*COMPLETE/,
      );
    }
    const markdownFiles: string[] = ['README.md'];
    const collect = (directory: string): void => {
      for (const entry of readdirSync(join(REPO_ROOT, directory), { withFileTypes: true })) {
        const child = `${directory}/${entry.name}`;
        if (entry.isDirectory()) collect(child);
        else if (entry.name.endsWith('.md')) markdownFiles.push(child);
      }
    };
    collect('docs');
    for (const file of markdownFiles) {
      expect(read(file), file).not.toMatch(
        /EVIDENCE_REVIEW\s*(?:→|->)\s*APPROVE\s*(?:→|->)\s*COMPLETE/,
      );
    }
  });

  it('keeps documented doctor output aligned with the formatter contract', () => {
    const sample = formatDoctor(
      [
        { file: 'example-file', status: 'ok' },
        { file: 'trust://opencode/runtime', status: 'info', detail: 'not verified' },
        { file: 'policy-resolved', status: 'info', detail: 'resolved' },
      ],
      'opencode',
    );
    expect(sample).toContain('Installation and configuration checks:');
    expect(sample).toContain('Host registration, capabilities, and trust projection:');
    expect(sample).toContain('Readiness: installation/configuration checks do not prove');

    for (const path of ['docs/installation.md', 'docs/multi-platform-deployment.md']) {
      const content = read(path);
      expect(content, path).toContain('Installation and configuration checks:');
      expect(content, path).toContain('Host registration, capabilities, and trust projection:');
      expect(content, path).toContain(
        'Readiness: installation/configuration checks do not prove native host registration, plugin load, or governance activation.',
      );
      expect(content, path).not.toContain('Platform characteristics:');
      expect(content, path).toContain('Status: HEALTHY_WITH_WARNINGS');
      expect(content, path).toContain(
        'policy.configured — defaultMode=... configScope=... file=...',
      );
      expect(content, path).toContain(
        'policy.resolved — requested=... effective=... resolutionSource=... gate=... configScope=... file=...',
      );
    }
  });
});
