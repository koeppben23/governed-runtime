/**
 * @module documentation/__tests__/contributor-experience
 * @description Guardrails for the contributor entry path, extension-point map,
 * and contribution-process references.
 *
 * @test-policy HAPPY, BAD, CORNER, EDGE
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { vitestConfig } from '../../../vitest.config.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

interface VitestProjectLike {
  readonly test?: {
    readonly name?: string;
    readonly include?: readonly string[];
    readonly exclude?: readonly string[];
  };
}

interface ResolvedVitestProject {
  readonly name: string;
  readonly include: readonly RegExp[];
  readonly exclude: readonly RegExp[];
}

function globToRegExp(glob: string): RegExp {
  const pattern = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '__DOUBLE_STAR_SLASH__')
    .replace(/\*\*/g, '__DOUBLE_STAR__')
    .replace(/\*/g, '[^/]*')
    .replace(/__DOUBLE_STAR_SLASH__/g, '(?:.*/)?')
    .replace(/__DOUBLE_STAR__/g, '.*');
  return new RegExp(`^${pattern}$`);
}

function resolveVitestProjects(): ResolvedVitestProject[] {
  const testConfig = vitestConfig.test as unknown as
    { readonly projects?: readonly VitestProjectLike[] } | undefined;
  return (testConfig?.projects ?? []).flatMap((project) => {
    const name = project.test?.name;
    if (!name) return [];
    return [
      {
        name,
        include: (project.test?.include ?? []).map(globToRegExp),
        exclude: (project.test?.exclude ?? []).map(globToRegExp),
      },
    ];
  });
}

const VITEST_PROJECTS = resolveVitestProjects();

function extractVitestCommands(markdown: string): string[] {
  const flattened = markdown.replace(/\\\r?\n\s*/g, ' ');
  const commands: string[] = [];
  for (const line of flattened.split('\n')) {
    let from = 0;
    while (true) {
      const index = line.indexOf('npx vitest run', from);
      if (index === -1) break;
      let candidate = line.slice(index);
      const nextBacktick = candidate.indexOf('`');
      if (nextBacktick >= 0) candidate = candidate.slice(0, nextBacktick);
      candidate = candidate.replace(/\s+#.*$/, '').trim();
      commands.push(candidate);
      from = index + 'npx vitest run'.length;
    }
  }
  return commands;
}

function tokenizeCommand(command: string): string[] {
  return [...command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(
    (match) => match[1] ?? match[2] ?? match[3] ?? '',
  );
}

function collectTestFiles(directory: string, files: string[]): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = join(directory, entry.name);
    if (entry.isDirectory()) collectTestFiles(full, files);
    else if (entry.isFile() && entry.name.endsWith('.test.ts')) files.push(full);
  }
}

function projectsForFile(file: string): string[] {
  const normalized = relative(ROOT, file).replace(/\\/g, '/');
  return VITEST_PROJECTS.filter(
    (project) =>
      project.include.some((pattern) => pattern.test(normalized)) &&
      !project.exclude.some((pattern) => pattern.test(normalized)),
  ).map((project) => project.name);
}

function checkVitestCommand(command: string): string[] {
  const errors: string[] = [];
  const tokens = tokenizeCommand(command);
  if (tokens[0] !== 'npx' || tokens[1] !== 'vitest' || tokens[2] !== 'run') {
    return [`unrecognized Vitest command: ${command}`];
  }

  const requestedProjects: string[] = [];
  const targets: string[] = [];
  const valueOptions = new Set([
    '-t',
    '--testNamePattern',
    '--maxWorkers',
    '--minWorkers',
    '--config',
    '--root',
    '--dir',
    '--testTimeout',
  ]);
  for (let index = 3; index < tokens.length; index += 1) {
    const token = tokens[index] ?? '';
    if (token === '--project') {
      const value = tokens[index + 1];
      if (!value) {
        errors.push(`${command}: --project requires a value`);
        break;
      }
      requestedProjects.push(value);
      index += 1;
    } else if (token.startsWith('--project=')) {
      const value = token.slice('--project='.length);
      if (value) requestedProjects.push(value);
      else errors.push(`${command}: --project requires a value`);
    } else if (token.startsWith('-')) {
      if (valueOptions.has(token)) index += 1;
    } else {
      targets.push(token);
    }
  }

  const projectNames = new Set(VITEST_PROJECTS.map((project) => project.name));
  for (const project of requestedProjects) {
    if (!projectNames.has(project)) {
      errors.push(`${command}: unknown Vitest project '${project}'`);
    }
  }

  for (const target of targets) {
    if (/[<>*{}$]/.test(target)) continue;
    const full = join(ROOT, target);
    if (!existsSync(full)) {
      errors.push(`${command}: missing test target '${target}'`);
      continue;
    }
    const files: string[] = [];
    if (statSync(full).isDirectory()) {
      collectTestFiles(full, files);
      if (files.length === 0) {
        errors.push(`${command}: no test files found under '${target}'`);
        continue;
      }
    } else {
      files.push(full);
    }
    for (const file of files) {
      const covering = projectsForFile(file);
      const display = relative(ROOT, file).replace(/\\/g, '/');
      if (covering.length === 0) {
        errors.push(`${command}: test target '${display}' is not collected by any Vitest project`);
        continue;
      }
      if (
        requestedProjects.length > 0 &&
        !covering.some((project) => requestedProjects.includes(project))
      ) {
        errors.push(
          `${command}: test target '${display}' belongs to ${covering.join('/')} but command selects ${requestedProjects.join('/')}`,
        );
      }
    }
  }
  return errors;
}

function checkDocumentedVitestCommands(markdown: string): string[] {
  return extractVitestCommands(markdown).flatMap(checkVitestCommand);
}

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

  it('validates documented Vitest test targets and their project assignments', () => {
    let commandCount = 0;
    const errors: string[] = [];
    for (const file of contributorMarkdownFiles()) {
      const commands = extractVitestCommands(read(file));
      commandCount += commands.length;
      for (const command of commands) {
        errors.push(...checkVitestCommand(command).map((error) => `${file}: ${error}`));
      }
    }
    expect(commandCount).toBeGreaterThan(10);
    expect(errors).toEqual([]);
  });

  it('rejects missing Vitest targets, unknown projects, and mismatched project assignments', () => {
    const markdown = (command: string): string => `\`\`\`sh\n${command}\n\`\`\`\n`;
    expect(
      checkDocumentedVitestCommands(
        markdown('npx vitest run --project unit src/providers/nonexistent.test.ts'),
      ),
    ).toEqual([expect.stringContaining("missing test target 'src/providers/nonexistent.test.ts'")]);
    expect(
      checkDocumentedVitestCommands(
        markdown('npx vitest run --project unit src/integration/tools/run-check-tool.test.ts'),
      ),
    ).toEqual([
      expect.stringContaining(
        "test target 'src/integration/tools/run-check-tool.test.ts' belongs to integration but command selects unit",
      ),
    ]);
    expect(
      checkDocumentedVitestCommands(
        markdown('npx vitest run --project unknown src/config/profile-core.test.ts'),
      ),
    ).toEqual(
      expect.arrayContaining([expect.stringContaining("unknown Vitest project 'unknown'")]),
    );
    expect(
      checkDocumentedVitestCommands(
        'Run `npx vitest run --project unit src/providers/registry-validation.test.ts`.',
      ),
    ).toEqual([]);
    expect(
      checkDocumentedVitestCommands(
        markdown(
          'FLOWGUARD_STATUS_BENCHMARK=1 npx vitest run --project integration \\\n  src/integration/tools-execute-status.test.ts -t "BENCHMARK: compact fast path"',
        ),
      ),
    ).toEqual([]);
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
    expect(guide).toContain('## 9. Complete reference diff');
    expect(guide).toContain('remainingCheckCount?: number;');
    expect(guide).toContain('CHANGELOG.md');
    expect(guide).toContain('`[Unreleased]`');
    expect(guide).toContain('extension-points.md');
    expect(guide).toContain('architecture-map.md#add-move-or-delete-a-production-file');
    expect(guide).toContain('git switch -c feat/run-check-remaining-count');
    expect(guide.indexOf('git switch -c')).toBeLessThan(guide.indexOf('## 3. Make the change'));
    expect(guide).toContain('npx vitest run --project integration\n');
    expect(guide).toContain('npm run check:doc-drift');
    expect(guide).toContain('npm run check:pr-documentation -- origin/develop HEAD');
    expect(guide.indexOf('npm run check:pr-documentation -- origin/develop HEAD')).toBeLessThan(
      guide.indexOf('Open the PR against `develop`'),
    );
  });

  it('records the measurable time-to-first-test criteria', () => {
    const index = read('docs/development/index.md');
    const acceptance = read('docs/development/onboarding-acceptance.md');
    for (const text of [index, acceptance]) {
      expect(text).toMatch(/empty npm\s+cache/i);
      expect(text).toMatch(/10 minutes|10-minute|10:00/);
    }
    expect(index).toContain('complete');
    expect(acceptance).toContain('onboarding:smoke');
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
