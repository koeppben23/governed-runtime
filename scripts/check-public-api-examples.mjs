#!/usr/bin/env node
/**
 * Compile every documented public TypeScript example against the packed
 * `@flowguard/core` artifact.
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
const IGNORED_DIRS = new Set(['.git', '.opencode', 'coverage', 'dist', 'node_modules', 'vendor']);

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

export function extractMarkdownTsBlocks(source) {
  const lines = source.split('\n');
  const blocks = [];
  let open;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (!open) {
      const fence = /^```\s*(ts|typescript)\s*$/.exec(line);
      if (fence) open = { startLine: index + 1, language: fence[1], lines: [] };
      continue;
    }
    if (/^```\s*$/.test(line)) {
      blocks.push({
        startLine: open.startLine,
        language: open.language,
        code: open.lines.join('\n'),
      });
      open = undefined;
      continue;
    }
    open.lines.push(line);
  }
  return blocks;
}

export function extractSourceTsBlocks(source) {
  const lines = source.split('\n');
  const blocks = [];
  let open;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (!open) {
      const fence = /^\s*\*\s*```\s*(ts|typescript)\s*$/.exec(line);
      if (fence) open = { startLine: index + 1, language: fence[1], lines: [] };
      continue;
    }
    if (/^\s*\*\s*```\s*$/.test(line)) {
      blocks.push({
        startLine: open.startLine,
        language: open.language,
        code: open.lines.join('\n'),
      });
      open = undefined;
      continue;
    }
    open.lines.push(line.replace(/^\s*\*\s?/, ''));
  }
  return blocks;
}

const PACKAGE_IMPORT =
  /(?:from\s+|import\s*\(\s*|import\s+)['"](@flowguard\/core(?:\/[^'"]*)?)['"]/g;

export function hasPackageImport(code) {
  PACKAGE_IMPORT.lastIndex = 0;
  return PACKAGE_IMPORT.test(code);
}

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

function combineBlocks(sourceRel, blocks) {
  const origins = blocks.map((block) => block.startLine);
  const code =
    blocks
      .map((block) => `// Source: ${sourceRel}:${block.startLine}\n${block.code}`)
      .join('\n\n') + '\n';
  return { source: sourceRel, origins, code };
}

export function extractPublicApiExamples(root = REPO_ROOT) {
  const examples = [];
  for (const file of collectMarkdownFiles(root)) {
    const sourceRel = relative(root, file).split('\\').join('/');
    const blocks = extractMarkdownTsBlocks(readText(file)).filter((block) =>
      hasPackageImport(block.code),
    );
    if (blocks.length > 0) examples.push(combineBlocks(sourceRel, blocks));
  }
  for (const file of collectPublicEntrySources(root)) {
    const sourceRel = relative(root, file).split('\\').join('/');
    const blocks = extractSourceTsBlocks(readText(file)).filter((block) =>
      hasPackageImport(block.code),
    );
    if (blocks.length > 0) examples.push(combineBlocks(sourceRel, blocks));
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

export function typecheckExamples(tempRoot, rootNames) {
  const options = {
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
    const files = examples.map((example, index) => {
      const filePath = join(
        examplesDir,
        `${String(index).padStart(2, '0')}-${safeFileStem(example.source)}.ts`,
      );
      writeFileSync(
        filePath,
        `// Public API example from ${example.source} (lines ${example.origins.join(', ')})\n${example.code}`,
      );
      return filePath;
    });
    const entrypointProbe = join(examplesDir, 'entrypoints.ts');
    writeFileSync(
      entrypointProbe,
      `${packageSpecifiers.map((specifier) => `import '${specifier}';`).join('\n')}\n`,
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
    log(
      `[public-api-examples] OK: compiled ${examples.length} documented example file(s) and ${packageSpecifiers.length} export entry point(s) against ${basename(tarballPath)}`,
    );
    return { examples: examples.length, entrypoints: packageSpecifiers.length };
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
