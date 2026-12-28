/**
 * @module documentation/__tests__/semantic-doc-consistency
 * @description Cross-document semantic consistency checks for release channels,
 * native host baseline references, archive/session lifecycle, and doctor output.
 *
 * @test-policy HAPPY, BAD, CORNER, EDGE
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ARCHIVE_MANIFEST_SCHEMA_VERSION } from '../../archive/types.js';
import { formatDoctor } from '../../cli/install-output.js';
import { TERMINAL } from '../../machine/topology.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function read(relativePath: string): string {
  return readFileSync(join(REPO_ROOT, relativePath), 'utf-8').replace(/\r\n/g, '\n');
}

function readJson<T>(relativePath: string): T {
  return JSON.parse(read(relativePath)) as T;
}

describe('semantic documentation consistency', () => {
  it('keeps release status consistent across README and product one-pager without conflating the develop snapshot', () => {
    const version = read('VERSION').trim();
    const readme = read('README.md');
    const onePager = read('PRODUCT_ONE_PAGER.md');
    const identity = read('PRODUCT_IDENTITY.md');

    const readmeRelease = readme.match(
      /\|\s*\*\*Released Technical Preview\*\*\s*\|\s*\[`([^`]+)`\]\(([^)]+)\),?\s*published\s+([0-9-]+)/,
    );
    expect(readmeRelease, 'README release status row').not.toBeNull();
    const onePagerRelease = onePager.match(
      /\*\*Released Technical Preview:\*\*\s*\[([^\]]+)\]\(([^)]+)\)\s*\(([0-9-]+)\)/,
    );
    expect(onePagerRelease, 'PRODUCT_ONE_PAGER release status').not.toBeNull();

    const [, readmeVersion, readmeUrl, readmeDate] = readmeRelease!;
    const [, onePagerVersion, onePagerUrl, onePagerDate] = onePagerRelease!;
    expect(onePagerVersion).toBe(readmeVersion);
    expect(onePagerDate).toBe(readmeDate);
    expect(readmeUrl).toContain(`/releases/tag/v${readmeVersion}`);
    expect(onePagerUrl).toContain(`/releases/tag/v${onePagerVersion}`);

    expect(readme).toContain(`**Version:** ${version}`);
    expect(readme).toContain('(develop snapshot)');
    expect(onePager).toContain(`**Current snapshot: ${version}**`);
    expect(onePager).toContain('not the published artifact');
    expect(identity).toContain(`- **Released Technical Preview:** ${readmeVersion}`);
    expect(identity).toContain(`- **Version:** ${version}`);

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
  });

  it('removes stale release-version examples from current product docs', () => {
    expect(read('docs/delivery-scope.md')).not.toContain('FlowGuard 1.2.0');
    const multiPlatform = read('docs/multi-platform-deployment.md');
    expect(multiPlatform).not.toContain('1.2.0-tp.1');
    expect(multiPlatform).toContain('FLOWGUARD_VERSION=2.0.0-tp.3');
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
    for (const document of [archive, retention]) {
      expect(document).toContain('regulated-{sessionId}.tar.gz');
      expect(document).toContain('export-{sessionId}.tar.gz');
    }

    const upgrade = read('docs/upgrade-rollback.md');
    expect(upgrade).not.toContain('pre-v10 state');
    expect(upgrade).toContain(ARCHIVE_MANIFEST_SCHEMA_VERSION);
    expect(upgrade).toContain('no in-place migration');
    expect(read('docs/commands.md')).not.toContain(
      '`verificationCandidates` are planner outputs only (never auto-executed by FlowGuard).',
    );
    expect(read('docs/commands.md')).toContain('VALIDATION automatically executes');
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
    }
  });
});
