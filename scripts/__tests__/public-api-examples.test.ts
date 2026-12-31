import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertDocumentedEntryPoints,
  documentedEntryPoints,
  examplesFromMarkdown,
  examplesFromSource,
  extractPackageImportSpecifiers,
  extractPublicApiExamples,
  readPackageExportSpecifiers,
  typecheckExamples,
  validateExampleImports,
  PublicApiExampleError,
} from '../check-public-api-examples.mjs';

function createConsumerFixture(): string {
  const temp = mkdtempSync(join(tmpdir(), 'fg-public-api-typecheck-'));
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
  return temp;
}

function writeExample(temp: string, name: string, code: string): string {
  const filePath = join(temp, name);
  writeFileSync(filePath, `${code}\nexport {};\n`);
  return filePath;
}

function compileFailure(temp: string, rootNames: string[]): PublicApiExampleError {
  try {
    typecheckExamples(temp, rootNames);
  } catch (error) {
    expect(error).toBeInstanceOf(PublicApiExampleError);
    return error as PublicApiExampleError;
  }
  throw new Error('Expected example compilation to fail');
}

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

  it('extracts classified examples from markdown and public entry-point JSDoc', () => {
    const examples = extractPublicApiExamples();
    const sources = examples.map((example) => example.source);
    expect(sources).toEqual(
      expect.arrayContaining([
        'docs/archive.md',
        'docs/installation.md',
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
    expect(code).not.toContain('interface ActorIdentity');

    const profileExamples = examples.filter((example) => example.source === 'docs/profiles.md');
    expect(profileExamples).toHaveLength(1);
    expect(profileExamples[0]).toMatchObject({ group: 'profiles-custom', run: false });
    expect(profileExamples[0]!.origins).toHaveLength(2);
    expect(profileExamples[0]!.code).toContain('export const myProfile');
    expect(profileExamples[0]!.code).toContain('defaultProfileRegistry.register(myProfile)');

    const libraryExample = examples.find((example) => example.source === 'docs/installation.md');
    expect(libraryExample).toMatchObject({ group: null, run: true });
    expect(libraryExample!.code).toContain("getPolicyPreset('team')");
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

  it('requires explicit classification for every public TypeScript block', () => {
    expect(() =>
      examplesFromMarkdown('docs/example.md', '```ts\nconst value = 1;\n```\n'),
    ).toThrowError(/Unclassified public TypeScript code block/);
    expect(() =>
      examplesFromMarkdown(
        'docs/example.md',
        '```typescript title="example.ts"\nconst value = 1;\n```\n',
      ),
    ).toThrowError(/Unclassified public TypeScript code block/);
    expect(() =>
      examplesFromMarkdown(
        'docs/example.md',
        '```ts flowguard-illustrative\nconst sketch = 1;\n```',
      ),
    ).not.toThrow();
    expect(
      examplesFromMarkdown(
        'docs/example.md',
        '```ts flowguard-illustrative\nconst sketch = 1;\n```\n',
      ),
    ).toEqual([]);
  });

  it('parses indented, tilde, filename-annotated, and JSDoc fences', () => {
    const indented = examplesFromMarkdown(
      'docs/example.md',
      '  ```ts flowguard-example\n  const value: number = 1;\n  ```\n',
    );
    expect(indented).toHaveLength(1);
    expect(indented[0]!.code).toBe('const value: number = 1;');

    const tilde = examplesFromMarkdown(
      'docs/example.md',
      '~~~typescript flowguard-example\nconst value: number = 2;\n~~~\n',
    );
    expect(tilde).toHaveLength(1);
    expect(tilde[0]!.code).toContain('const value: number = 2;');

    const filename = examplesFromMarkdown(
      'docs/example.md',
      '```typescript title="example.ts" flowguard-example\nconst value: number = 3;\n```\n',
    );
    expect(filename).toHaveLength(1);
    expect(filename[0]!.code).toBe('const value: number = 3;');

    const jsdoc = examplesFromSource(
      'src/example.ts',
      "/**\n * ```ts flowguard-example\n * import { getPolicyPreset } from '@flowguard/core';\n * ```\n */",
    );
    expect(jsdoc).toHaveLength(1);
    expect(extractPackageImportSpecifiers(jsdoc[0]!.code)).toEqual(['@flowguard/core']);
  });

  it('rejects malformed or unsupported example obligations instead of skipping them', () => {
    const cases: Array<[string, RegExp]> = [
      [
        '```ts flowguard-example flowguard-illustrative\nconst value = 1;\n```\n',
        /Conflicting public example classification/,
      ],
      [
        '```ts flowguard-illustrative flowguard-run\nconst value = 1;\n```\n',
        /Invalid flowguard-run usage/,
      ],
      ['```ts flowguard-run\nconst value = 1;\n```\n', /Missing public example classification/],
      [
        '```ts flowguard-example=group flowguard-run\nconst value = 1;\n```\n',
        /Invalid flowguard-run usage/,
      ],
      ['```js flowguard-example\nconst value = 1;\n```\n', /Unsupported public example language/],
      ['```ts flowguard-unknown\nconst value = 1;\n```\n', /Unsupported public example marker/],
      ['```ts flowguard-example=\nconst value = 1;\n```\n', /Unsupported public example marker/],
      ['```ts flowguard-example\nconst value = 1;\n', /Unclosed fenced code block/],
    ];
    for (const [markdown, pattern] of cases) {
      expect(() => examplesFromMarkdown('docs/example.md', markdown)).toThrowError(pattern);
    }
  });

  it('compiles standalone examples separately and only combines explicit groups', () => {
    const standaloneMarkdown =
      '```ts flowguard-example\n' +
      "import { getPolicyPreset } from '@flowguard/core';\n" +
      "getPolicyPreset('regulated');\n" +
      '```\n' +
      '```ts flowguard-example\n' +
      'getPolicyPreset(999);\n' +
      '```\n';
    const standalone = examplesFromMarkdown('docs/example.md', standaloneMarkdown);
    expect(standalone).toHaveLength(2);
    expect(standalone[1]!.code).not.toContain('import');

    const groupedMarkdown =
      '```ts flowguard-example=example-group\n' +
      "import { getPolicyPreset } from '@flowguard/core';\n" +
      '```\n' +
      '```ts flowguard-example=example-group\n' +
      "getPolicyPreset('regulated');\n" +
      '```\n';
    const grouped = examplesFromMarkdown('docs/example.md', groupedMarkdown);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]!.group).toBe('example-group');
    expect(grouped[0]!.origins).toEqual([1, 4]);

    const temp = createConsumerFixture();
    try {
      const first = writeExample(temp, 'first.ts', standalone[0]!.code);
      const second = writeExample(temp, 'second.ts', standalone[1]!.code);
      expect(() => typecheckExamples(temp, [first])).not.toThrow();
      const error = compileFailure(temp, [second]);
      expect(error.details.join('\n')).toContain("Cannot find name 'getPolicyPreset'");
      const combinedError = compileFailure(temp, [first, second]);
      expect(combinedError.details.join('\n')).toContain("Cannot find name 'getPolicyPreset'");

      const groupedFile = writeExample(temp, 'grouped.ts', grouped[0]!.code);
      expect(() => typecheckExamples(temp, [groupedFile])).not.toThrow();
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  it('fails compilation for a missing export or a wrong signature', () => {
    const temp = createConsumerFixture();
    try {
      const good = writeExample(
        temp,
        'good.ts',
        "import { getPolicyPreset, type FlowGuardProfile } from '@flowguard/core';\n" +
          "const profile: FlowGuardProfile = getPolicyPreset('regulated');\n" +
          'void profile;',
      );
      expect(() => typecheckExamples(temp, [good])).not.toThrow();

      const missing = writeExample(
        temp,
        'missing.ts',
        "import { MissingExport } from '@flowguard/core';\nvoid MissingExport;",
      );
      expect(compileFailure(temp, [missing]).message).toMatch(
        /do not compile against the packed artifact/,
      );

      const wrong = writeExample(
        temp,
        'wrong.ts',
        "import { getPolicyPreset } from '@flowguard/core';\ngetPolicyPreset(123);",
      );
      expect(compileFailure(temp, [wrong]).details.join('\n')).toContain('Argument of type');
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
});
