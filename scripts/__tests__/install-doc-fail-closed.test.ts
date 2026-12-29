/**
 * @module scripts/__tests__/install-doc-fail-closed
 * @description Executable negative tests for copyable installation docs:
 * a failed checksum verification must never reach package execution, under
 * Bash and PowerShell.
 */

import { spawnSync } from 'node:child_process';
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

function hasChecksumVerification(body: string): boolean {
  return /sha256sum\s+-c|shasum\s+-a\s+256\s+-c|Get-FileHash/i.test(body);
}

function hasPackageExecution(body: string): boolean {
  return /npx\s+--package|npm\s+install/i.test(body);
}

const markdownFiles = [join(ROOT, 'README.md'), ...collectMarkdownFiles(join(ROOT, 'docs'))];
const executableBlocks = markdownFiles
  .flatMap(extractBlocks)
  .filter((block) => hasChecksumVerification(block.body) && hasPackageExecution(block.body));
const bashBlocks = executableBlocks.filter((block) => ['bash', 'sh'].includes(block.language));
const powershellBlocks = executableBlocks.filter((block) =>
  ['powershell', 'pwsh', 'ps1'].includes(block.language),
);

function writeFixture(directory: string, marker: string): void {
  writeFileSync(
    join(directory, 'checksums.sha256'),
    [
      `${'b'.repeat(64)}  flowguard-core-2.0.0-tp.3.tgz`,
      `${'b'.repeat(64)}  flowguard-core-{new}.tgz`,
      `${'b'.repeat(64)}  flowguard-core-{old}.tgz`,
      '',
    ].join('\n'),
    'utf-8',
  );
  writeFileSync(join(directory, 'config.json'), '{"policy":{"defaultMode":"regulated"}}\n');
  writeFileSync(join(directory, 'backup-config.json'), '{"policy":{"defaultMode":"regulated"}}\n');
  writeFileSync(
    join(directory, 'backup-config.json.sha256'),
    `${'c'.repeat(64)}  backup-config.json\n`,
  );
  const stubDir = join(directory, 'stub-bin');
  mkdirSync(stubDir, { recursive: true });
  for (const name of ['sha256sum', 'shasum']) {
    const stub = join(stubDir, name);
    writeFileSync(stub, '#!/bin/sh\nexit 1\n');
    chmodSync(stub, 0o755);
  }
  const npxStub = join(stubDir, 'npx');
  writeFileSync(npxStub, `#!/bin/sh\nprintf 'called\\n' >> "${marker}"\nexit 0\n`);
  chmodSync(npxStub, 0o755);
  writeFileSync(
    join(stubDir, 'npx.cmd'),
    `@echo off\r\necho called>>"%STUB_NPX_MARKER%"\r\nexit /b 0\r\n`,
    'utf-8',
  );
}

function runBashBlock(block: DocBlock): { markerExists: boolean; status: number | null } {
  const directory = mkdtempSync(join(tmpdir(), 'flowguard-doc-bash-'));
  const marker = join(directory, 'npx-called');
  try {
    writeFixture(directory, marker);
    const result = spawnSync('bash', ['-c', block.body], {
      cwd: directory,
      encoding: 'utf-8',
      env: {
        ...process.env,
        PATH: `${join(directory, 'stub-bin')}:${process.env.PATH ?? ''}`,
        BACKUP: join(directory, 'backup-config.json'),
        CONFIG: join(directory, 'config.json'),
        ROLLBACK_POLICY_MODE: 'regulated',
        STUB_NPX_MARKER: marker,
      },
    });
    return { markerExists: existsSync(marker), status: result.status };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function runPowershellBlock(block: DocBlock): {
  markerExists: boolean;
  status: number | null;
} {
  const directory = mkdtempSync(join(tmpdir(), 'flowguard-doc-pwsh-'));
  const marker = join(directory, 'npx-called');
  try {
    writeFixture(directory, marker);
    const script = [
      'function Get-FileHash {',
      '  param([Parameter(Mandatory=$true)][string]$Path, [string]$Algorithm)',
      "  [pscustomobject]@{ Algorithm = $Algorithm; Hash = ('0' * 64); Path = $Path }",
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
        ...process.env,
        PATH: `${join(directory, 'stub-bin')}:${process.env.PATH ?? ''}`,
        Path: `${join(directory, 'stub-bin')};${process.env.Path ?? process.env.PATH ?? ''}`,
        BACKUP: join(directory, 'backup-config.json'),
        CONFIG: join(directory, 'config.json'),
        STUB_NPX_MARKER: marker,
      },
    });
    return { markerExists: existsSync(marker), status: result.status };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('install documentation checksum gates', () => {
  it('finds copyable checksum+execution blocks in Bash and PowerShell', () => {
    expect(bashBlocks.length).toBeGreaterThan(0);
    expect(powershellBlocks.length).toBeGreaterThan(0);
  });

  it.each(bashBlocks.map((block) => [`${block.file}:${block.body.slice(0, 80)}`, block] as const))(
    'never executes package code after checksum failure in Bash: %s',
    (_label, block) => {
      const result = runBashBlock(block);
      expect(result.status).not.toBe(0);
      expect(result.markerExists).toBe(false);
    },
  );

  it.each(
    powershellBlocks.map((block) => [`${block.file}:${block.body.slice(0, 80)}`, block] as const),
  )('never executes package code after checksum failure in PowerShell: %s', (_label, block) => {
    const probe = spawnSync('pwsh', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.Major']);
    if (process.platform !== 'win32' && probe.status !== 0) return;
    expect(probe.status, 'pwsh must be available on Windows CI').toBe(0);
    const result = runPowershellBlock(block);
    expect(result.status).not.toBe(0);
    expect(result.markerExists).toBe(false);
  });
});
