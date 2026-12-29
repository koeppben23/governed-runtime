/**
 * @module documentation/__tests__/contributor-experience
 * @description Guardrails for the contributor entry path, extension-point map,
 * and contribution-process references.
 *
 * @test-policy HAPPY, BAD, CORNER, EDGE
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

function read(relativePath: string): string {
  return readFileSync(join(ROOT, relativePath), 'utf-8').replace(/\r\n/g, '\n');
}

function contributorMarkdownFiles(): string[] {
  return [
    'CONTRIBUTING.md',
    'docs/project-governance.md',
    'docs/testing-strategy.md',
    ...readdirSync(join(ROOT, 'docs', 'development'))
      .filter((name) => name.endsWith('.md'))
      .map((name) => `docs/development/${name}`),
  ];
}

function packageScripts(): Record<string, string> {
  return (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts;
}

function packageSpecifiers(): string[] {
  const pkg = JSON.parse(read('package.json')) as { exports: Record<string, unknown> };
  return Object.keys(pkg.exports).map((key) =>
    key === '.' ? '@flowguard/core' : `@flowguard/core/${key.replace(/^\.\//, '')}`,
  );
}

describe('contributor experience documentation contract', () => {
  it('publishes one extension-point map linked from contributor entry points', () => {
    const guide = read('docs/development/extension-points.md');
    for (const path of [
      'README.md',
      'CONTRIBUTING.md',
      'docs/index.md',
      'docs/development/index.md',
      'docs/development/architecture-map.md',
      'docs/development/first-change.md',
      'docs/profiles.md',
      'docs/delivery-scope.md',
    ]) {
      expect(read(path), `${path} must link Contributor Extension Points`).toContain(
        'extension-points.md',
      );
    }

    const citedSourcePaths = new Set(
      [...guide.matchAll(/`((?:src|scripts)\/[^`\s]+)`/g)].map((match) => match[1] ?? ''),
    );
    expect(citedSourcePaths.size).toBeGreaterThan(15);
    for (const path of citedSourcePaths) {
      expect(existsSync(join(ROOT, path)), `extension guide cites missing path ${path}`).toBe(true);
    }

    const exports = new Set(packageSpecifiers());
    const citedSpecifiers = new Set(
      [...guide.matchAll(/`(@flowguard\/core(?:\/[^`\s]+)?)`/g)].map((match) => match[1] ?? ''),
    );
    expect(citedSpecifiers.size).toBeGreaterThan(0);
    for (const specifier of citedSpecifiers) {
      expect(exports.has(specifier), `extension guide cites non-exported ${specifier}`).toBe(true);
    }
    expect(guide).not.toContain('@flowguard/core/providers');
    expect(guide).not.toContain('@flowguard/core/src');
    expect(guide).toContain('no executable checks or config loading');
    expect(guide).toContain('Config-loaded custom profiles');
    expect(guide).toContain('ASSERTION_PROVIDER_EXTENSIONS');
    expect(guide).toContain('HostAdapter');
  });

  it('keeps documented contributor npm and node commands executable', () => {
    const scripts = new Set(Object.keys(packageScripts()));
    const errors: string[] = [];
    for (const file of contributorMarkdownFiles()) {
      const lines = read(file).split('\n');
      lines.forEach((line, index) => {
        if (/deliberately no `npm run /.test(line)) return;
        for (const match of line.matchAll(/npm run ([\w:-]+)/g)) {
          const script = match[1] ?? '';
          if (!scripts.has(script)) errors.push(`${file}:${index + 1} missing script ${script}`);
        }
        for (const match of line.matchAll(/node\s+(scripts\/[\w./-]+?\.m?js)\b/g)) {
          const scriptPath = match[1] ?? '';
          if (!existsSync(join(ROOT, scriptPath))) {
            errors.push(`${file}:${index + 1} missing path ${scriptPath}`);
          }
        }
      });
    }
    expect(errors).toEqual([]);
  });

  it('keeps contributor TypeScript examples on explicit ESM import suffixes', () => {
    const errors: string[] = [];
    for (const file of contributorMarkdownFiles()) {
      for (const match of read(file).matchAll(/from ['"](\.\.?\/[^'"]+)['"]/g)) {
        const specifier = match[1] ?? '';
        if (!specifier.endsWith('.js')) errors.push(`${file}: ${specifier}`);
      }
    }
    expect(errors).toEqual([]);
  });

  it('keeps the first-change walkthrough anchored to existing symbols and mandatory PR steps', () => {
    const guide = read('docs/development/first-change.md');
    for (const path of [
      'src/integration/tools/validation/run-check-presentation.ts',
      'src/integration/tools/run-check-tool.test.ts',
      'src/state/evidence-validation.ts',
      'src/architecture/support/integration-placement-manifest.ts',
      'src/integration/tool-names.ts',
      'src/integration/tools/index.ts',
    ]) {
      expect(existsSync(join(ROOT, path)), `first-change path missing: ${path}`).toBe(true);
    }

    const presentation = read('src/integration/tools/validation/run-check-presentation.ts');
    expect(presentation).toContain('export function formatRunCheckResponse');
    expect(presentation).toContain('remainingChecks');
    expect(presentation).toContain('derivedRepairGuidance');

    const testFile = read('src/integration/tools/run-check-tool.test.ts');
    for (const symbol of [
      'type RunCheckResult',
      'driveToValidation',
      'getSessDir',
      'parseToolResult',
      'run_check',
      'readState',
      'writeState',
    ]) {
      expect(testFile, `first-change test symbol missing: ${symbol}`).toContain(symbol);
    }

    const placement = read('src/architecture/support/integration-placement-manifest.ts');
    expect(placement).toMatch(
      /file:\s*'integration\/tools\/validation\/run-check-presentation\.ts',\s*owner:\s*'tools-validation'/,
    );

    expect(guide).toContain('remainingCheckCount');
    expect(guide).toContain('CHANGELOG.md');
    expect(guide).toContain('`[Unreleased]`');
    expect(guide).toContain('extension-points.md');
    expect(guide).toContain('architecture-map.md#add-move-or-delete-a-production-file');
  });

  it('keeps contributor process references resolvable and free of stale boilerplate', () => {
    const contributing = read('CONTRIBUTING.md');
    expect(contributing).not.toContain('Follow the code of conduct');
    expect(contributing).toContain('SECURITY.md');
    expect(contributing).toContain('.github/ISSUE_TEMPLATE/');
    expect(existsSync(join(ROOT, '.github/ISSUE_TEMPLATE'))).toBe(true);
    expect(read('.github/ISSUE_TEMPLATE/release.yml')).not.toContain('1.2.0-rc.4');
  });
});
