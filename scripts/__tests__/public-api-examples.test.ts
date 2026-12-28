import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertDocumentedEntryPoints,
  documentedEntryPoints,
  extractMarkdownTsBlocks,
  extractPackageImportSpecifiers,
  extractPublicApiExamples,
  extractSourceTsBlocks,
  hasPackageImport,
  readPackageExportSpecifiers,
  typecheckExamples,
  validateExampleImports,
} from '../check-public-api-examples.mjs';

describe('public API example gate', () => {
  it('inventories every package.json export entry in README and JSDoc', () => {
    const specifiers = readPackageExportSpecifiers();
    expect(specifiers).toEqual(
      expect.arrayContaining([
        '@flowguard/core',
        '@flowguard/core/integration',
        '@flowguard/core/integration/tools',
        '@flowguard/core/integration/plugin',
        '@flowguard/core/integration/governance-rpc',
        '@flowguard/core/integration/tui-plugin',
        '@flowguard/core/testing',
        '@flowguard/core/tsa',
      ]),
    );
    const documented = documentedEntryPoints();
    expect(documented.readme).toEqual(specifiers);
    expect(documented.jsdoc).toEqual(specifiers);
    expect(() => assertDocumentedEntryPoints()).not.toThrow();
  });

  it('extracts documented examples from markdown and public entry-point JSDoc', () => {
    const examples = extractPublicApiExamples();
    const sources = examples.map((example) => example.source);
    expect(sources).toEqual(
      expect.arrayContaining([
        'docs/archive.md',
        'docs/profiles.md',
        'src/index.ts',
        'src/testing.ts',
        'src/tsa.ts',
      ]),
    );
    const code = examples.map((example) => example.code).join('\n');
    expect(code).toContain("import { verifyArchive } from '@flowguard/core';");
    expect(code).toContain('FlowGuardProfile');
    expect(code).toContain("from '@flowguard/core/testing'");
    expect(code).toContain("from '@flowguard/core/tsa'");
    expect(code).not.toContain('ProfileDefinition');
    expect(sources).not.toContain('docs/actor-assurance-architecture.md');
  });

  it('rejects undeclared package subpath imports', () => {
    const example = {
      source: 'docs/example.md',
      origins: [1],
      code: "import { Missing } from '@flowguard/core/not-exported';",
    };
    let error: unknown;
    try {
      validateExampleImports([example], readPackageExportSpecifiers());
    } catch (caught) {
      error = caught;
    }
    expect(error).toMatchObject({
      code: 'PUBLIC_API_EXAMPLE_INVALID',
      message: 'Documented import path drift',
      details: [
        expect.stringContaining("undeclared package import '@flowguard/core/not-exported'"),
      ],
    });
  });

  it('parses TS fences from markdown and JSDoc only when they import the package', () => {
    const markdown =
      "```ts\nconst localOnly = 1;\n```\n```ts\nimport { verifyArchive } from '@flowguard/core';\n```\n";
    const blocks = extractMarkdownTsBlocks(markdown);
    expect(blocks).toHaveLength(2);
    expect(hasPackageImport(blocks[0]!.code)).toBe(false);
    expect(hasPackageImport(blocks[1]!.code)).toBe(true);
    expect(extractPackageImportSpecifiers(blocks[1]!.code)).toEqual(['@flowguard/core']);

    const jsdoc =
      "/**\n * ```ts\n * import { createTestContext } from '@flowguard/core/testing';\n * ```\n */";
    const sourceBlocks = extractSourceTsBlocks(jsdoc);
    expect(sourceBlocks).toHaveLength(1);
    expect(sourceBlocks[0]!.code).toContain('createTestContext');
    expect(extractPackageImportSpecifiers(sourceBlocks[0]!.code)).toEqual([
      '@flowguard/core/testing',
    ]);
  });

  it('fails compilation for a missing export or a wrong signature', () => {
    const temp = mkdtempSync(join(tmpdir(), 'fg-public-api-typecheck-'));
    try {
      writeFileSync(
        join(temp, 'package.json'),
        `${JSON.stringify({ name: 'fixture', private: true, type: 'module' })}\n`,
      );
      const packageRoot = join(temp, 'node_modules', '@flowguard', 'core');
      mkdirSync(packageRoot, { recursive: true });
      writeFileSync(
        join(packageRoot, 'package.json'),
        `${JSON.stringify({
          name: '@flowguard/core',
          version: '0.0.0',
          type: 'module',
          exports: { '.': { types: './index.d.ts', import: './index.js' } },
        })}\n`,
      );
      writeFileSync(
        join(packageRoot, 'index.d.ts'),
        'export interface FlowGuardProfile { readonly id: string; }\n' +
          'export function getPolicyPreset(mode: string): FlowGuardProfile;\n',
      );
      writeFileSync(
        join(packageRoot, 'index.js'),
        "export function getPolicyPreset() { return { id: 'x' }; }\n",
      );
      const good = join(temp, 'good.ts');
      writeFileSync(
        good,
        "import { getPolicyPreset, type FlowGuardProfile } from '@flowguard/core';\n" +
          "const profile: FlowGuardProfile = getPolicyPreset('regulated');\n" +
          'void profile;\n',
      );
      expect(() => typecheckExamples(temp, [good])).not.toThrow();

      const missing = join(temp, 'missing.ts');
      writeFileSync(
        missing,
        "import { MissingExport } from '@flowguard/core';\nvoid MissingExport;\n",
      );
      expect(() => typecheckExamples(temp, [missing])).toThrow(
        /do not compile against the packed artifact/,
      );

      const wrong = join(temp, 'wrong.ts');
      writeFileSync(
        wrong,
        "import { getPolicyPreset } from '@flowguard/core';\ngetPolicyPreset(123);\n",
      );
      expect(() => typecheckExamples(temp, [wrong])).toThrow(
        /do not compile against the packed artifact/,
      );
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
});
