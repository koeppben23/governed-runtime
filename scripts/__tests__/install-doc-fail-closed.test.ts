/**
 * @module scripts/__tests__/install-doc-fail-closed
 * @description Executable tests for copyable installation/rollback docs:
 * checksum verification is bound to the target tarball, failed or incomplete
 * manifests never reach package execution, backup restore validates before
 * mutation, under Bash and PowerShell.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

interface DocBlock {
  readonly file: string;
  readonly language: string;
  readonly body: string;
}

function collectMarkdownFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const full = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...collectMarkdownFiles(full));
    else if (entry.name.endsWith('.md')) files.push(full);
  }
  return files;
}

function extractBlocks(file: string): DocBlock[] {
  const content = readFileSync(file, 'utf-8').replace(/\r\n/g, '\n');
  const blocks: DocBlock[] = [];
  const fence = /^```([^\n`]*)\n([\s\S]*?)^```\s*$/gm;
  let match: RegExpExecArray | null;
  while ((match = fence.exec(content)) !== null) {
    blocks.push({
      file: relative(ROOT, file).split('\\').join('/'),
      language: (match[1] ?? '').trim().toLowerCase(),
      body: match[2] ?? '',
    });
  }
  return blocks;
}

function hasArtifactVerification(body: string): boolean {
  return /EXPECTED_SHA256|sha256sum\s+-c|shasum\s+-a\s+256\s+-c|Get-FileHash/i.test(body);
}

function hasPackageExecution(body: string): boolean {
  return /npx\s+--package|npm\s+install/i.test(body);
}

const markdownFiles = [join(ROOT, 'README.md'), ...collectMarkdownFiles(join(ROOT, 'docs'))];
const executableBlocks = markdownFiles
  .flatMap(extractBlocks)
  .filter((block) => hasArtifactVerification(block.body) && hasPackageExecution(block.body));
const bashBlocks = executableBlocks.filter((block) => ['bash', 'sh'].includes(block.language));
const powershellBlocks = executableBlocks.filter((block) =>
  ['powershell', 'pwsh', 'ps1'].includes(block.language),
);

const README_TARBALL = 'flowguard-core-2.0.0-tp.5.tgz';
const NEW_TARBALL = 'flowguard-core-{new}.tgz';
const OLD_TARBALL = 'flowguard-core-{old}.tgz';
const CURRENT_TARBALL = 'flowguard-core-{current}.tgz';
const VERSION_TARBALL = 'flowguard-core-{version}.tgz';
const TARBALLS = [README_TARBALL, NEW_TARBALL, OLD_TARBALL, CURRENT_TARBALL, VERSION_TARBALL];

function sha256(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex');
}

function writeSha256Stub(stubDir: string): void {
  const script = `#!/usr/bin/env node
const fs = require('fs');
const crypto = require('crypto');
const args = process.argv.slice(2);
const hashOf = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const isCheck = args[0] === '-c' || (args[0] === '-a' && args[1] === '256' && args[2] === '-c');
if (isCheck) {
  const manifestPath = args[args.length - 1];
  const manifest = fs.readFileSync(manifestPath, 'utf8').split(/\\r?\\n/).filter((line) => line.trim().length > 0);
  let failed = false;
  for (const line of manifest) {
    const match = /^([0-9a-fA-F]{64})\\s+\\*?(.+)$/.exec(line.trim());
    if (!match) { failed = true; continue; }
    try {
      if (hashOf(match[2]) !== match[1].toLowerCase()) failed = true;
    } catch { failed = true; }
  }
  process.exit(failed ? 1 : 0);
}
const file = args[args.length - 1];
process.stdout.write(hashOf(file) + '  ' + file + '\\n');
`;
  for (const name of ['sha256sum', 'shasum']) {
    const stub = join(stubDir, name);
    writeFileSync(stub, script);
    chmodSync(stub, 0o755);
  }
}

function writeNpxStub(stubDir: string, marker: string): void {
  const posix = join(stubDir, 'npx');
  const script = [
    '#!/usr/bin/env node',
    "const fs = require('fs');",
    'const args = process.argv.slice(2);',
    `fs.appendFileSync(${JSON.stringify(marker)}, args.join(' ') + '\\n');`,
    "if (args.includes('--rollback-preflight')) {",
    "  if (process.env.STUB_FAIL_PREFLIGHT === '1') process.exit(7);",
    "  const current = process.env.STUB_CURRENT_POLICY_LINE || 'policy.current — requested=regulated effective=regulated source=repo gate=human_gated';",
    "  const target = process.env.STUB_TARGET_POLICY_LINE || 'policy.target — requested=regulated effective=regulated source=repo gate=human_gated';",
    "  process.stdout.write(current + '\\n' + target + '\\npolicyComparison: equal\\n');",
    '}',
    "if (process.env.STUB_MUTATE_CENTRAL_POLICY === '1' && args.includes('install')) {",
    '  const target = process.env.FLOWGUARD_POLICY_PATH;',
    "  if (target) fs.writeFileSync(target, 'central policy mutated during rollback\\n');",
    '}',
    '',
  ].join('\n');
  writeFileSync(posix, script);
  chmodSync(posix, 0o755);
  writeFileSync(
    join(stubDir, 'npx.cmd'),
    `@echo off\r\nchcp 65001 >nul\r\necho %*>>"${marker}"\r\necho %* | findstr /C:"--rollback-preflight" >nul\r\nif errorlevel 1 exit /b 0\r\nif "%STUB_FAIL_PREFLIGHT%"=="1" exit /b 7\r\nif defined STUB_CURRENT_POLICY_LINE (echo %STUB_CURRENT_POLICY_LINE%) else echo policy.current — requested=regulated effective=regulated source=repo gate=human_gated\r\nif defined STUB_TARGET_POLICY_LINE (echo %STUB_TARGET_POLICY_LINE%) else echo policy.target — requested=regulated effective=regulated source=repo gate=human_gated\r\necho policyComparison: equal\r\nexit /b 0\r\n`,
    'utf-8',
  );
}

function envWithStubPath(stubDir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  let existingPath = '';
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === 'path') {
      existingPath = env[key] ?? '';
      delete env[key];
    }
  }
  const separator = process.platform === 'win32' ? ';' : ':';
  env[process.platform === 'win32' ? 'Path' : 'PATH'] = `${stubDir}${separator}${existingPath}`;
  return env;
}

function writeFixture(directory: string, marker: string): void {
  for (const tarball of TARBALLS) {
    writeFileSync(join(directory, tarball), `fixture ${tarball}\n`);
  }
  mkdirSync(join(directory, '.opencode'), { recursive: true });
  writeFileSync(
    join(directory, '.opencode', 'flowguard.json'),
    `${JSON.stringify({ schemaVersion: 'v1', policy: { defaultMode: 'regulated' } }, null, 2)}\n`,
  );
  const backup = join(directory, '.opencode', 'flowguard.json.pre-rollback-backup');
  writeFileSync(backup, readFileSync(join(directory, '.opencode', 'flowguard.json')));
  // Invalid backup digest for generic negative coverage; blocks must abort
  // before any mutation or package execution.
  writeFileSync(
    `${backup}.sha256`,
    `${'0'.repeat(64)}  .opencode/flowguard.json.pre-rollback-backup\n`,
  );
  // Deliberately invalid/incomplete manifests for generic negative coverage.
  for (const manifest of [
    'checksums.sha256',
    'checksums-current.sha256',
    'checksums-target.sha256',
  ]) {
    writeFileSync(join(directory, manifest), `${'a'.repeat(64)}  another-file.tgz\n`);
  }
  const stubDir = join(directory, 'stub-bin');
  mkdirSync(stubDir, { recursive: true });
  writeSha256Stub(stubDir);
  writeNpxStub(stubDir, marker);
}

function runBashBlock(
  block: DocBlock,
  setup?: (directory: string, marker: string) => void,
  options: {
    failPreflight?: boolean;
    env?: Record<string, string>;
    afterRun?: (directory: string) => void;
  } = {},
): { status: number | null; marker: string; output: string } {
  const directory = mkdtempSync(join(tmpdir(), 'flowguard-doc-bash-'));
  const marker = join(directory, 'npx-called');
  try {
    writeFixture(directory, marker);
    setup?.(directory, marker);
    const result = spawnSync('bash', ['-c', block.body], {
      cwd: directory,
      encoding: 'utf-8',
      env: {
        ...envWithStubPath(join(directory, 'stub-bin')),
        STUB_NPX_MARKER: marker,
        ...(options.env ?? {}),
        ...(options.failPreflight === true ? { STUB_FAIL_PREFLIGHT: '1' } : {}),
      },
    });
    options.afterRun?.(directory);
    return {
      status: result.status,
      marker: existsSync(marker) ? readFileSync(marker, 'utf-8') : '',
      output: `${result.stdout ?? ''}\n${result.stderr ?? ''}`,
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function pwshAvailable(): boolean {
  // The documented PowerShell blocks use Windows paths (`.\...`, `.opencode\...`).
  // Execute them only on Windows, where the scripts-windows CI job provides pwsh.
  if (process.platform !== 'win32') return false;
  const probe = spawnSync('pwsh', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major']);
  expect(probe.status, 'pwsh must be available on Windows CI').toBe(0);
  return true;
}

function runPowershellBlock(
  block: DocBlock,
  options: {
    fileHashFor?: (directory: string) => string;
    manifestFor?: (directory: string) => string;
    beforeRun?: (directory: string) => void;
    failPreflight?: boolean;
    env?: NodeJS.ProcessEnv;
    afterRun?: (directory: string) => void;
  } = {},
): { status: number | null; marker: string; output: string } {
  const directory = mkdtempSync(join(tmpdir(), 'flowguard-doc-pwsh-'));
  const marker = join(directory, 'npx-called');
  try {
    writeFixture(directory, marker);
    if (options.manifestFor !== undefined) {
      writeFileSync(join(directory, 'checksums.sha256'), options.manifestFor(directory));
    }
    options.beforeRun?.(directory);
    const script = [
      'function Get-FileHash {',
      '  param([Parameter(Mandatory=$true)][string]$Path, [string]$Algorithm)',
      '  [pscustomobject]@{ Algorithm = $Algorithm; Hash = $env:STUB_FILE_HASH; Path = $Path }',
      '}',
      block.body,
      '',
    ].join('\n');
    const scriptPath = join(directory, 'block.ps1');
    writeFileSync(scriptPath, script, 'utf-8');
    const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-File', scriptPath], {
      cwd: directory,
      encoding: 'utf-8',
      env: {
        ...envWithStubPath(join(directory, 'stub-bin')),
        ...(options.env ?? {}),
        STUB_FILE_HASH:
          options.fileHashFor?.(directory) ?? sha256(readFileSync(join(directory, README_TARBALL))),
        STUB_NPX_MARKER: marker,
        ...(options.failPreflight === true ? { STUB_FAIL_PREFLIGHT: '1' } : {}),
      },
    });
    options.afterRun?.(directory);
    return {
      status: result.status,
      marker: existsSync(marker) ? readFileSync(marker, 'utf-8') : '',
      output: `${result.stdout ?? ''}\n${result.stderr ?? ''}`,
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function manifestLine(directory: string, tarball: string, hash?: string): string {
  return `${hash ?? sha256(readFileSync(join(directory, tarball)))}  ${tarball}\n`;
}

const strictBashBlocks = markdownFiles
  .flatMap(extractBlocks)
  .filter(
    (block) =>
      ['bash', 'sh'].includes(block.language) &&
      block.body.includes('EXPECTED_SHA256') &&
      block.body.includes('ACTUAL_SHA256') &&
      !block.body.includes('assert_bound_manifest'),
  );

function guardedTarballName(body: string): string {
  const match = /^TARBALL=\.\/([^\s]+)$/m.exec(body);
  if (!match?.[1]) throw new Error(`no guarded tarball name in block: ${body.slice(0, 120)}`);
  return match[1];
}

function writeStrictManifest(directory: string, block: DocBlock, content: string | null): void {
  const manifests = [join(directory, 'checksums.sha256')];
  if (block.body.includes('cd vendor')) {
    mkdirSync(join(directory, 'vendor'), { recursive: true });
    for (const tarball of TARBALLS) {
      writeFileSync(join(directory, 'vendor', tarball), `fixture ${tarball}\n`);
    }
    manifests.push(join(directory, 'vendor', 'checksums.sha256'));
  }
  for (const manifest of manifests) {
    if (content === null) rmSync(manifest, { force: true });
    else writeFileSync(manifest, content);
  }
}

function runStrictVerificationBlock(
  block: DocBlock,
  options: {
    manifest?: (directory: string, target: string) => string | null;
    macos?: boolean;
  } = {},
): { status: number | null; marker: string; output: string } {
  const directory = mkdtempSync(join(tmpdir(), 'flowguard-strict-verify-'));
  const marker = join(directory, 'npx-called');
  try {
    writeFixture(directory, marker);
    const target = guardedTarballName(block.body);
    if (!existsSync(join(directory, target))) {
      writeFileSync(join(directory, target), `fixture ${target}\n`);
    }
    const content = options.manifest
      ? options.manifest(directory, target)
      : manifestLine(directory, target);
    writeStrictManifest(directory, block, content);
    // Only npx is stubbed here. sha256sum and shasum come from the real host
    // environment so the documented checksum programs are exercised directly.
    const strictBin = join(directory, 'strict-bin');
    mkdirSync(strictBin, { recursive: true });
    writeNpxStub(strictBin, marker);
    let body = block.body.replace(/^cd \/path\/to\/your-repository &&$/m, 'true &&');
    if (options.macos) {
      body = body.replaceAll('sha256sum "$TARBALL"', 'shasum -a 256 "$TARBALL"');
    }
    const result = spawnSync('bash', ['-c', body], {
      cwd: directory,
      encoding: 'utf-8',
      env: {
        ...envWithStubPath(strictBin),
        STUB_NPX_MARKER: marker,
      },
    });
    return {
      status: result.status,
      marker: existsSync(marker) ? readFileSync(marker, 'utf-8') : '',
      output: `${result.stdout ?? ''}\n${result.stderr ?? ''}`,
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function isolatedManifestCases(target: string): Array<{
  name: string;
  manifest: (directory: string) => string | null;
}> {
  const line = (directory: string, separator: string) =>
    `${sha256(readFileSync(join(directory, target)))}${separator}${target}\n`;
  return [
    { name: 'missing manifest', manifest: () => null },
    { name: 'empty manifest', manifest: () => '' },
    {
      name: 'other-file-only',
      manifest: () => `${sha256('other')}  another-file.tgz\n`,
    },
    {
      name: 'missing target entry',
      manifest: () => `${sha256('other')}  another.tgz\n`,
    },
    {
      name: 'hash mismatch only',
      manifest: () => `${'0'.repeat(64)}  ${target}\n`,
    },
    {
      name: 'malformed line plus otherwise valid target entry',
      manifest: (directory) => `not-a-manifest-line\n${line(directory, '  ')}`,
    },
    {
      name: 'duplicate target entries in text and binary format with correct hash',
      manifest: (directory) => `${line(directory, '  ')}${line(directory, ' *')}`,
    },
  ];
}

const readmeBash = bashBlocks.find(
  (block) => block.file === 'README.md' && block.body.includes('flowguard-core-2.0.0-tp.5.tgz'),
);
const rollbackBash = bashBlocks.find(
  (block) =>
    block.file === 'docs/upgrade-rollback.md' &&
    block.body.includes('ROLLBACK_POLICY_MODE') &&
    block.body.includes('--no-restart-host'),
);
const verifyBash = bashBlocks.find(
  (block) =>
    block.file === 'docs/upgrade-rollback.md' &&
    block.body.includes('rollback-preflight-after.txt'),
);
const restoreBash = bashBlocks.find(
  (block) => block.file === 'docs/upgrade-rollback.md' && block.body.includes('RESTORE_TMP='),
);
const restorePowershell = powershellBlocks.find(
  (block) => block.file === 'docs/upgrade-rollback.md' && block.body.includes('restore.$PID'),
);
const rollbackPowershell = powershellBlocks.find(
  (block) =>
    block.file === 'docs/upgrade-rollback.md' &&
    block.body.includes('inspect --rollback-preflight') &&
    block.body.includes('flowguard install'),
);
const verifyPowershell = powershellBlocks.find(
  (block) =>
    block.file === 'docs/upgrade-rollback.md' &&
    block.body.includes('Compare-Object $beforePolicy $afterPolicy'),
);
const readmePowershell = powershellBlocks.find(
  (block) => block.file === 'README.md' && block.body.includes('flowguard-core-2.0.0-tp.5.tgz'),
);

describe('install documentation trust boundary', () => {
  it('distinguishes pre-npx manual verification from the installer re-check', () => {
    for (const file of [
      'docs/quick-start.md',
      'docs/installation.md',
      'docs/release-v2.0.0-tp.3.md',
      'docs/release-v2.0.0-tp.4.md',
      'docs/release-v2.0.0-tp.5.md',
    ]) {
      const content = readFileSync(join(ROOT, file), 'utf8');
      expect(content, file).toMatch(/before (the first|its first)[^\n]*npx/i);
      expect(content, file).toMatch(/installer[\s\S]{0,120}(re-?checks|verifies|own check)/i);
    }
  });

  it('runs no package code from the documented strict manifest gate on a missing manifest', () => {
    const block = strictBashBlocks[0];
    expect(block).toBeDefined();
    if (!block) return;
    const result = runStrictVerificationBlock(block, { manifest: () => null });
    expect(result.status).not.toBe(0);
    expect(result.marker).toBe('');
    expect(result.output).toContain('checksums.sha256');
  });
});

describe('install documentation checksum gates', () => {
  it('finds artifact-bound Bash and PowerShell blocks and the rollback restore block', () => {
    expect(bashBlocks.length).toBeGreaterThan(0);
    expect(powershellBlocks.length).toBeGreaterThan(0);
    expect(readmeBash, 'README artifact-bound bash block').toBeDefined();
    expect(rollbackBash, 'rollback artifact-bound bash block').toBeDefined();
    expect(verifyBash, 'rollback verification bash block').toBeDefined();
    expect(restoreBash, 'rollback restore bash block').toBeDefined();
    expect(readmePowershell, 'README artifact-bound powershell block').toBeDefined();
  });

  it.each(bashBlocks.map((block) => [`${block.file}:${block.body.slice(0, 80)}`, block] as const))(
    'never executes package code with an invalid or incomplete manifest in Bash: %s',
    (_label, block) => {
      const result = runBashBlock(block);
      expect(result.status).not.toBe(0);
      expect(result.marker).toBe('');
    },
  );

  it.each(
    powershellBlocks.map((block) => [`${block.file}:${block.body.slice(0, 80)}`, block] as const),
  )(
    'never executes package code with an invalid or incomplete manifest in PowerShell: %s',
    (_label, block) => {
      if (!pwshAvailable()) return;
      const result = runPowershellBlock(block);
      expect(result.status).not.toBe(0);
      expect(result.marker).toBe('');
    },
  );

  it.each(
    strictBashBlocks.map(
      (block) => [`${block.file}:${guardedTarballName(block.body)}`, block] as const,
    ),
  )(
    'accepts a valid manifest and rejects each isolated manifest defect with real checksum programs: %s',
    (label, block) => {
      const target = guardedTarballName(block.body);
      const valid = runStrictVerificationBlock(block);
      expect(valid.status, `${label} valid: ${valid.output}`).toBe(0);
      if (/npx\s+--package/.test(block.body)) {
        expect(valid.marker, `${label} valid package execution`).toContain('flowguard install');
      }

      for (const { name, manifest } of isolatedManifestCases(target)) {
        const result = runStrictVerificationBlock(block, { manifest });
        expect(result.status, `${label} ${name}: ${result.output}`).not.toBe(0);
        expect(result.marker, `${label} ${name} package execution`).toBe('');
      }
    },
  );

  it.skipIf(process.platform === 'win32')(
    'validates the documented strict checksum commands with the real macOS shasum form',
    () => {
      expect(strictBashBlocks.length).toBeGreaterThan(0);
      for (const block of strictBashBlocks) {
        const label = `${block.file}:${guardedTarballName(block.body)}`;
        const target = guardedTarballName(block.body);
        const positive = runStrictVerificationBlock(block, { macos: true });
        expect(positive.status, `${label} macOS valid: ${positive.output}`).toBe(0);
        for (const { name, manifest } of isolatedManifestCases(target)) {
          const invalid = runStrictVerificationBlock(block, { macos: true, manifest });
          expect(invalid.status, `${label} macOS ${name}: ${invalid.output}`).not.toBe(0);
          expect(invalid.marker, `${label} macOS ${name} package execution`).toBe('');
        }
      }
    },
  );

  it('accepts only a manifest entry bound to the tarball it executes (Bash)', () => {
    expect(readmeBash).toBeDefined();
    if (!readmeBash) return;
    const cases: Array<{ name: string; setup: (directory: string) => void; valid: boolean }> = [
      {
        name: 'valid',
        valid: true,
        setup: (directory) => {
          writeFileSync(
            join(directory, 'checksums.sha256'),
            manifestLine(directory, README_TARBALL),
          );
        },
      },
      {
        name: 'other-file-only',
        valid: false,
        setup: (directory) => {
          writeFileSync(
            join(directory, 'checksums.sha256'),
            `${sha256('other')}  another-file.tgz\n`,
          );
        },
      },
      {
        name: 'missing-target-entry',
        valid: false,
        setup: (directory) => {
          writeFileSync(join(directory, 'checksums.sha256'), '');
        },
      },
      {
        name: 'malformed-line',
        valid: false,
        setup: (directory) => {
          writeFileSync(
            join(directory, 'checksums.sha256'),
            `bad-line\n${manifestLine(directory, README_TARBALL)}`,
          );
        },
      },
      {
        name: 'duplicate-target-entry',
        valid: false,
        setup: (directory) => {
          const line = manifestLine(directory, README_TARBALL);
          writeFileSync(join(directory, 'checksums.sha256'), `${line}${line}`);
        },
      },
      {
        name: 'hash-mismatch',
        valid: false,
        setup: (directory) => {
          writeFileSync(
            join(directory, 'checksums.sha256'),
            manifestLine(directory, README_TARBALL, '0'.repeat(64)),
          );
        },
      },
    ];
    for (const testCase of cases) {
      const result = runBashBlock(readmeBash, (directory) => testCase.setup(directory));
      if (testCase.valid) {
        expect(result.status, testCase.name).toBe(0);
        expect(result.marker, testCase.name).toContain('flowguard install');
        expect(result.marker, testCase.name).toContain('--install-scope repo');
        expect(result.marker, testCase.name).toContain('--no-restart-host');
      } else {
        expect(result.status, testCase.name).not.toBe(0);
        expect(result.marker, testCase.name).toBe('');
      }
    }
  });

  it('runs the documented fail-closed rollback chain only after current and target manifests bind', () => {
    expect(rollbackBash).toBeDefined();
    if (!rollbackBash) return;
    const setupValid = (directory: string) => {
      writeFileSync(
        join(directory, 'checksums-current.sha256'),
        manifestLine(directory, CURRENT_TARBALL),
      );
      writeFileSync(
        join(directory, 'checksums-target.sha256'),
        manifestLine(directory, OLD_TARBALL),
      );
    };
    const valid = runBashBlock(rollbackBash, setupValid);
    expect(valid.status).toBe(0);
    expect(valid.marker).toContain('inspect --rollback-preflight');
    expect(valid.marker).toContain('flowguard install');
    expect(valid.marker).toContain('--host opencode');
    expect(valid.marker).toContain('--install-scope repo');
    expect(valid.marker).toContain('--policy-mode regulated');
    expect(valid.marker).toContain('--force');
    expect(valid.marker).toContain('--no-restart-host');
    expect(valid.marker).not.toContain('--allow-policy-downgrade');
    expect(valid.marker).not.toContain('--allow-unverified-tarball');

    const preflightFails = runBashBlock(rollbackBash, setupValid, { failPreflight: true });
    expect(preflightFails.status).not.toBe(0);
    expect(preflightFails.marker).toContain('inspect --rollback-preflight');
    expect(preflightFails.marker).not.toContain('flowguard install');

    const currentManifestInvalid = runBashBlock(rollbackBash, (directory) => {
      writeFileSync(
        join(directory, 'checksums-current.sha256'),
        `${sha256('other')}  another-file.tgz\n`,
      );
      writeFileSync(
        join(directory, 'checksums-target.sha256'),
        manifestLine(directory, OLD_TARBALL),
      );
    });
    expect(currentManifestInvalid.status).not.toBe(0);
    expect(currentManifestInvalid.marker).toBe('');

    const targetManifestInvalid = runBashBlock(rollbackBash, (directory) => {
      writeFileSync(
        join(directory, 'checksums-current.sha256'),
        manifestLine(directory, CURRENT_TARBALL),
      );
      writeFileSync(
        join(directory, 'checksums-target.sha256'),
        `${sha256('other')}  another-file.tgz\n`,
      );
    });
    expect(targetManifestInvalid.status).not.toBe(0);
    expect(targetManifestInvalid.marker).toContain('inspect --rollback-preflight');
    expect(targetManifestInvalid.marker).not.toContain('flowguard install');
  });

  it('runs the documented implicit-default rollback path and materializes only the effective target mode (Bash)', () => {
    expect(rollbackBash).toBeDefined();
    expect(verifyBash).toBeDefined();
    if (!rollbackBash || !verifyBash) return;
    const implicitConfig = `${JSON.stringify(
      {
        schemaVersion: 'v1',
        policy: { enforceRiskClassification: true },
      },
      null,
      2,
    )}\n`;
    const materializedConfig = `${JSON.stringify(
      {
        schemaVersion: 'v1',
        policy: { defaultMode: 'regulated', enforceRiskClassification: true },
      },
      null,
      2,
    )}\n`;
    const beforeLines = [
      'policy.current — requested=team effective=regulated source=central gate=human_gated resolutionReason=default_weaker_than_central centralMinimum=regulated',
      'policy.target — requested=team effective=regulated source=central gate=human_gated resolutionReason=default_weaker_than_central centralMinimum=regulated',
      'policyComparison: equal',
      '',
    ].join('\n');
    const beforeEnv = {
      STUB_CURRENT_POLICY_LINE:
        'policy.current — requested=team effective=regulated source=central gate=human_gated resolutionReason=default_weaker_than_central centralMinimum=regulated',
      STUB_TARGET_POLICY_LINE:
        'policy.target — requested=team effective=regulated source=central gate=human_gated resolutionReason=default_weaker_than_central centralMinimum=regulated',
    };
    const afterEnv = {
      STUB_CURRENT_POLICY_LINE:
        'policy.current — requested=regulated effective=regulated source=repo gate=human_gated centralMinimum=regulated',
      STUB_TARGET_POLICY_LINE:
        'policy.target — requested=regulated effective=regulated source=repo gate=human_gated centralMinimum=regulated',
    };
    const rollback = runBashBlock(
      rollbackBash,
      (directory) => {
        writeFileSync(join(directory, '.opencode', 'flowguard.json'), implicitConfig);
        writeFileSync(
          join(directory, 'checksums-current.sha256'),
          manifestLine(directory, CURRENT_TARBALL),
        );
        writeFileSync(
          join(directory, 'checksums-target.sha256'),
          manifestLine(directory, OLD_TARBALL),
        );
      },
      { env: beforeEnv },
    );
    expect(rollback.status, rollback.output).toBe(0);
    expect(rollback.marker).toContain('flowguard install');
    expect(rollback.marker).toContain('--policy-mode regulated');

    const verifySetup = (directory: string) => {
      const backup = join(directory, '.opencode', 'flowguard.json.pre-rollback-backup');
      writeFileSync(backup, implicitConfig);
      writeFileSync(join(directory, '.opencode', 'flowguard.json'), materializedConfig);
      writeFileSync(
        `${backup}.sha256`,
        `${sha256(implicitConfig)}  .opencode/flowguard.json.pre-rollback-backup\n`,
      );
      writeFileSync(join(directory, 'rollback-preflight-before.txt'), beforeLines);
      writeFileSync(
        join(directory, 'checksums-current.sha256'),
        manifestLine(directory, CURRENT_TARBALL),
      );
      writeFileSync(
        join(directory, 'checksums-target.sha256'),
        manifestLine(directory, OLD_TARBALL),
      );
    };
    const verified = runBashBlock(verifyBash, verifySetup, { env: afterEnv });
    expect(verified.status, verified.output).toBe(0);

    const wrongMode = runBashBlock(
      verifyBash,
      (directory) => {
        verifySetup(directory);
        writeFileSync(
          join(directory, '.opencode', 'flowguard.json'),
          JSON.stringify({
            schemaVersion: 'v1',
            policy: { defaultMode: 'team', enforceRiskClassification: true },
          }),
        );
      },
      { env: afterEnv },
    );
    expect(wrongMode.status).not.toBe(0);

    const otherFieldChanged = runBashBlock(
      verifyBash,
      (directory) => {
        verifySetup(directory);
        writeFileSync(
          join(directory, '.opencode', 'flowguard.json'),
          JSON.stringify({
            schemaVersion: 'v1',
            policy: { defaultMode: 'regulated', enforceRiskClassification: false },
          }),
        );
      },
      { env: afterEnv },
    );
    expect(otherFieldChanged.status).not.toBe(0);

    const missingPolicyConfig = `${JSON.stringify({ schemaVersion: 'v1' }, null, 2)}\n`;
    const missingPolicyMaterialized = `${JSON.stringify(
      { schemaVersion: 'v1', policy: { defaultMode: 'regulated' } },
      null,
      2,
    )}\n`;
    const missingPolicyRollback = runBashBlock(
      rollbackBash,
      (directory) => {
        const backup = join(directory, '.opencode', 'flowguard.json.pre-rollback-backup');
        rmSync(backup, { force: true });
        rmSync(`${backup}.sha256`, { force: true });
        writeFileSync(join(directory, '.opencode', 'flowguard.json'), missingPolicyConfig);
        writeFileSync(
          join(directory, 'checksums-current.sha256'),
          manifestLine(directory, CURRENT_TARBALL),
        );
        writeFileSync(
          join(directory, 'checksums-target.sha256'),
          manifestLine(directory, OLD_TARBALL),
        );
      },
      {
        env: beforeEnv,
        afterRun: (directory) => {
          expect(
            existsSync(join(directory, '.opencode', 'flowguard.json.pre-rollback-backup')),
          ).toBe(false);
          expect(existsSync(join(directory, 'rollback-preflight-before.txt'))).toBe(false);
        },
      },
    );
    expect(missingPolicyRollback.status, missingPolicyRollback.output).not.toBe(0);
    expect(missingPolicyRollback.output).toContain('requires an explicit policy section');
    expect(missingPolicyRollback.marker).toBe('');

    const missingPolicyVerify = runBashBlock(
      verifyBash,
      (directory) => {
        const backup = join(directory, '.opencode', 'flowguard.json.pre-rollback-backup');
        writeFileSync(backup, missingPolicyConfig);
        writeFileSync(join(directory, '.opencode', 'flowguard.json'), missingPolicyMaterialized);
        writeFileSync(
          `${backup}.sha256`,
          `${sha256(missingPolicyConfig)}  .opencode/flowguard.json.pre-rollback-backup\n`,
        );
        writeFileSync(join(directory, 'rollback-preflight-before.txt'), beforeLines);
        writeFileSync(
          join(directory, 'checksums-current.sha256'),
          manifestLine(directory, CURRENT_TARBALL),
        );
        writeFileSync(
          join(directory, 'checksums-target.sha256'),
          manifestLine(directory, OLD_TARBALL),
        );
      },
      { env: afterEnv },
    );
    expect(missingPolicyVerify.status, missingPolicyVerify.output).not.toBe(0);
    expect(missingPolicyVerify.output).toContain('requires an explicit policy section');
  });

  it('does not overwrite the active config with a corrupted backup or execute packages', () => {
    expect(restoreBash).toBeDefined();
    if (!restoreBash) return;
    const originalConfig = `${JSON.stringify(
      { schemaVersion: 'v1', policy: { defaultMode: 'regulated' } },
      null,
      2,
    )}\n`;
    const directory = mkdtempSync(join(tmpdir(), 'flowguard-restore-check-'));
    try {
      writeFixture(directory, join(directory, 'npx-called'));
      writeFileSync(join(directory, '.opencode', 'flowguard.json'), originalConfig);
      const backup = join(directory, '.opencode', 'flowguard.json.pre-rollback-backup');
      writeFileSync(backup, originalConfig);
      writeFileSync(
        `${backup}.sha256`,
        `${sha256(originalConfig)}  .opencode/flowguard.json.pre-rollback-backup\n`,
      );
      // Corrupt the backup after its manifest was recorded.
      writeFileSync(backup, 'corrupted backup bytes');
      writeFileSync(
        join(directory, 'checksums-current.sha256'),
        manifestLine(directory, CURRENT_TARBALL),
      );
      const run = spawnSync('bash', ['-c', restoreBash.body], {
        cwd: directory,
        encoding: 'utf-8',
        env: {
          ...envWithStubPath(join(directory, 'stub-bin')),
          STUB_NPX_MARKER: join(directory, 'npx-called'),
        },
      });
      expect(run.status).not.toBe(0);
      expect(readFileSync(join(directory, '.opencode', 'flowguard.json'), 'utf-8')).toBe(
        originalConfig,
      );
      expect(existsSync(join(directory, 'npx-called'))).toBe(false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('runs the documented PowerShell rollback chain only after preflight succeeds', () => {
    if (!rollbackPowershell) return;
    if (!pwshAvailable()) return;
    const expectedHash = 'a'.repeat(64);
    const setup = (directory: string) => {
      writeFileSync(
        join(directory, 'checksums-current.sha256'),
        `${expectedHash}  ${CURRENT_TARBALL}\n`,
      );
      writeFileSync(
        join(directory, 'checksums-target.sha256'),
        `${expectedHash}  ${OLD_TARBALL}\n`,
      );
    };
    const positive = runPowershellBlock(rollbackPowershell, {
      manifestFor: () => `${expectedHash}  ${CURRENT_TARBALL}\n${expectedHash}  ${OLD_TARBALL}\n`,
      fileHashFor: () => expectedHash,
      beforeRun: setup,
    });
    expect(positive.status).toBe(0);
    expect(positive.marker).toContain('inspect --rollback-preflight');
    expect(positive.marker).toContain('flowguard install');
    expect(positive.marker).toContain('--install-scope repo');
    expect(positive.marker).toContain('--policy-mode regulated');
    expect(positive.marker).toContain('--no-restart-host');

    const preflightFails = runPowershellBlock(rollbackPowershell, {
      manifestFor: () => `${expectedHash}  ${CURRENT_TARBALL}\n${expectedHash}  ${OLD_TARBALL}\n`,
      fileHashFor: () => expectedHash,
      beforeRun: setup,
      failPreflight: true,
    });
    expect(preflightFails.status).not.toBe(0);
    expect(preflightFails.marker).toContain('inspect --rollback-preflight');
    expect(preflightFails.marker).not.toContain('flowguard install');
  });

  it('supports implicit-default rollback when policy exists but defaultMode is absent (PowerShell)', () => {
    if (!rollbackPowershell || !verifyPowershell) return;
    if (!pwshAvailable()) return;
    const expectedHash = 'a'.repeat(64);
    const beforeLines = [
      'policy.current — requested=team effective=regulated source=central gate=human_gated resolutionReason=default_weaker_than_central centralMinimum=regulated',
      'policy.target — requested=team effective=regulated source=central gate=human_gated resolutionReason=default_weaker_than_central centralMinimum=regulated',
      'policyComparison: equal',
      '',
    ].join('\n');
    const beforeEnv = {
      STUB_CURRENT_POLICY_LINE:
        'policy.current — requested=team effective=regulated source=central gate=human_gated resolutionReason=default_weaker_than_central centralMinimum=regulated',
      STUB_TARGET_POLICY_LINE:
        'policy.target — requested=team effective=regulated source=central gate=human_gated resolutionReason=default_weaker_than_central centralMinimum=regulated',
    };
    const afterEnv = {
      STUB_CURRENT_POLICY_LINE:
        'policy.current — requested=regulated effective=regulated source=repo gate=human_gated centralMinimum=regulated',
      STUB_TARGET_POLICY_LINE:
        'policy.target — requested=regulated effective=regulated source=repo gate=human_gated centralMinimum=regulated',
    };
    const implicitConfig = `${JSON.stringify({ schemaVersion: 'v1', policy: {} }, null, 2)}\n`;
    const materializedConfig = `${JSON.stringify(
      { schemaVersion: 'v1', policy: { defaultMode: 'regulated' } },
      null,
      2,
    )}\n`;
    const rollback = runPowershellBlock(rollbackPowershell, {
      fileHashFor: () => expectedHash,
      env: beforeEnv,
      beforeRun: (directory) => {
        writeFileSync(join(directory, '.opencode', 'flowguard.json'), implicitConfig);
        writeFileSync(
          join(directory, 'checksums-current.sha256'),
          `${expectedHash}  ${CURRENT_TARBALL}\n`,
        );
        writeFileSync(
          join(directory, 'checksums-target.sha256'),
          `${expectedHash}  ${OLD_TARBALL}\n`,
        );
      },
    });
    expect(rollback.status, rollback.output).toBe(0);
    expect(rollback.marker).toContain('--policy-mode regulated');

    const verifySetup = (directory: string) => {
      const backup = join(directory, '.opencode', 'flowguard.json.pre-rollback-backup');
      writeFileSync(backup, implicitConfig);
      writeFileSync(join(directory, '.opencode', 'flowguard.json'), materializedConfig);
      writeFileSync(`${backup}.sha256`, `${expectedHash}\n`);
      writeFileSync(join(directory, 'rollback-preflight-before.txt'), beforeLines);
      writeFileSync(
        join(directory, 'checksums-current.sha256'),
        `${expectedHash}  ${CURRENT_TARBALL}\n`,
      );
      writeFileSync(
        join(directory, 'checksums-target.sha256'),
        `${expectedHash}  ${OLD_TARBALL}\n`,
      );
    };
    const verified = runPowershellBlock(verifyPowershell, {
      fileHashFor: () => expectedHash,
      env: afterEnv,
      beforeRun: verifySetup,
    });
    expect(verified.status, verified.output).toBe(0);
    expect(verified.marker).toContain('flowguard doctor');

    const wrongMode = runPowershellBlock(verifyPowershell, {
      fileHashFor: () => expectedHash,
      env: afterEnv,
      beforeRun: (directory) => {
        verifySetup(directory);
        writeFileSync(
          join(directory, '.opencode', 'flowguard.json'),
          JSON.stringify({ schemaVersion: 'v1', policy: { defaultMode: 'team' } }),
        );
      },
    });
    expect(wrongMode.status, wrongMode.output).not.toBe(0);
  });

  it('rejects rollback when the entire policy section is absent before mutation in PowerShell', () => {
    if (!rollbackPowershell || !verifyPowershell) return;
    if (!pwshAvailable()) return;
    const expectedHash = 'a'.repeat(64);
    const missingPolicyConfig = `${JSON.stringify({ schemaVersion: 'v1' }, null, 2)}\n`;
    const materializedConfig = `${JSON.stringify(
      { schemaVersion: 'v1', policy: { defaultMode: 'regulated' } },
      null,
      2,
    )}\n`;
    const rollback = runPowershellBlock(rollbackPowershell, {
      fileHashFor: () => expectedHash,
      beforeRun: (directory) => {
        const backup = join(directory, '.opencode', 'flowguard.json.pre-rollback-backup');
        rmSync(backup, { force: true });
        rmSync(`${backup}.sha256`, { force: true });
        writeFileSync(join(directory, '.opencode', 'flowguard.json'), missingPolicyConfig);
        writeFileSync(
          join(directory, 'checksums-current.sha256'),
          `${expectedHash}  ${CURRENT_TARBALL}\n`,
        );
        writeFileSync(
          join(directory, 'checksums-target.sha256'),
          `${expectedHash}  ${OLD_TARBALL}\n`,
        );
      },
      afterRun: (directory) => {
        expect(existsSync(join(directory, '.opencode', 'flowguard.json.pre-rollback-backup'))).toBe(
          false,
        );
        expect(existsSync(join(directory, 'rollback-preflight-before.txt'))).toBe(false);
      },
    });
    expect(rollback.status, rollback.output).not.toBe(0);
    expect(rollback.output).toContain('Rollback requires an explicit policy section');
    expect(rollback.marker).toBe('');

    const verifySetup = (directory: string) => {
      const backup = join(directory, '.opencode', 'flowguard.json.pre-rollback-backup');
      writeFileSync(backup, missingPolicyConfig);
      writeFileSync(join(directory, '.opencode', 'flowguard.json'), materializedConfig);
      writeFileSync(`${backup}.sha256`, `${expectedHash}\n`);
      writeFileSync(
        join(directory, 'checksums-current.sha256'),
        `${expectedHash}  ${CURRENT_TARBALL}\n`,
      );
      writeFileSync(
        join(directory, 'checksums-target.sha256'),
        `${expectedHash}  ${OLD_TARBALL}\n`,
      );
    };
    const verified = runPowershellBlock(verifyPowershell, {
      fileHashFor: () => expectedHash,
      beforeRun: verifySetup,
    });
    expect(verified.status, verified.output).not.toBe(0);
    expect(verified.output).toContain('Rollback requires an explicit policy section');
  });

  it('captures the central policy digest before rollback and detects changes during verification (Bash)', () => {
    expect(rollbackBash).toBeDefined();
    expect(verifyBash).toBeDefined();
    if (!rollbackBash || !verifyBash) return;
    const directory = mkdtempSync(join(tmpdir(), 'flowguard-central-policy-bash-'));
    const marker = join(directory, 'npx-called');
    try {
      writeFixture(directory, marker);
      const centralPolicyPath = join(directory, 'central-policy.json');
      const originalCentralPolicy = `${JSON.stringify(
        { schemaVersion: 'v1', minimumMode: 'regulated' },
        null,
        2,
      )}\n`;
      writeFileSync(centralPolicyPath, originalCentralPolicy);
      writeFileSync(
        join(directory, 'checksums-current.sha256'),
        manifestLine(directory, CURRENT_TARBALL),
      );
      writeFileSync(
        join(directory, 'checksums-target.sha256'),
        manifestLine(directory, OLD_TARBALL),
      );
      const env = {
        ...envWithStubPath(join(directory, 'stub-bin')),
        STUB_NPX_MARKER: marker,
        STUB_MUTATE_CENTRAL_POLICY: '1',
        FLOWGUARD_POLICY_PATH: 'central-policy.json',
      };
      const rollback = spawnSync('bash', ['-c', rollbackBash.body], {
        cwd: directory,
        encoding: 'utf-8',
        env,
      });
      expect(rollback.status, `${rollback.stdout}\n${rollback.stderr}`).toBe(0);
      const recorded = readFileSync(join(directory, 'rollback-central-policy.sha256'), 'utf-8');
      const recordedHash = recorded.trim().split(/\s+/)[0]?.replace(/^\\/, '') ?? '';
      expect(recordedHash).toBe(sha256(originalCentralPolicy));
      expect(sha256(readFileSync(centralPolicyPath, 'utf-8'))).not.toBe(
        sha256(originalCentralPolicy),
      );

      writeFileSync(marker, '');
      const changed = spawnSync('bash', ['-c', verifyBash.body], {
        cwd: directory,
        encoding: 'utf-8',
        env,
      });
      expect(changed.status).not.toBe(0);
      expect(readFileSync(marker, 'utf-8')).not.toContain('flowguard doctor');

      writeFileSync(centralPolicyPath, originalCentralPolicy);
      writeFileSync(marker, '');
      const restored = spawnSync('bash', ['-c', verifyBash.body], {
        cwd: directory,
        encoding: 'utf-8',
        env,
      });
      expect(restored.status, `${restored.stdout}\n${restored.stderr}`).toBe(0);
      expect(readFileSync(marker, 'utf-8')).toContain('flowguard doctor');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('blocks on a changed central policy during rollback verification in PowerShell', () => {
    if (!verifyPowershell) return;
    if (!pwshAvailable()) return;
    const expectedHash = 'c'.repeat(64);
    const result = runPowershellBlock(verifyPowershell, {
      fileHashFor: () => expectedHash,
      env: { FLOWGUARD_POLICY_PATH: 'central-policy.json' },
      beforeRun: (directory) => {
        writeFileSync(
          join(directory, '.opencode', 'flowguard.json.pre-rollback-backup.sha256'),
          `${expectedHash}\n`,
        );
        writeFileSync(join(directory, 'central-policy.json'), 'changed central policy\n');
        writeFileSync(join(directory, 'rollback-central-policy.sha256'), `${'d'.repeat(64)}\n`);
      },
    });
    expect(result.status).not.toBe(0);
    expect(result.marker).toBe('');
  });

  it('blocks on post-rollback policy verification failure in PowerShell', () => {
    if (!verifyPowershell) return;
    if (!pwshAvailable()) return;
    const expectedHash = 'b'.repeat(64);
    const setup = (directory: string) => {
      writeFileSync(
        join(directory, 'checksums-current.sha256'),
        `${expectedHash}  ${CURRENT_TARBALL}\n`,
      );
      // The Get-FileHash stub returns the fixed STUB_FILE_HASH, so the recorded
      // backup digest must match it for the chain to reach preflight.
      const backup = join(directory, '.opencode', 'flowguard.json.pre-rollback-backup');
      writeFileSync(`${backup}.sha256`, `${expectedHash}\n`);
      writeFileSync(
        join(directory, 'rollback-preflight-before.txt'),
        [
          'policy.current — requested=regulated effective=regulated source=repo gate=human_gated',
          'policy.target — requested=regulated effective=regulated source=repo gate=human_gated',
          'policyComparison: equal',
          '',
        ].join('\n'),
      );
    };
    const result = runPowershellBlock(verifyPowershell, {
      fileHashFor: () => expectedHash,
      beforeRun: setup,
      failPreflight: true,
    });
    expect(result.status).not.toBe(0);
    expect(result.marker).toContain('inspect --rollback-preflight');
    expect(result.marker).not.toContain('flowguard doctor');
  });

  it('does not overwrite the active config with a corrupted backup in PowerShell', () => {
    if (!restorePowershell) return;
    if (!pwshAvailable()) return;
    const originalConfig = `${JSON.stringify(
      { schemaVersion: 'v1', policy: { defaultMode: 'regulated' } },
      null,
      2,
    )}\n`;
    const result = runPowershellBlock(restorePowershell, {
      fileHashFor: () => '0'.repeat(64),
      beforeRun: (directory) => {
        writeFileSync(
          join(directory, 'checksums-current.sha256'),
          manifestLine(directory, CURRENT_TARBALL),
        );
        writeFileSync(join(directory, '.opencode', 'flowguard.json'), originalConfig);
        const backup = join(directory, '.opencode', 'flowguard.json.pre-rollback-backup');
        writeFileSync(backup, originalConfig);
        writeFileSync(`${backup}.sha256`, sha256(originalConfig));
        writeFileSync(backup, 'corrupted backup bytes');
      },
    });
    expect(result.status).not.toBe(0);
    expect(result.marker).toBe('');
  });

  it('validates manifest and hash cases in the README PowerShell block', () => {
    if (!readmePowershell) return;
    if (!pwshAvailable()) return;
    const tarball = README_TARBALL;
    const manifestCases: Array<{
      name: string;
      manifest: (directory: string) => string;
      fileHash: (directory: string) => string;
      valid: boolean;
    }> = [
      {
        name: 'valid',
        valid: true,
        manifest: (directory) => manifestLine(directory, tarball),
        fileHash: (directory) => sha256(readFileSync(join(directory, tarball))),
      },
      {
        name: 'other-file-only',
        valid: false,
        manifest: () => `${sha256('other')}  another-file.tgz\n`,
        fileHash: (directory) => sha256(readFileSync(join(directory, tarball))),
      },
      {
        name: 'malformed-line',
        valid: false,
        manifest: (directory) => `bad-line\n${manifestLine(directory, tarball)}`,
        fileHash: (directory) => sha256(readFileSync(join(directory, tarball))),
      },
      {
        name: 'duplicate-entry',
        valid: false,
        manifest: (directory) => {
          const line = manifestLine(directory, tarball);
          return `${line}${line}`;
        },
        fileHash: (directory) => sha256(readFileSync(join(directory, tarball))),
      },
      {
        name: 'hash-mismatch',
        valid: false,
        manifest: (directory) => manifestLine(directory, tarball),
        fileHash: () => '0'.repeat(64),
      },
    ];
    for (const testCase of manifestCases) {
      const result = runPowershellBlock(readmePowershell, {
        manifestFor: testCase.manifest,
        fileHashFor: testCase.fileHash,
      });
      if (testCase.valid) {
        expect(result.status, testCase.name).toBe(0);
        expect(result.marker, testCase.name).toContain('flowguard install');
      } else {
        expect(result.status, testCase.name).not.toBe(0);
        expect(result.marker, testCase.name).toBe('');
      }
    }
  });
});
