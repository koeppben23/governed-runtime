/**
 * @module scripts/__tests__/codex-cloud-setup
 * @description Executable contracts for scripts/codex-cloud-setup.sh:
 * strict Node support, mandatory artifact integrity, and the complete local
 * setup flow using the unchanged versioned tarball and checksum manifest.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'codex-cloud-setup.sh');
const VERSION = '2.0.0-tp.2';
const TARBALL_NAME = `flowguard-core-${VERSION}.tgz`;
const BIN_NAMES = [
  'flowguard',
  'flowguard-mcp',
  'flowguard-hook-pre',
  'flowguard-hook-post',
  'flowguard-hook-session',
  'flowguard-hook-stop',
  'flowguard-hook-server',
];

const temporaryDirectories: string[] = [];

function makeTempDir(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  temporaryDirectories.push(directory);
  return directory;
}

function sha256(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex');
}

function createFixtureTarball(
  directory: string,
  options: { version?: string; fileName?: string } = {},
): string {
  const packageVersion = options.version ?? VERSION;
  const packageDirectory = join(directory, `fixture-package-${packageVersion}`);
  mkdirSync(packageDirectory, { recursive: true });
  writeFileSync(
    join(packageDirectory, 'package.json'),
    JSON.stringify({
      name: '@flowguard/core',
      version: packageVersion,
      bin: Object.fromEntries(BIN_NAMES.map((name) => [name, './flowguard.cjs'])),
    }),
  );
  writeFileSync(
    join(packageDirectory, 'flowguard.cjs'),
    `#!/usr/bin/env node
const fs = require('node:fs');
const args = process.argv.slice(2);
const log = process.env.FLOWGUARD_TEST_LOG;
if (log) fs.appendFileSync(log, JSON.stringify({ bin: require('node:path').basename(process.argv[1]), args }) + '\\n');
process.exit(0);
`,
  );
  chmodSync(join(packageDirectory, 'flowguard.cjs'), 0o755);
  const packed = spawnSync('npm', ['pack', '--silent', '--pack-destination', directory], {
    cwd: packageDirectory,
    encoding: 'utf8',
  });
  expect(packed.status, packed.stderr).toBe(0);
  const packedTarball = join(directory, `flowguard-core-${packageVersion}.tgz`);
  expect(existsSync(packedTarball), `npm pack output: ${packed.stdout}`).toBe(true);
  if (
    options.fileName !== undefined &&
    options.fileName !== `flowguard-core-${packageVersion}.tgz`
  ) {
    const target = join(directory, options.fileName);
    copyFileSync(packedTarball, target);
    return target;
  }
  return packedTarball;
}

function writeManifest(
  directory: string,
  tarball: string,
  content?: string,
  fileName = TARBALL_NAME,
): string {
  const manifest = join(directory, 'checksums.sha256');
  writeFileSync(manifest, content ?? `${sha256(readFileSync(tarball))}  ${fileName}\n`);
  return manifest;
}

function writeTrackingNpm(directory: string): { binDir: string; marker: string } {
  const binDir = join(directory, 'tracking-bin');
  mkdirSync(binDir, { recursive: true });
  const marker = join(directory, 'npm-invoked');
  const npm = join(binDir, 'npm');
  writeFileSync(npm, `#!/bin/sh\necho "$@" >> "${marker}"\nexit 99\n`);
  chmodSync(npm, 0o755);
  return { binDir, marker };
}

function runSetup(env: Record<string, string>, pathPrefix?: string) {
  const path = pathPrefix ? `${pathPrefix}:${process.env.PATH ?? ''}` : process.env.PATH;
  return spawnSync('bash', [SCRIPT], {
    encoding: 'utf8',
    env: { ...process.env, ...env, ...(path ? { PATH: path } : {}) },
  });
}

function writeNodeVersionWrapper(directory: string, version: string): string {
  const wrapper = join(directory, 'node');
  writeFileSync(
    wrapper,
    `#!/bin/sh
if [ "$1" = "--version" ]; then echo "v${version}"; exit 0; fi
exec "${process.execPath}" "$@"
`,
  );
  chmodSync(wrapper, 0o755);
  return wrapper;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe.skipIf(process.platform === 'win32')('codex-cloud-setup.sh', () => {
  it('runs the complete setup flow and passes the exact verified tarball to flowguard install', () => {
    const directory = makeTempDir('fg-codex-full-');
    const tarball = createFixtureTarball(directory);
    const manifest = writeManifest(directory, tarball);
    const log = join(directory, 'flowguard.log');
    const result = runSetup({
      FLOWGUARD_TARBALL: tarball,
      FLOWGUARD_CHECKSUMS: manifest,
      FLOWGUARD_DIR: join(directory, 'lib'),
      FLOWGUARD_BIN: join(directory, 'bin'),
      FLOWGUARD_TEST_LOG: log,
    });

    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    const calls = readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { bin: string; args: string[] });
    const installCall = calls.find((call) => call.bin === 'flowguard');
    expect(installCall?.args).toEqual([
      'install',
      '--host',
      'codex',
      '--install-scope',
      'global',
      '--core-tarball',
      tarball,
      '--checksums-file',
      manifest,
      '--force',
    ]);
    expect(existsSync(tarball)).toBe(true);
  });

  it.each([
    ['22.19.0', true],
    ['22.99.1', true],
    ['24.0.0', true],
    ['24.99.0', true],
    ['20.19.0', false],
    ['22.18.9', false],
    ['22.19.0-rc.1', false],
    ['24.0.0-rc.1', false],
    ['24.0.0+build.1', false],
    ['23.0.0', false],
    ['25.0.0', false],
    ['26.0.0', false],
  ])('enforces the Node runtime contract for %s', (version, accepted) => {
    const directory = makeTempDir('fg-codex-node-');
    writeNodeVersionWrapper(directory, version);
    const result = runSetup(
      { FLOWGUARD_TARBALL: join(directory, 'does-not-exist.tgz') },
      directory,
    );
    expect(result.status).not.toBe(0);
    if (accepted) {
      expect(result.stderr).toMatch(/FLOWGUARD_TARBALL=.*does not exist/);
      expect(result.stderr).not.toMatch(/Node\.js \^22\.19\.0 or \^24\.0\.0 required/);
    } else {
      expect(result.stderr).toMatch(/Node\.js \^22\.19\.0 or \^24\.0\.0 required/);
    }
  });

  it.each([
    [
      'missing manifest',
      (directory: string, tarball: string) => {
        return {
          tarball,
          manifest: join(directory, 'absent.sha256'),
          setup: { FLOWGUARD_CHECKSUMS: join(directory, 'absent.sha256') },
        };
      },
    ],
    [
      'missing target entry',
      (directory: string, tarball: string) => ({
        tarball,
        manifest: writeManifest(directory, tarball, `${'0'.repeat(64)}  other.tgz\n`),
      }),
    ],
    [
      'wrong checksum',
      (directory: string, tarball: string) => ({
        tarball,
        manifest: writeManifest(directory, tarball, `${'0'.repeat(64)}  ${TARBALL_NAME}\n`),
      }),
    ],
    [
      'duplicate entry',
      (directory: string, tarball: string) => {
        const hash = sha256(readFileSync(tarball));
        return {
          tarball,
          manifest: writeManifest(
            directory,
            tarball,
            `${hash}  ${TARBALL_NAME}\n${hash}  ${TARBALL_NAME}\n`,
          ),
        };
      },
    ],
    [
      'malformed manifest line',
      (directory: string, tarball: string) => {
        const hash = sha256(readFileSync(tarball));
        return {
          tarball,
          manifest: writeManifest(
            directory,
            tarball,
            `not-a-valid-entry\n${hash}  ${TARBALL_NAME}\n`,
          ),
        };
      },
    ],
  ])('blocks %s before executing any package code', (_name, prepare) => {
    const directory = makeTempDir('fg-codex-invalid-');
    const tarball = createFixtureTarball(directory);
    const prepared = prepare(directory, tarball) as {
      tarball: string;
      manifest?: string;
      setup?: Record<string, string>;
    };
    const log = join(directory, 'flowguard.log');
    const result = runSetup({
      FLOWGUARD_TARBALL: prepared.tarball,
      FLOWGUARD_DIR: join(directory, 'lib'),
      FLOWGUARD_BIN: join(directory, 'bin'),
      FLOWGUARD_TEST_LOG: log,
      ...prepared.setup,
    });
    expect(result.status).not.toBe(0);
    expect(existsSync(log)).toBe(false);
    expect(result.stderr).toMatch(/integrity|checksum|Checksum|manifest|SHA-256/i);
  });

  it('rejects an invalid unversioned artifact name before invoking npm', () => {
    const directory = makeTempDir('fg-codex-invalid-name-');
    const tarball = createFixtureTarball(directory, { fileName: 'local.tgz' });
    const manifest = writeManifest(directory, tarball, undefined, 'local.tgz');
    const npm = writeTrackingNpm(directory);
    const result = runSetup(
      {
        FLOWGUARD_TARBALL: tarball,
        FLOWGUARD_CHECKSUMS: manifest,
        FLOWGUARD_DIR: join(directory, 'lib'),
        FLOWGUARD_BIN: join(directory, 'bin'),
      },
      npm.binDir,
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/Invalid FlowGuard artifact filename "local\.tgz"/);
    expect(existsSync(npm.marker)).toBe(false);
  });

  it('rejects a filename/FLOWGUARD_VERSION mismatch before invoking npm', () => {
    const directory = makeTempDir('fg-codex-version-mismatch-');
    const tarball = createFixtureTarball(directory);
    const manifest = writeManifest(directory, tarball);
    const npm = writeTrackingNpm(directory);
    const result = runSetup(
      {
        FLOWGUARD_TARBALL: tarball,
        FLOWGUARD_CHECKSUMS: manifest,
        FLOWGUARD_VERSION: '9.9.9',
        FLOWGUARD_DIR: join(directory, 'lib'),
        FLOWGUARD_BIN: join(directory, 'bin'),
      },
      npm.binDir,
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(
      /FLOWGUARD_VERSION "9\.9\.9" does not match artifact filename version/,
    );
    expect(existsSync(npm.marker)).toBe(false);
  });

  it('rejects an embedded package version mismatch before invoking npm', () => {
    const directory = makeTempDir('fg-codex-package-mismatch-');
    const packed = createFixtureTarball(directory, { version: '9.9.9' });
    const tarball = join(directory, TARBALL_NAME);
    copyFileSync(packed, tarball);
    const manifest = writeManifest(directory, tarball);
    const npm = writeTrackingNpm(directory);
    const result = runSetup(
      {
        FLOWGUARD_TARBALL: tarball,
        FLOWGUARD_CHECKSUMS: manifest,
        FLOWGUARD_DIR: join(directory, 'lib'),
        FLOWGUARD_BIN: join(directory, 'bin'),
      },
      npm.binDir,
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(
      /Artifact package version "9\.9\.9" does not match filename version/,
    );
    expect(existsSync(npm.marker)).toBe(false);
  });

  it('rejects insecure HTTP remote sources before downloading or invoking npm', () => {
    const directory = makeTempDir('fg-codex-http-');
    const npm = writeTrackingNpm(directory);
    const result = runSetup(
      {
        FLOWGUARD_TARBALL: `http://example.invalid/${TARBALL_NAME}`,
        FLOWGUARD_DIR: join(directory, 'lib'),
        FLOWGUARD_BIN: join(directory, 'bin'),
      },
      npm.binDir,
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/must use HTTPS; insecure HTTP URLs are rejected/);
    expect(existsSync(npm.marker)).toBe(false);
  });

  it('rejects an insecure HTTP checksum source before invoking npm', () => {
    const directory = makeTempDir('fg-codex-http-checksums-');
    const tarball = createFixtureTarball(directory);
    const npm = writeTrackingNpm(directory);
    const result = runSetup(
      {
        FLOWGUARD_TARBALL: tarball,
        FLOWGUARD_CHECKSUMS: 'http://example.invalid/checksums.sha256',
        FLOWGUARD_DIR: join(directory, 'lib'),
        FLOWGUARD_BIN: join(directory, 'bin'),
      },
      npm.binDir,
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/FLOWGUARD_CHECKSUMS must use HTTPS/);
    expect(existsSync(npm.marker)).toBe(false);
  });

  it('defaults a local tarball to the sibling checksums.sha256 manifest', () => {
    const directory = makeTempDir('fg-codex-sibling-');
    const tarball = createFixtureTarball(directory);
    writeManifest(directory, tarball);
    const sameDirectory = makeTempDir('fg-codex-sibling-no-manifest-');
    const otherTarball = createFixtureTarball(sameDirectory);
    const blocked = runSetup({
      FLOWGUARD_TARBALL: otherTarball,
      FLOWGUARD_DIR: join(sameDirectory, 'lib'),
      FLOWGUARD_BIN: join(sameDirectory, 'bin'),
    });
    expect(blocked.status).not.toBe(0);
    expect(blocked.stderr).toMatch(/Missing checksum manifest/);
  });

  it('fails closed when release checksums cannot be downloaded', () => {
    const directory = makeTempDir('fg-codex-release-');
    const tarball = createFixtureTarball(directory);
    const curl = join(directory, 'curl');
    writeFileSync(
      curl,
      `#!/bin/sh
out=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "-o" ]; then shift; out="$1"; fi
  url="$1"
  shift
done
case "$url" in
  *checksums.sha256) exit 22 ;;
  *) cp "${tarball}" "$out" ;;
esac
`,
    );
    chmodSync(curl, 0o755);
    const log = join(directory, 'flowguard.log');
    const result = runSetup(
      {
        FLOWGUARD_VERSION: VERSION,
        FLOWGUARD_DIR: join(directory, 'lib'),
        FLOWGUARD_BIN: join(directory, 'bin'),
        FLOWGUARD_TEST_LOG: log,
      },
      directory,
    );
    expect(result.status).not.toBe(0);
    expect(existsSync(log)).toBe(false);
    expect(result.stderr).toMatch(/Failed to download checksums\.sha256/);
  });
});
