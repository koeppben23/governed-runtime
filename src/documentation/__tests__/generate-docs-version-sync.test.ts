/**
 * @module documentation/__tests__/generate-docs-version-sync
 * @description Regression tests for the release version generator and its
 * separation from historical release metadata.
 *
 * @test-policy HAPPY, BAD, CORNER, EDGE
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { filesToUpdate, replaceVersion } from '../../../scripts/generate-docs.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const TARGET_VERSION = '2.0.0-tp.6';

function read(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), 'utf-8').replace(/\r\n/g, '\n');
}

describe('scripts/generate-docs snapshot version synchronization', () => {
  it('updates every snapshot document that has a version placeholder', () => {
    for (const file of filesToUpdate) {
      expect(existsSync(join(ROOT, file)), `${file} must exist`).toBe(true);
    }
  });

  it('synchronizes README current-version metadata without rewriting historical release metadata', () => {
    const original = read('README.md');
    const updated = replaceVersion(original, TARGET_VERSION);

    expect(updated).toContain(`**Version:** ${TARGET_VERSION} – Technical Preview`);
    expect(updated).toContain(`**${TARGET_VERSION} – Technical Preview**`);
    expect(updated).not.toContain('**Version:** 2.0.0-tp.5 – Technical Preview | TypeScript');
    expect(updated).toContain('release-v2.0.0-tp.5.md');
    expect(updated).toContain('release-v2.0.0-tp.3.md');
    expect(updated).toContain('`v2.0.0-tp.3`');
    expect(updated).toContain('`v1.2.0-tp.2`');

    const releaseRow = (content: string): string | undefined =>
      content.match(/^\| \*\*Last Published Artifact\*\*.*$/m)?.[0];
    expect(releaseRow(updated)).toBe(releaseRow(original));
    expect(releaseRow(updated)).toContain('2.0.0-tp.3');
  });

  it('updates the one-pager current preview while keeping the previous published artifact fixed', () => {
    const original = read('PRODUCT_ONE_PAGER.md');
    const updated = replaceVersion(original, TARGET_VERSION);

    expect(updated).toContain(
      `**Current Technical Preview:** **${TARGET_VERSION} – Technical Preview**`,
    );
    expect(updated).not.toContain('**2.0.0-tp.5 – Technical Preview** — prepared');
    expect(updated).toContain(
      '**Previous published artifact:** [2.0.0-tp.3](https://github.com/koeppben23/governed-runtime/releases/tag/v2.0.0-tp.3) (2026-11-26; historical, not recommended for new installations or rollback).',
    );
  });

  it('updates product identity current fields but not historical preview fields', () => {
    const original = read('PRODUCT_IDENTITY.md');
    const updated = replaceVersion(original, TARGET_VERSION);

    expect(updated).toContain(`- **Version:** ${TARGET_VERSION} – Technical Preview`);
    expect(updated).toContain(`- **Current Technical Preview:** ${TARGET_VERSION}`);
    expect(updated).not.toContain('- **Version:** 2.0.0-tp.5 – Technical Preview');
    expect(updated).toContain(
      '- **Previous Published Technical Preview:** 2.0.0-tp.3 (2026-11-26; historical, not recommended for new installations or rollback)',
    );
  });

  it('excludes version-bound release guides and preserves historical release references', () => {
    for (const guidePath of [
      'docs/release-v2.0.0-tp.3.md',
      'docs/release-v2.0.0-tp.4.md',
      'docs/release-v2.0.0-tp.5.md',
    ]) {
      expect(filesToUpdate).not.toContain(guidePath);
      const guide = read(guidePath);
      expect(replaceVersion(guide, TARGET_VERSION)).toBe(guide);
    }

    const changelog = read('CHANGELOG.md');
    expect(replaceVersion(changelog, TARGET_VERSION)).toBe(changelog);

    const historical = [
      '## [2.0.0-tp.5] - 2026-12-31',
      '## [2.0.0-tp.4] - 2026-12-31',
      '## [2.0.0-tp.3] - 2026-11-25',
      '| **Last Published Artifact** | [`2.0.0-tp.3`](https://github.com/koeppben23/governed-runtime/releases/tag/v2.0.0-tp.3), published 2026-11-26 |',
      '**Previous published artifact:** [2.0.0-tp.3](https://github.com/koeppben23/governed-runtime/releases/tag/v2.0.0-tp.3) (2026-11-26; historical, not recommended for new installations or rollback).',
      'flowguard-core-2.0.0-tp.3.tgz',
      'flowguard-core-2.0.0-tp.5.tgz',
      'flowguard-core-2.0.0-tp.4.tgz',
      'GitHub `/releases/latest` stays on `v1.2.0-tp.2`.',
    ].join('\n');
    expect(replaceVersion(historical, TARGET_VERSION)).toBe(historical);
  });

  it('keeps snapshot footers synchronized in develop documentation', () => {
    const adminModel = read('docs/admin-model.md');
    const updated = replaceVersion(adminModel, TARGET_VERSION);

    expect(updated).toContain(`FlowGuard Version: ${TARGET_VERSION}`);
    expect(updated).not.toContain('FlowGuard Version: 2.0.0-tp.5');
  });
});
