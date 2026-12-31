#!/usr/bin/env node
/**
 * @module scripts/generate-docs
 * @description Generates README.md and syncs snapshot version placeholders in docs.
 *
 * Usage:
 *   npm run generate-docs
 *
 * This script reads VERSION and replaces current snapshot metadata only.
 * Published-release metadata and version-bound historical release documents
 * are never rewritten.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..');

const versionFile = join(REPO_ROOT, 'VERSION');
const version = readFileSync(versionFile, 'utf-8').trim();

// Snapshot documents whose placeholders track VERSION. Version-bound historical
// release guides (for example docs/release-v2.0.0-tp.3.md) and released-preview
// metadata are intentionally excluded.
export const filesToUpdate = [
  'README.md',
  'PRODUCT_IDENTITY.md',
  'PRODUCT_ONE_PAGER.md',
  'CHANGELOG.md',
  'docs/installation.md',
  'docs/air-gapped-guide.md',
  'docs/delivery-scope.md',
  'docs/upgrade-rollback.md',
  'docs/release-policy.md',
  'docs/admin-model.md',
  'docs/support-model.md',
  'docs/data-classification.md',
  'docs/bsi-c5-mapping.md',
  'docs/marisk-mapping.md',
  'docs/ba-it-mapping.md',
  'docs/dora-mapping.md',
  'docs/gobd-mapping.md',
  'docs/iso27001-evidence-mapping.md',
  'docs/retention-recovery.md',
  'docs/trust-boundaries.md',
  'docs/security-hardening.md',
  'docs/deployment-model.md',
  'docs/distribution-model.md',
  'docs/independent-review.md',
  'docs/experimental-acp.md',
  'docs/phases.md',
  'docs/profiles.md',
  'docs/commands.md',
  'docs/quick-start.md',
  'docs/configuration.md',
  'docs/policies.md',
  'docs/index.md',
];

const SEMVER_PATTERN = '[\\d.]+(?:-[a-zA-Z0-9.]+)?';

export function replaceVersion(content, targetVersion = version) {
  // Only current snapshot metadata is updated below. Released Technical
  // Preview rows/links/dates, /releases/latest references, version-bound
  // release guides, and historical artifact tarball names are left untouched.
  content = content.replace(
    new RegExp(`_FlowGuard Version: ${SEMVER_PATTERN}_`, 'g'),
    `FlowGuard Version: ${targetVersion}`,
  );
  // Repair repeated suffix stacking in snapshot metadata, skipping changelog
  // release headings such as "## [1.2.0-rc.3]".
  content = content.replace(/^(?!## \[)([\d]+\.[\d]+\.[\d]+)(-[a-zA-Z0-9.]+){2,}\b/gm, '$1');
  content = content.replace(
    new RegExp(`FlowGuard Version: ${SEMVER_PATTERN}`, 'g'),
    `FlowGuard Version: ${targetVersion}`,
  );
  content = content.replace(
    new RegExp(
      `^(>\\s*)?(\\*\\*Version:\\*\\*) ${SEMVER_PATTERN} – Technical Preview(\\s*\\|\\s*TypeScript)`,
      'gm',
    ),
    (_match, quote, prefix, suffix) =>
      `${quote ?? ''}${prefix} ${targetVersion} – Technical Preview${suffix}`,
  );
  content = content.replace(
    new RegExp(`(\\*\\*Version:\\*\\*) ${SEMVER_PATTERN}(\\s*\\|\\s*TypeScript)`, 'g'),
    (_match, prefix, suffix) => `${prefix} ${targetVersion}${suffix}`,
  );
  content = content.replace(
    new RegExp(`^-\\s*(\\*\\*Version:\\*\\*) ${SEMVER_PATTERN}( – Technical Preview)?\\s*$`, 'gm'),
    (_match, prefix, suffix) => `- ${prefix} ${targetVersion}${suffix ?? ''}`,
  );
  content = content.replace(
    new RegExp(`^(\\*\\*Version:\\*\\*) ${SEMVER_PATTERN}( – Technical Preview)?\\s*$`, 'gm'),
    (_match, prefix, suffix) => `${prefix} ${targetVersion}${suffix ?? ''}`,
  );
  content = content.replace(
    new RegExp('(\\*\\*`?)' + SEMVER_PATTERN + '( – Technical Preview`?\\*\\*)', 'g'),
    (_match, prefix, suffix) => `${prefix}${targetVersion}${suffix}`,
  );
  content = content.replace(
    new RegExp(`^(-\\s*\\*\\*Current Technical Preview:\\*\\*) ${SEMVER_PATTERN}`, 'gm'),
    (_match, prefix) => `${prefix} ${targetVersion}`,
  );
  content = content.replace(
    new RegExp(
      `^(\\*\\*Current Technical Preview:\\*\\*) \\*\\*${SEMVER_PATTERN} – Technical Preview\\*\\*`,
      'gm',
    ),
    (_match, prefix) => `${prefix} **${targetVersion} – Technical Preview**`,
  );
  content = content.replace(
    new RegExp(`^\\*Version: ${SEMVER_PATTERN}\\*$`, 'gm'),
    `**Version:** ${targetVersion}`,
  );
  // Current snapshot metadata may be followed by explanatory prose.
  content = content.replace(
    new RegExp(`^(\\*\\*Current snapshot: v?)${SEMVER_PATTERN}(\\*\\*.*)$`, 'gm'),
    (_match, prefix, suffix) => `${prefix}${targetVersion}${suffix}`,
  );
  content = content.replace(
    new RegExp(`^(Current snapshot: v?)${SEMVER_PATTERN}(.*)$`, 'gm'),
    (_match, prefix, suffix) => `${prefix}${targetVersion}${suffix}`,
  );
  // README release-status snapshot descriptions.
  content = content.replace(
    new RegExp('(`VERSION`/`package.json` metadata is `)' + SEMVER_PATTERN + '(`)', 'g'),
    (_match, prefix, suffix) => `${prefix}${targetVersion}${suffix}`,
  );
  content = content.replace(
    new RegExp('(snapshot remains `)' + SEMVER_PATTERN + '(`)', 'g'),
    (_match, prefix, suffix) => `${prefix}${targetVersion}${suffix}`,
  );
  return content;
}

function main() {
  let hadError = false;

  for (const file of filesToUpdate) {
    const filePath = join(REPO_ROOT, file);
    try {
      const content = readFileSync(filePath, 'utf-8');
      const updated = replaceVersion(content);
      if (content !== updated) {
        writeFileSync(filePath, updated, 'utf-8');
        console.log(`Updated ${file} to version ${version}`);
      } else {
        console.log(`${file} already up to date`);
      }
    } catch (e) {
      hadError = true;
      console.error(`Error updating ${file}: ${e.message}`);
    }
  }

  if (hadError) {
    console.error('\nDocumentation generation failed; see errors above.');
    process.exitCode = 1;
  } else {
    console.log(`\nVersion ${version} synced across all documentation.`);
  }
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  main();
}
