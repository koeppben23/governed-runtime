#!/usr/bin/env node
/**
 * Compile every documented public TypeScript example against the packed
 * `@flowguard/core` artifact.
 *
 * Public Markdown and public entry-point JSDoc TypeScript fences must be
 * explicitly classified in the fence info string:
 *
 *   ```ts flowguard-example
 *   ```ts flowguard-example=<group-id>   # grouped multi-part example
 *   ```ts flowguard-illustrative        # explicitly not compiled
 *
 * Standalone examples are compiled separately. Only blocks with the same
 * `flowguard-example=<group-id>` in the same source file are concatenated.
 * Add `flowguard-run` to a standalone example to also execute its emitted
 * JavaScript against the installed packed artifact.
 *
 * The check also verifies that every `package.json#exports` entry point is
 * inventoried in README.md and the public API JSDoc table, and that documented
 * imports use only declared package export paths.
 *
 * Usage:
 *   node scripts/check-public-api-examples.mjs --tarball <flowguard-core-*.tgz>
 */

import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, '..');
const PACKAGE_NAME = '@flowguard/core';
const TS_LANGUAGES = new Set(['ts', 'typescript']);
const IGNORED_DIRS = new Set([
  '.git',
  '.opencode',
  'coverage',
  'dist',
  'host-probes',
  'node_modules',
  'vendor',
]);
const GROUP_MARKER = /^flowguard-example=([A-Za-z0-9][A-Za-z0-9._-]*)$/;
const COMPILER_OPTIONS = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  strict: true,
  exactOptionalPropertyTypes: true,
  noEmit: true,
  skipLibCheck: true,
  verbatimModuleSyntax: true,
  forceConsistentCasingInFileNames: true,
};

export class PublicApiExampleError extends Error {
  constructor(message, details = []) {
    super(message);
    this.name = 'PublicApiExampleError';
    this.code = 'PUBLIC_API_EXAMPLE_INVALID';
    this.details = details;
  }
}

function readText(filePath) {
  return readFileSync(filePath, 'utf-8').replace(/\r\n/g, '\n');
}

export function readPackageExportKeys(root = REPO_ROOT) {
  const pkg = JSON.parse(readText(join(root, 'package.json')));
  if (!pkg.exports || typeof pkg.exports !== 'object' || Array.isArray(pkg.exports)) {
    throw new PublicApiExampleError('package.json must declare an exports map');
  }
  return Object.keys(pkg.exports);
}

export function exportKeyToSpecifier(key) {
  return key === '.' ? PACKAGE_NAME : `${PACKAGE_NAME}/${key.replace(/^\.\//, '')}`;
}

export function readPackageExportSpecifiers(root = REPO_ROOT) {
  return readPackageExportKeys(root).map(exportKeyToSpecifier).sort();
}

function exportTargetToSource(root, target) {
  const targetPath = typeof target === 'string' ? target : (target?.types ?? target?.import);
  if (typeof targetPath !== 'string') {
    throw new PublicApiExampleError('Every package.json export must declare a string target');
  }
  const sourcePath = targetPath
    .replace(/^\.\/dist\//, 'src/')
    .replace(/\.d\.ts$/, '.ts')
    .replace(/\.js$/, '.ts');
  return resolve(root, sourcePath);
}

function dedent(lines, indent) {
  if (indent === 0) return lines;
  return lines.map((line) => {
    let count = 0;
    while (count < indent && line[count] === ' ') count += 1;
    return line.slice(count);
  });
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseFencedBlocks(source, { sourceRel = '<input>', startLineOffset = 0 } = {}) {
  const lines = source.split('\n');
  const blocks = [];
  let open;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (!open) {
      const match = /^(\s*)(`{3,}|~{3,})(.*)$/.exec(line);
      if (!match) continue;
      const fence = match[2];
      const rest = match[3] ?? '';
      if (fence[0] === '`' && rest.includes('`')) continue;
      open = {
        char: fence[0],
        length: fence.length,
        indent: (match[1] ?? '').length,
        info: rest.trim(),
        startLine: index + 1 + startLineOffset,
        lines: [],
      };
      continue;
    }
    const closing = new RegExp(`^\\s*${escapeRegExp(open.char)}{${open.length},}\\s*$`);
    if (closing.test(line)) {
      const tokens = open.info.length > 0 ? open.info.split(/\s+/) : [];
      blocks.push({
        startLine: open.startLine,
        info: open.info,
        language: (tokens[0] ?? '').toLowerCase(),
        metadata: tokens.slice(1),
        code: dedent(open.lines, open.indent).join('\n'),
      });
      open = undefined;
      continue;
    }
    open.lines.push(line);
  }
  if (open) {
    throw new PublicApiExampleError('Unclosed fenced code block', [
      `${sourceRel}:${open.startLine}: fence opened but not closed`,
    ]);
  }
  return blocks;
}

export function extractMarkdownBlocks(source, sourceRel = '<markdown>') {
  return parseFencedBlocks(source, { sourceRel });
}

export function extractSourceBlocks(source, sourceRel = '<source>') {
  const blocks = [];
  const commentPattern = /\/\*\*[\s\S]*?\*\//g;
  let match;
  while ((match = commentPattern.exec(source)) !== null) {
    const startLine = source.slice(0, match.index).split('\n').length;
    const stripped = match[0]
      .split('\n')
      .map((line, index) => {
        if (index === 0) return line.replace(/^\s*\/\*\*\s?/, '');
        return line.replace(/^\s*\*\s?/, '').replace(/\s*\*\/\s*$/, '');
      })
      .join('\n');
    blocks.push(
      ...parseFencedBlocks(stripped, {
        sourceRel,
        startLineOffset: startLine - 1,
      }),
    );
  }
  return blocks;
}

export function classifyFencedBlocks(sourceRel, blocks) {
  const classified = [];
  for (const block of blocks) {
    const markers = block.metadata.filter((token) => token.startsWith('flowguard-'));
    const isTs = TS_LANGUAGES.has(block.language);
    if (!isTs) {
      if (markers.length > 0) {
        throw new PublicApiExampleError('Unsupported public example language', [
          `${sourceRel}:${block.startLine}: marker '${markers[0]}' is only supported for ts/typescript blocks (found '${block.language || 'none'}')`,
        ]);
      }
      continue;
    }
    if (markers.length === 0) {
      throw new PublicApiExampleError('Unclassified public TypeScript code block', [
        `${sourceRel}:${block.startLine}: add flowguard-example, flowguard-example=<group-id>, or flowguard-illustrative to the fence info string`,
      ]);
    }
    let kind;
    let group = null;
    let run = false;
    for (const marker of markers) {
      if (marker === 'flowguard-illustrative') {
        if (kind !== undefined) {
          throw new PublicApiExampleError('Conflicting public example classification', [
            `${sourceRel}:${block.startLine}: block has multiple classification markers`,
          ]);
        }
        kind = 'illustrative';
        continue;
      }
      if (marker === 'flowguard-example') {
        if (kind !== undefined) {
          throw new PublicApiExampleError('Conflicting public example classification', [
            `${sourceRel}:${block.startLine}: block has multiple classification markers`,
          ]);
        }
        kind = 'example';
        continue;
      }
      const groupMatch = GROUP_MARKER.exec(marker);
      if (groupMatch) {
        if (kind !== undefined) {
          throw new PublicApiExampleError('Conflicting public example classification', [
            `${sourceRel}:${block.startLine}: block has multiple classification markers`,
          ]);
        }
        kind = 'example';
        group = groupMatch[1];
        continue;
      }
      if (marker === 'flowguard-run') {
        if (run) {
          throw new PublicApiExampleError('Duplicate flowguard-run marker', [
            `${sourceRel}:${block.startLine}: flowguard-run may appear only once`,
          ]);
        }
        run = true;
        continue;
      }
      throw new PublicApiExampleError('Unsupported public example marker', [
        `${sourceRel}:${block.startLine}: unsupported marker '${marker}'`,
      ]);
    }
    if (kind === undefined) {
      throw new PublicApiExampleError('Missing public example classification', [
        `${sourceRel}:${block.startLine}: block has flowguard-run but no classification marker`,
      ]);
    }
    if (run && (kind !== 'example' || group !== null)) {
      throw new PublicApiExampleError('Invalid flowguard-run usage', [
        `${sourceRel}:${block.startLine}: flowguard-run is only valid on a standalone flowguard-example block`,
      ]);
    }
    classified.push({ block, kind, group, run });
  }
  return classified;
}

export function examplesFromBlocks(sourceRel, blocks) {
  const classified = classifyFencedBlocks(sourceRel, blocks);
  const entries = [];
  const groups = new Map();
  for (const item of classified) {
    if (item.kind === 'illustrative') continue;
    if (item.group === null) {
      entries.push({
        source: sourceRel,
        origins: [item.block.startLine],
        group: null,
        run: item.run,
        code: item.block.code,
      });
      continue;
    }
    let group = groups.get(item.group);
    if (!group) {
      group = {
        source: sourceRel,
        origins: [],
        group: item.group,
        run: false,
        parts: [],
      };
      groups.set(item.group, group);
      entries.push(group);
    }
    group.origins.push(item.block.startLine);
    group.parts.push(item.block.code);
  }
  return entries.map((entry) => {
    if (!entry.parts) return entry;
    return {
      source: entry.source,
      origins: entry.origins,
      group: entry.group,
      run: entry.run,
      code: entry.parts.join('\n\n'),
    };
  });
}

export function examplesFromMarkdown(sourceRel, source) {
  return examplesFromBlocks(sourceRel, extractMarkdownBlocks(source, sourceRel));
}

export function examplesFromSource(sourceRel, source) {
  return examplesFromBlocks(sourceRel, extractSourceBlocks(source, sourceRel));
}

const PACKAGE_IMPORT =
  /(?:from\s+|import\s*\(\s*|import\s+)['"](@flowguard\/core(?:\/[^'"]*)?)['"]/g;

export function extractPackageImportSpecifiers(code) {
  PACKAGE_IMPORT.lastIndex = 0;
  return [...code.matchAll(PACKAGE_IMPORT)]
    .map((match) => match[1])
    .filter((value) => value !== undefined);
}

function collectMarkdownFiles(root) {
  const files = ['README.md', 'PRODUCT_IDENTITY.md', 'PRODUCT_ONE_PAGER.md']
    .map((file) => join(root, file))
    .filter((file) => existsSync(file));
  const visit = (dir) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) visit(join(dir, entry.name));
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        files.push(join(dir, entry.name));
      }
    }
  };
  visit(join(root, 'docs'));
  return files.sort();
}

function collectPublicEntrySources(root) {
  const pkg = JSON.parse(readText(join(root, 'package.json')));
  const sources = new Map();
  for (const target of Object.values(pkg.exports)) {
    const sourcePath = exportTargetToSource(root, target);
    sources.set(sourcePath, sourcePath);
  }
  return [...sources.values()].sort();
}

export function extractPublicApiExamples(root = REPO_ROOT) {
  const examples = [];
  for (const file of collectMarkdownFiles(root)) {
    const sourceRel = relative(root, file).split('\\').join('/');
    examples.push(...examplesFromMarkdown(sourceRel, readText(file)));
  }
  for (const file of collectPublicEntrySources(root)) {
    const sourceRel = relative(root, file).split('\\').join('/');
    examples.push(...examplesFromSource(sourceRel, readText(file)));
  }
  return examples;
}

function markdownTableSpecifiers(markdown, pattern) {
  return [...markdown.matchAll(pattern)]
    .map((match) => match[1])
    .filter((value) => value !== undefined)
    .sort();
}

export function documentedEntryPoints(root = REPO_ROOT) {
  const readme = readText(join(root, 'README.md'));
  const jsdoc = readText(join(root, 'src/index.ts'));
  return {
    readme: markdownTableSpecifiers(readme, /^\|\s*`(@flowguard\/core(?:\/[^`]+)?)`\s*\|/gm),
    jsdoc: markdownTableSpecifiers(jsdoc, /^\s*\*\s*\|\s*`(@flowguard\/core(?:\/[^`]+)?)`\s*\|/gm),
  };
}

export function assertDocumentedEntryPoints(root = REPO_ROOT) {
  const expected = readPackageExportSpecifiers(root);
  const documented = documentedEntryPoints(root);
  const errors = [];
  for (const [source, entries] of Object.entries(documented)) {
    const missing = expected.filter((entry) => !entries.includes(entry));
    const extra = entries.filter((entry) => !expected.includes(entry));
    if (missing.length > 0) errors.push(`${source} missing export entries: ${missing.join(', ')}`);
    if (extra.length > 0)
      errors.push(`${source} lists unknown export entries: ${extra.join(', ')}`);
  }
  if (errors.length > 0)
    throw new PublicApiExampleError('Public API entry-point inventory drift', errors);
}

export function validateExampleImports(examples, allowedSpecifiers) {
  const allowed = new Set(allowedSpecifiers);
  const errors = [];
  for (const example of examples) {
    for (const specifier of extractPackageImportSpecifiers(example.code)) {
      if (!allowed.has(specifier)) {
        errors.push(`${example.source}: undeclared package import '${specifier}'`);
      }
    }
  }
  if (errors.length > 0) throw new PublicApiExampleError('Documented import path drift', errors);
}

function safeFileStem(value) {
  return value.replace(/[^A-Za-z0-9._-]+/g, '-');
}

function formatDiagnostics(diagnostics, tempRoot) {
  const host = {
    getCanonicalFileName: (fileName) => fileName,
    getCurrentDirectory: () => tempRoot,
    getNewLine: () => '\n',
  };
  return ts.formatDiagnostics(diagnostics, host).trim();
}

export function typecheckExamples(tempRoot, rootNames, options = COMPILER_OPTIONS) {
  const program = ts.createProgram(rootNames, options);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  if (diagnostics.length > 0) {
    throw new PublicApiExampleError(
      'Documented public TypeScript examples do not compile against the packed artifact',
      formatDiagnostics(diagnostics, tempRoot).split('\n'),
    );
  }
}

function installPackedArtifact(tempRoot, tarballPath) {
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(
    npm,
    ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock', tarballPath],
    { cwd: tempRoot, encoding: 'utf8', env: { ...process.env, FORCE_COLOR: '0' } },
  );
  if (result.error || result.status !== 0) {
    throw new PublicApiExampleError(
      'Could not install the packed artifact for example compilation',
      [result.error?.message, result.stdout, result.stderr].filter(Boolean),
    );
  }
}

function runExamples(tempRoot, examplesDir, runnable) {
  if (runnable.length === 0) return 0;
  const outDir = join(tempRoot, 'run-build');
  const options = { ...COMPILER_OPTIONS, noEmit: false, outDir, rootDir: examplesDir };
  const program = ts.createProgram(
    runnable.map(({ filePath }) => filePath),
    options,
  );
  const preEmit = ts.getPreEmitDiagnostics(program);
  const emit = program.emit();
  const diagnostics = [...preEmit, ...emit.diagnostics];
  if (diagnostics.length > 0 || emit.emitSkipped) {
    throw new PublicApiExampleError(
      'Documented runnable public TypeScript example failed to emit',
      formatDiagnostics(diagnostics, tempRoot).split('\n'),
    );
  }
  for (const { example, filePath } of runnable) {
    const jsPath = join(outDir, `${basename(filePath).replace(/\.ts$/, '.js')}`);
    const result = spawnSync(process.execPath, [jsPath], {
      cwd: tempRoot,
      encoding: 'utf8',
      env: { ...process.env, FORCE_COLOR: '0' },
    });
    if (result.error || result.status !== 0) {
      throw new PublicApiExampleError(
        `Documented runnable public example failed: ${example.source}`,
        [result.error?.message, result.stdout, result.stderr].filter(Boolean),
      );
    }
  }
  return runnable.length;
}

export function compilePublicApiExamples({ tarball, root = REPO_ROOT, log = console.log } = {}) {
  if (typeof tarball !== 'string' || tarball.length === 0) {
    throw new PublicApiExampleError(
      'Usage: node scripts/check-public-api-examples.mjs --tarball <path>',
    );
  }
  const tarballPath = resolve(root, tarball);
  if (!existsSync(tarballPath)) {
    throw new PublicApiExampleError(`Packed artifact not found: ${tarballPath}`);
  }
  assertDocumentedEntryPoints(root);
  const packageSpecifiers = readPackageExportSpecifiers(root);
  const examples = extractPublicApiExamples(root);
  validateExampleImports(examples, packageSpecifiers);
  if (examples.length === 0) {
    throw new PublicApiExampleError('No documented public TypeScript examples were found');
  }

  const tempRoot = mkdtempSync(join(tmpdir(), 'flowguard-public-api-'));
  try {
    writeFileSync(
      join(tempRoot, 'package.json'),
      `${JSON.stringify({ name: 'flowguard-public-api-examples', private: true, type: 'module' }, null, 2)}\n`,
    );
    installPackedArtifact(tempRoot, tarballPath);
    const examplesDir = join(tempRoot, 'examples');
    mkdirSync(examplesDir, { recursive: true });
    const files = [];
    const runnable = [];
    examples.forEach((example, index) => {
      const filePath = join(
        examplesDir,
        `${String(index).padStart(2, '0')}-${safeFileStem(example.source)}.ts`,
      );
      const groupNote = example.group ? ` [group ${example.group}]` : '';
      writeFileSync(
        filePath,
        `// Public API example from ${example.source} (lines ${example.origins.join(', ')})${groupNote}\n${example.code}\n\nexport {};\n`,
      );
      files.push(filePath);
      if (example.run) runnable.push({ example, filePath });
    });
    const entrypointProbe = join(examplesDir, 'entrypoints.ts');
    writeFileSync(
      entrypointProbe,
      `${packageSpecifiers.map((specifier) => `import '${specifier}';`).join('\n')}\nexport {};\n`,
    );
    files.push(entrypointProbe);
    writeFileSync(
      join(tempRoot, 'tsconfig.json'),
      `${JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2022',
            module: 'NodeNext',
            moduleResolution: 'NodeNext',
            strict: true,
            exactOptionalPropertyTypes: true,
            noEmit: true,
            skipLibCheck: true,
            verbatimModuleSyntax: true,
            forceConsistentCasingInFileNames: true,
          },
          include: ['examples/**/*.ts'],
        },
        null,
        2,
      )}\n`,
    );
    typecheckExamples(tempRoot, files);
    const executed = runExamples(tempRoot, examplesDir, runnable);
    log(
      `[public-api-examples] OK: compiled ${examples.length} documented example file(s), executed ${executed} runnable example(s), and verified ${packageSpecifiers.length} export entry point(s) against ${basename(tarballPath)}`,
    );
    return { examples: examples.length, executed, entrypoints: packageSpecifiers.length };
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

function parseTarballArg(argv) {
  const index = argv.indexOf('--tarball');
  if (index === -1) return undefined;
  return argv[index + 1];
}

function runMain() {
  try {
    compilePublicApiExamples({ tarball: parseTarballArg(process.argv.slice(2)) });
  } catch (error) {
    if (error instanceof PublicApiExampleError) {
      console.error(`[public-api-examples] ERROR: ${error.message}`);
      for (const detail of error.details ?? []) {
        if (typeof detail === 'string' && detail.trim()) console.error(detail);
      }
    } else {
      console.error(
        `[public-api-examples] ERROR: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runMain();
}
