/**
 * @module documentation/__tests__/generate-docs-version-sync
 * @description Regression tests for the snapshot version generator and its
 * separation from published-release metadata.
 *
 * @test-policy HAPPY, BAD, CORNER, EDGE
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { filesToUpdate, replaceVersion } from '../../../scripts/generate-docs.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const TARGET_VERSION = '2.0.0-tp.4';

function read(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), 'utf-8').replace(/\r\n/g, '\n');
}

describe('scripts/generate-docs snapshot version synchronization', () => {
  it('updates every snapshot document that has a version placeholder', () => {
    for (const file of filesToUpdate) {
      expect(existsSync(join(ROOT, file)), `${file} must exist`).toBe(true);
    }
  });

  it('synchronizes README snapshot metadata after a synthetic version bump without rewriting release metadata', () => {
    const original = read('README.md');
    const updated = replaceVersion(original, TARGET_VERSION);

    expect(updated).toContain(`**Version:** ${TARGET_VERSION}`);
    expect(updated).toContain(`\`VERSION\`/\`package.json\` metadata is \`${TARGET_VERSION}\``);
    expect(updated).toContain(`snapshot remains \`${TARGET_VERSION}\``);
    expect(updated).not.toContain('metadata is `2.0.0-tp.2`');
    expect(updated).not.toContain('snapshot remains `2.0.0-tp.2`');

    const releaseRow = (content: string): string | undefined =>
      content.match(/^\| \*\*Released Technical Preview\*\*.*$/m)?.[0];
    expect(releaseRow(updated)).toBe(releaseRow(original));
    expect(updated).toContain('2.0.0-tp.3');
    expect(updated).toContain('2026-11-26');
    expect(updated).toContain('`v1.2.0-tp.2`');
    expect(updated).toContain('release-v2.0.0-tp.3.md');
  });

  it('updates the one-pager snapshot line followed by prose and keeps the published preview fixed', () => {
    const original = read('PRODUCT_ONE_PAGER.md');
    const updated = replaceVersion(original, TARGET_VERSION);

    expect(updated).toContain(`**Current snapshot: ${TARGET_VERSION}**`);
    expect(updated).toContain('`develop` source metadata (not the published artifact)');
    expect(updated).not.toContain('**Current snapshot: 2.0.0-tp.2**');
    expect(updated).toContain(
      '**Released Technical Preview:** [2.0.0-tp.3](https://github.com/koeppben23/governed-runtime/releases/tag/v2.0.0-tp.3) (2026-11-26)',
    );
  });

  it('updates product identity snapshot fields but not the released preview field', () => {
    const original = read('PRODUCT_IDENTITY.md');
    const updated = replaceVersion(original, TARGET_VERSION);

    expect(updated).toContain(`- **Version:** ${TARGET_VERSION}`);
    expect(updated).toContain(`\n**Version:** ${TARGET_VERSION}`);
    expect(updated).not.toContain('**Version:** 2.0.0-tp.2');
    expect(updated).toContain(
      '- **Released Technical Preview:** 2.0.0-tp.3 (2026-11-26; not the `develop` snapshot)',
    );
  });

  it('excludes version-bound release guides and preserves historical release references', () => {
    const guidePath = 'docs/release-v2.0.0-tp.3.md';
    expect(filesToUpdate).not.toContain(guidePath);

    const guide = read(guidePath);
    expect(replaceVersion(guide, TARGET_VERSION)).toBe(guide);

    const changelog = read('CHANGELOG.md');
    expect(replaceVersion(changelog, TARGET_VERSION)).toBe(changelog);

    const historical = [
      '## [2.0.0-tp.3] - 2026-11-25',
      '| **Released Technical Preview** | [`2.0.0-tp.3`](https://github.com/koeppben23/governed-runtime/releases/tag/v2.0.0-tp.3), published 2026-11-26 |',
      '**Released Technical Preview:** [2.0.0-tp.3](https://github.com/koeppben23/governed-runtime/releases/tag/v2.0.0-tp.3) (2026-11-26)',
      '- **Released Technical Preview:** 2.0.0-tp.3 (2026-11-26; not the `develop` snapshot)',
      'flowguard-core-2.0.0-tp.3.tgz',
      'GitHub `/releases/latest` stays on `v1.2.0-tp.2`.',
    ].join('\n');
    expect(replaceVersion(historical, TARGET_VERSION)).toBe(historical);
  });

  it('keeps snapshot footers synchronized in develop documentation', () => {
    const adminModel = read('docs/admin-model.md');
    const updated = replaceVersion(adminModel, TARGET_VERSION);

    expect(updated).toContain(`FlowGuard Version: ${TARGET_VERSION}`);
    expect(updated).not.toContain('FlowGuard Version: 2.0.0-tp.2');
  });
});
