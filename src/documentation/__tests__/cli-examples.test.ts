/**
 * @module documentation/__tests__/cli-examples
 * @description Automated validation of documented FlowGuard CLI examples.
 *
 * Extracts shell command examples and documented npm scripts from public
 * documentation without filtering by known verbs, then validates every
 * invocation against the canonical npx package invocation and the CLI parser.
 *
 * @test-policy HAPPY, BAD, CORNER, EDGE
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
  '--rollback-preflight',
  '--host',
  '--install-scope',
  '--target-tarball',
  '--checksums-file',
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
  '--target-tarball',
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
  '--rollback-preflight',
  '--no-host',
  '--raw',
  '--help',
  '-h',
]);

export interface CommandExample {
  readonly file: string;
  readonly line: number;
  readonly command: string;
  readonly source: 'fence' | 'inline' | 'npm-script';
  readonly label?: string;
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

function tokenize(command: string): string[] {
  const tokens: string[] = [];
  for (const match of command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)) {
    tokens.push(match[1] ?? match[2] ?? match[3] ?? '');
  }
  return tokens;
}

function isFlowGuardCliCommand(command: string): boolean {
  const tokens = tokenize(command);
  if (tokens[0] === 'flowguard') return true;
  if (tokens[0] !== 'npx') return false;
  return tokens.slice(1).includes('flowguard');
}

function normalizeCommand(command: string): string {
  return command
    .replace(/^\$\s*/, '')
    .replace(/\s+#.*$/, '')
    .replace(/\s+(?:&&|\|\||;|>|2>|\|).*$/, '')
    .trim();
}

function record(
  examples: CommandExample[],
  file: string,
  line: number,
  rawCommand: string,
  source: CommandExample['source'],
  label?: string,
): void {
  const command = normalizeCommand(rawCommand);
  if (command.length === 0 || command.startsWith('#')) return;
  if (!isFlowGuardCliCommand(command)) return;
  examples.push({
    file,
    line,
    command,
    source,
    ...(label !== undefined ? { label } : {}),
  });
}

function extractJsonScriptExamples(
  examples: CommandExample[],
  file: string,
  startLine: number,
  block: string,
): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(block);
  } catch {
    return;
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return;
  const scripts = (parsed as { scripts?: unknown }).scripts;
  if (scripts === null || typeof scripts !== 'object' || Array.isArray(scripts)) return;
  for (const [name, value] of Object.entries(scripts as Record<string, unknown>)) {
    if (typeof value !== 'string') continue;
    record(examples, file, startLine, value, 'npm-script', name);
  }
}

export function extractExamplesFromMarkdown(
  relativePath: string,
  markdown: string,
): CommandExample[] {
  const examples: CommandExample[] = [];
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let fence:
    | {
        char: '`' | '~';
        length: number;
        language: string;
        startLine: number;
        lines: string[];
      }
    | undefined;

  const closeFence = (): void => {
    if (!fence) return;
    const block = fence.lines.join('\n');
    if (fence.language === 'json' || fence.language === 'jsonc') {
      extractJsonScriptExamples(examples, relativePath, fence.startLine, block);
      fence = undefined;
      return;
    }
    if (!['mermaid', 'yaml', 'yml', 'ts', 'typescript'].includes(fence.language)) {
      let current = '';
      let currentLine = fence.startLine;
      for (let index = 0; index < fence.lines.length; index += 1) {
        const raw = fence.lines[index] ?? '';
        const trimmed = raw.trim();
        if (current.length === 0) {
          if (trimmed.length === 0 || trimmed.startsWith('#')) continue;
          currentLine = fence.startLine + index + 1;
          current = trimmed;
        } else {
          current = `${current} ${trimmed}`;
        }
        if (/\\\s*$/.test(current)) {
          current = current.replace(/\\\s*$/, '').trimEnd();
          continue;
        }
        if (/`\s*$/.test(current)) {
          current = current.replace(/`\s*$/, '').trimEnd();
          continue;
        }
        record(examples, relativePath, currentLine, current, 'fence');
        current = '';
      }
      if (current.length > 0) {
        record(examples, relativePath, currentLine, current, 'fence');
      }
    }
    fence = undefined;
  };

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    if (!fence) {
      const open = /^(\s*)(`{3,}|~{3,})\s*(.*)$/.exec(line);
      if (open) {
        const delimiter = open[2] ?? '';
        const info = (open[3] ?? '').trim();
        const language = info.length > 0 ? (info.split(/\s+/)[0]?.toLowerCase() ?? '') : '';
        fence = {
          char: delimiter[0] as '`' | '~',
          length: delimiter.length,
          language,
          startLine: index + 1,
          lines: [],
        };
        continue;
      }
      for (const match of line.matchAll(/`([^`\n]+)`/g)) {
        const span = (match[1] ?? '').trim();
        if (!isFlowGuardCliCommand(span)) continue;
        const tokens = tokenize(span);
        // Plain prose references such as `flowguard doctor` are not executable
        // examples; option-bearing invocations, npx invocations, and unknown
        // verbs are captured so typos cannot hide in inline documentation.
        if (tokens[0] === 'flowguard') {
          const verb = tokens[1];
          if (!verb) continue;
          const hasOption = tokens.some((token) => token.startsWith('-'));
          if (
            !hasOption &&
            COMMANDS.has(verb as typeof COMMANDS extends Set<infer T> ? T : never)
          ) {
            continue;
          }
        }
        record(examples, relativePath, index + 1, span, 'inline');
      }
      continue;
    }
    const closing = new RegExp(`^\\s*${fence.char === '`' ? '`' : '~'}{${fence.length},}\\s*$`);
    if (closing.test(line)) {
      closeFence();
      continue;
    }
    fence.lines.push(line);
  }
  if (fence) closeFence();
  return examples;
}

function extractExamples(): CommandExample[] {
  const files = [
    'README.md',
    'PRODUCT_IDENTITY.md',
    'PRODUCT_ONE_PAGER.md',
    ...collectMarkdown(join(ROOT, 'docs')).map((f) => relative(ROOT, f)),
  ].sort();
  return files.flatMap((file) =>
    extractExamplesFromMarkdown(file, readFileSync(join(ROOT, file), 'utf8')),
  );
}

function extractInvocation(
  command: string,
): { verb: string; args: string[]; prefix: string[] } | null {
  const tokens = tokenize(command);
  const index = tokens.indexOf('flowguard');
  if (index < 0) return null;
  const verb = tokens[index + 1];
  if (!verb) return null;
  return {
    verb,
    args: tokens.slice(index + 2),
    prefix: tokens.slice(0, index + 1),
  };
}

function issuePrefix(example: CommandExample): string {
  const label = example.label ? ` (npm script ${example.label})` : '';
  return `${example.file}:${example.line}${label}`;
}

export function validateExample(example: CommandExample): string[] {
  const errors: string[] = [];
  const tokens = tokenize(example.command);
  const flowguardIndex = tokens.indexOf('flowguard');
  if (flowguardIndex < 0) return [`${issuePrefix(example)}: missing flowguard invocation`];
  if (tokens[0] !== 'npx') {
    errors.push(
      `${issuePrefix(example)}: use the canonical 'npx --package <tarball> flowguard ...' invocation`,
    );
  } else if (flowguardIndex < 2 || !tokens.slice(1, flowguardIndex).includes('--package')) {
    errors.push(`${issuePrefix(example)}: npx invocation must pass --package <tarball>`);
  }
  const invocation = extractInvocation(example.command);
  if (!invocation) return [...errors, `${issuePrefix(example)}: missing flowguard command`];
  const { verb, args } = invocation;
  if (verb === '--help' || verb === '-h') return errors;
  if (!COMMANDS.has(verb as typeof COMMANDS extends Set<infer T> ? T : never)) {
    return [...errors, `${issuePrefix(example)}: unknown command '${verb}'`];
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
      errors.push(`${issuePrefix(example)}: unsupported ${verb} option '${token}'`);
      continue;
    }
    if (VALUE_OPTIONS.has(token)) {
      const value = args[index + 1];
      if (!value || value.startsWith('--')) {
        errors.push(`${issuePrefix(example)}: option '${token}' is missing a value`);
      } else {
        index += 1;
      }
    } else if (!BOOLEAN_OPTIONS.has(token)) {
      errors.push(`${issuePrefix(example)}: unknown option form '${token}'`);
    }
  }
  if (verb === 'install') {
    if (!args.includes('--install-scope')) {
      errors.push(`${issuePrefix(example)}: install example lacks --install-scope`);
    }
    if (!args.includes('--core-tarball')) {
      errors.push(`${issuePrefix(example)}: install example lacks --core-tarball`);
    }
  }
  if (verb === 'uninstall' && !args.includes('--install-scope')) {
    errors.push(`${issuePrefix(example)}: uninstall example lacks --install-scope`);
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
        if (token === '--policy-mode' && (value.startsWith('<') || value.startsWith('$'))) {
          normalized[index + 1] = 'team';
        }
        if (
          ['--core-tarball', '--checksums-file', '--log-mode'].includes(token ?? '') &&
          (value === '<path>' || value.startsWith('<'))
        ) {
          normalized[index + 1] = token === '--log-mode' ? 'console' : './fixture.tgz';
        }
      }
      const parsed = parseArgs([verb, ...normalized]);
      if (parsed.kind === 'error') {
        errors.push(`${issuePrefix(example)}: CLI parser rejected example: ${parsed.error}`);
      } else if (parsed.kind === 'help') {
        errors.push(`${issuePrefix(example)}: unexpected help result`);
      }
    }
  }
  return errors;
}

describe('documented CLI examples', () => {
  const examples = extractExamples();

  it('finds public CLI examples including npm scripts', () => {
    expect(examples.length).toBeGreaterThan(20);
    expect(examples.some((example) => example.file === 'README.md')).toBe(true);
    expect(examples.some((example) => example.file === 'docs/quick-start.md')).toBe(true);
    expect(
      examples.some(
        (example) =>
          example.file === 'docs/installation.md' &&
          example.source === 'npm-script' &&
          example.label === 'flowguard:install',
      ),
    ).toBe(true);
  });

  it('every documented CLI example uses the canonical invocation and supported options', () => {
    expect(examples.flatMap(validateExample)).toEqual([]);
  });

  it('keeps the quickstart checksum-first, host-complete, and recovery-oriented', () => {
    const quickStart = readFileSync(join(ROOT, 'docs/quick-start.md'), 'utf8');
    const verification = quickStart.indexOf('EXPECTED_SHA256');
    const firstNpx = quickStart.indexOf('npx --package');
    expect(verification).toBeGreaterThan(-1);
    expect(firstNpx).toBeGreaterThan(verification);
    expect(quickStart).toContain('cd /path/to/your-repository');
    for (const host of ['opencode', 'claude-code', 'codex']) {
      expect(quickStart).toContain(`--host ${host}`);
    }
    expect(quickStart).toContain('--strict');
    expect(quickStart).toContain('Readiness levels:');
    for (const level of [
      'Installed',
      'Configured',
      'Native host loaded',
      'Operational readiness',
    ]) {
      expect(quickStart).toContain(level);
    }
    expect(quickStart).toContain('do not start');
    expect(quickStart).toContain('governance solely to clear a diagnostic');
    expect(quickStart).toContain('Upgrade, recover, and uninstall');
  });
});

describe('CLI example extractor regressions', () => {
  const markdown = (block: string): string => `\`\`\`bash\n${block}\n\`\`\`\n`;

  it('captures unknown verbs before validation instead of filtering them out', () => {
    const typo = extractExamplesFromMarkdown(
      'docs/synthetic.md',
      markdown(
        'npx --package ./flowguard-core.tgz flowguard instal --install-scope repo --core-tarball ./flowguard-core.tgz',
      ),
    );
    expect(typo).toHaveLength(1);
    expect(validateExample(typo[0]!)).toContain("docs/synthetic.md:2: unknown command 'instal'");

    const doctorTypo = extractExamplesFromMarkdown(
      'docs/synthetic.md',
      markdown('npx --yes --package ./flowguard-core.tgz flowguard doctro --strict'),
    );
    expect(doctorTypo).toHaveLength(1);
    expect(validateExample(doctorTypo[0]!)).toEqual(
      expect.arrayContaining([expect.stringContaining("unknown command 'doctro'")]),
    );

    const inlineTypo = extractExamplesFromMarkdown(
      'docs/synthetic.md',
      'Run `flowguard instal` to install.',
    );
    expect(inlineTypo).toHaveLength(1);
    expect(validateExample(inlineTypo[0]!)).toEqual(
      expect.arrayContaining([expect.stringContaining("unknown command 'instal'")]),
    );
  });

  it('rejects non-canonical invocations, unsupported flags, and missing required parameters', () => {
    const cases: Array<[string, RegExp]> = [
      ['flowguard doctor --strict', /canonical 'npx --package/],
      ['npx flowguard doctor --strict', /must pass --package/],
      [
        'npx --package ./flowguard-core.tgz flowguard doctor --bogus',
        /unsupported doctor option '--bogus'/,
      ],
      [
        'npx --package ./flowguard-core.tgz flowguard install --install-scope repo',
        /install example lacks --core-tarball/,
      ],
      [
        'npx --package ./flowguard-core.tgz flowguard uninstall --host opencode',
        /uninstall example lacks --install-scope/,
      ],
      [
        'npx --package ./flowguard-core.tgz flowguard install --install-scope repo --core-tarball ./flowguard-core.tgz --strict',
        /unsupported install option '--strict'/,
      ],
    ];
    for (const [command, expected] of cases) {
      const extracted = extractExamplesFromMarkdown('docs/synthetic.md', markdown(command));
      expect(extracted, command).toHaveLength(1);
      expect(validateExample(extracted[0]!), command).toEqual(
        expect.arrayContaining([expect.stringMatching(expected)]),
      );
    }
  });

  it('validates documented npm scripts inside JSON code fences', () => {
    const validJson = [
      '```json',
      '{',
      '  "scripts": {',
      '    "flowguard:install": "npx --yes --package ./vendor/flowguard-core.tgz flowguard install --install-scope repo --core-tarball ./vendor/flowguard-core.tgz --no-restart-host",',
      '    "flowguard:doctor": "npx --yes --package ./vendor/flowguard-core.tgz flowguard doctor --host opencode --install-scope repo --strict"',
      '  }',
      '}',
      '```',
    ].join('\n');
    const valid = extractExamplesFromMarkdown('docs/synthetic.md', validJson);
    expect(valid.map((example) => example.label)).toEqual([
      'flowguard:install',
      'flowguard:doctor',
    ]);
    expect(valid.flatMap(validateExample)).toEqual([]);

    const invalidJson = validJson.replace('flowguard doctor', 'flowguard doctro');
    const invalid = extractExamplesFromMarkdown('docs/synthetic.md', invalidJson);
    expect(invalid.flatMap(validateExample)).toEqual(
      expect.arrayContaining([expect.stringContaining("unknown command 'doctro'")]),
    );
  });

  it('parses indented and tilde shell fences and multiline continuations', () => {
    const source = [
      '  ~~~bash',
      '  npx --package ./flowguard-core.tgz flowguard doctor \\',
      '    --host codex --install-scope repo --strict',
      '  ~~~',
    ].join('\n');
    const extracted = extractExamplesFromMarkdown('docs/synthetic.md', source);
    expect(extracted).toHaveLength(1);
    expect(extracted[0]!.command).toContain('--host codex');
    expect(validateExample(extracted[0]!)).toEqual([]);
  });
});
