/**
 * @module documentation/__tests__/cli-examples
 * @description Automated validation of documented FlowGuard CLI examples.
 *
 * Extracts command examples from fenced shell blocks and inline code spans in
 * public documentation and validates verbs/options against the CLI contract.
 *
 * @test-policy HAPPY, BAD, CORNER
 */

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseArgs } from '../../cli/install-args.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', 'docs/host-probes']);
const COMMANDS = new Set([
  'install',
  'uninstall',
  'doctor',
  'inspect',
  'debug-export',
  'run',
  'serve',
] as const);

const INSTALL_ONLY_OPTIONS = new Set([
  '--install-scope',
  '--platform',
  '--host',
  '--policy-mode',
  '--allow-policy-downgrade',
  '--dry-run',
  '--force',
  '--core-tarball',
  '--checksums-file',
  '--allow-unverified-tarball',
  '--restart-host',
  '--no-restart-host',
  '--log-mode',
]);
const DOCTOR_OPTIONS = new Set([
  '--install-scope',
  '--platform',
  '--host',
  '--log-mode',
  '--strict',
]);
const INSPECT_OPTIONS = new Set([
  '--session',
  '--json',
  '--upgrade-check',
  '--iso27001-mapping',
  '--output',
]);
const DEBUG_EXPORT_OPTIONS = new Set([
  '--session',
  '--no-host',
  '--out',
  '--raw',
  '--max-file-bytes',
  '--max-total-bytes',
  '--max-discovery-nodes',
  '--max-duration-ms',
]);
const RUN_OPTIONS = new Set(['--host']);
const SERVE_OPTIONS = new Set(['--host', '--port']);
const VALUE_OPTIONS = new Set([
  '--install-scope',
  '--platform',
  '--host',
  '--policy-mode',
  '--core-tarball',
  '--checksums-file',
  '--log-mode',
  '--session',
  '--iso27001-mapping',
  '--output',
  '--out',
  '--max-file-bytes',
  '--max-total-bytes',
  '--max-discovery-nodes',
  '--max-duration-ms',
  '--port',
]);
const BOOLEAN_OPTIONS = new Set([
  '--allow-policy-downgrade',
  '--dry-run',
  '--force',
  '--allow-unverified-tarball',
  '--restart-host',
  '--no-restart-host',
  '--strict',
  '--json',
  '--upgrade-check',
  '--no-host',
  '--raw',
  '--help',
  '-h',
]);

interface CommandExample {
  readonly file: string;
  readonly line: number;
  readonly command: string;
}

function collectMarkdown(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const rel = relative(ROOT, full).split('\\').join('/');
      if (!IGNORED_DIRS.has(entry.name) && !IGNORED_DIRS.has(rel))
        files.push(...collectMarkdown(full));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      files.push(full);
    }
  }
  return files;
}

function extractExamples(): CommandExample[] {
  const examples: CommandExample[] = [];
  const files = [
    'README.md',
    ...collectMarkdown(join(ROOT, 'docs')).map((f) => relative(ROOT, f)),
  ].sort();
  for (const relativePath of files) {
    const lines = readFileSync(join(ROOT, relativePath), 'utf8').replace(/\r\n/g, '\n').split('\n');
    let fence: string | undefined;
    let inBlock = false;
    let current = '';
    let currentLine = 0;
    const record = (line: number, command: string) => {
      const trimmed = command
        .replace(/^[$]\s*/, '')
        .replace(/\s+#.*$/, '')
        .trim();
      if (
        !trimmed.startsWith('#') &&
        /^(?:flowguard|npx)\s+/.test(trimmed) &&
        /\bflowguard\s+(?:install|uninstall|doctor|inspect|debug-export|run|serve)\b/.test(trimmed)
      ) {
        examples.push({ file: relativePath, line, command: trimmed });
      }
    };
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index] ?? '';
      const fenceMatch = /^\s*```\s*([a-zA-Z0-9-]*)\s*$/.exec(line);
      if (fenceMatch) {
        if (!inBlock) {
          inBlock = true;
          fence = fenceMatch[1]?.toLowerCase() ?? '';
        } else {
          inBlock = false;
          fence = undefined;
          if (current) {
            record(currentLine, current);
            current = '';
          }
        }
        continue;
      }
      if (inBlock) {
        if (
          fence === 'json' ||
          fence === 'jsonc' ||
          fence === 'mermaid' ||
          fence === 'yaml' ||
          fence === 'yml'
        ) {
          continue;
        }
        const trimmed = line.trimEnd();
        if (!current) {
          currentLine = index + 1;
          current = trimmed.trimStart();
        } else {
          current += ` ${trimmed.trimStart()}`;
        }
        if (current.endsWith('\\')) {
          current = current.slice(0, -1).trimEnd();
          continue;
        }
        record(currentLine, current);
        current = '';
      } else {
        for (const match of line.matchAll(/`([^`]*\bflowguard\s+[^`]*)`/g)) {
          const span = match[1] ?? '';
          if (!/\s--|\bnpx\b/.test(span)) continue;
          record(index + 1, span);
        }
      }
    }
    if (current) record(currentLine, current);
  }
  return examples;
}

function tokenize(command: string): string[] {
  const tokens: string[] = [];
  for (const match of command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) {
    tokens.push(match[1] ?? match[2] ?? match[3] ?? '');
  }
  return tokens;
}

function extractInvocation(command: string): { verb: string; args: string[] } | null {
  const tokens = tokenize(command);
  const index = tokens.findIndex((token) => token === 'flowguard');
  if (index < 0) return null;
  const verb = tokens[index + 1];
  if (!verb) return null;
  return { verb, args: tokens.slice(index + 2) };
}

function validateExample(example: CommandExample): string[] {
  const errors: string[] = [];
  const invocation = extractInvocation(example.command);
  if (!invocation) return [`${example.file}:${example.line}: missing flowguard invocation`];
  const { verb, args } = invocation;
  if (verb === '--help' || verb === '-h') return errors;
  if (!COMMANDS.has(verb as typeof COMMANDS extends Set<infer T> ? T : never)) {
    return [`${example.file}:${example.line}: unknown command '${verb}'`];
  }
  const optionSet =
    verb === 'install' || verb === 'uninstall'
      ? INSTALL_ONLY_OPTIONS
      : verb === 'doctor'
        ? DOCTOR_OPTIONS
        : verb === 'inspect'
          ? INSPECT_OPTIONS
          : verb === 'debug-export'
            ? DEBUG_EXPORT_OPTIONS
            : verb === 'run'
              ? RUN_OPTIONS
              : verb === 'serve'
                ? SERVE_OPTIONS
                : new Set<string>();
  const stopAt = args.includes('--') ? args.indexOf('--') : args.length;
  for (let index = 0; index < stopAt; index += 1) {
    const token = args[index] ?? '';
    if (!token.startsWith('-')) continue;
    if (!optionSet.has(token) && !(verb === 'doctor' && token === '--help')) {
      errors.push(`${example.file}:${example.line}: unsupported ${verb} option '${token}'`);
      continue;
    }
    if (VALUE_OPTIONS.has(token)) {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) {
        errors.push(`${example.file}:${example.line}: option '${token}' is missing a value`);
      } else {
        index += 1;
      }
    } else if (!BOOLEAN_OPTIONS.has(token)) {
      errors.push(`${example.file}:${example.line}: unknown option form '${token}'`);
    }
  }
  if (verb === 'install') {
    if (!args.includes('--install-scope')) {
      errors.push(`${example.file}:${example.line}: install example lacks --install-scope`);
    }
    if (!args.includes('--core-tarball')) {
      errors.push(`${example.file}:${example.line}: install example lacks --core-tarball`);
    }
  }
  if (verb === 'uninstall' && !args.includes('--install-scope')) {
    errors.push(`${example.file}:${example.line}: uninstall example lacks --install-scope`);
  }
  if (verb === 'install' || verb === 'uninstall' || verb === 'doctor') {
    if (!args.includes('--help') && !args.includes('-h')) {
      const normalized = [...args];
      for (let index = 0; index < normalized.length; index += 1) {
        const token = normalized[index];
        const value = normalized[index + 1];
        if (value === undefined) continue;
        if (
          token === '--install-scope' &&
          ['<repo|global>', 'repo|global', '<repo\\|global>'].includes(value)
        ) {
          normalized[index + 1] = 'repo';
        }
        if ((token === '--host' || token === '--platform') && value.startsWith('<')) {
          normalized[index + 1] = 'opencode';
        }
        if (token === '--policy-mode' && value.startsWith('<')) normalized[index + 1] = 'team';
        if (
          ['--core-tarball', '--checksums-file', '--log-mode'].includes(token ?? '') &&
          (value === '<path>' || value.startsWith('<'))
        ) {
          normalized[index + 1] = token === '--log-mode' ? 'console' : './fixture.tgz';
        }
      }
      const parsed = parseArgs([verb, ...normalized]);
      if (parsed.kind === 'error') {
        errors.push(
          `${example.file}:${example.line}: CLI parser rejected example: ${parsed.error}`,
        );
      } else if (parsed.kind === 'help') {
        errors.push(`${example.file}:${example.line}: unexpected help result`);
      }
    }
  }
  return errors;
}

describe('documented CLI examples', () => {
  const examples = extractExamples();

  it('finds public CLI examples', () => {
    expect(examples.length).toBeGreaterThan(20);
    expect(examples.some((example) => example.file === 'README.md')).toBe(true);
    expect(examples.some((example) => example.file === 'docs/quick-start.md')).toBe(true);
  });

  it('every documented CLI example uses a supported verb and option set', () => {
    expect(examples.flatMap(validateExample)).toEqual([]);
  });

  it('keeps the quickstart checksum-first, host-complete, and recovery-oriented', () => {
    const quickStart = readFileSync(join(ROOT, 'docs/quick-start.md'), 'utf8');
    const verification = quickStart.indexOf('sha256sum -c checksums.sha256');
    const firstNpx = quickStart.indexOf('npx --package');
    expect(verification).toBeGreaterThan(-1);
    expect(firstNpx).toBeGreaterThan(verification);
    for (const host of ['opencode', 'claude-code', 'codex']) {
      expect(quickStart).toContain(`--host ${host}`);
    }
    expect(quickStart).toContain('--strict');
    expect(quickStart).toContain('Installation/configuration status');
    expect(quickStart).toContain('Native host registration');
    expect(quickStart).toContain('Operational readiness');
    expect(quickStart).toContain('Upgrade, recover, and uninstall');
  });
});
