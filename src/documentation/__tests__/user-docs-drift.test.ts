/**
 * @module documentation/__tests__/user-docs-drift
 * @description Drift guards for user-facing docs against command, phase, config, and policy SSOTs.
 *
 * @test-policy HAPPY, BAD, CORNER, EDGE — all four categories present.
 * @version v1
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  INSTALLED_COMMANDS,
  INSTALLED_TEMPLATE_FILES,
  preferredInvocationForTool,
  type InstalledCommandDefinition,
} from '../../integration/installed-commands.js';
import { TRANSITIONS, USER_GATES } from '../../machine/topology.js';
import { Phase } from '../../state/schema.js';
import { FlowGuardConfigSchema } from '../../config/flowguard-config.js';
import { REGULATED_POLICY, SOLO_POLICY, TEAM_CI_POLICY, TEAM_POLICY } from '../../config/policy.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, '..', '..', '..');

function readDoc(relativePath: string): string {
  return readFileSync(join(REPO_ROOT, relativePath), 'utf-8');
}

describe('bounded OpenCode V2 acceptance claims', () => {
  it('distinguishes accepted Windows CLI/server parity from open Desktop acceptance', () => {
    const introduction = readDoc('docs/quick-start.md').split('## Prerequisites')[0]!;
    expect(introduction).toContain('Linux, macOS and Windows');
    expect(introduction).toContain('65/65');
    expect(introduction).toContain('native Desktop Workbench');
    expect(introduction).toContain('#1196');
    expect(introduction).toContain('#1207');
    expect(introduction).not.toContain('Draft/NO-GO');
    expect(introduction).not.toContain('open Desktop PR');
    expect(introduction).not.toContain('Desktop, Windows and whole-PR');
  });

  it('does not list the executed Windows matrix as an unverified remaining gate', () => {
    const report = readDoc('docs/host-probes/opencode-v2/p0-00-inactive-parity.md');
    const remaining = report.split('## Reproduction and remaining gates')[1]!;
    expect(remaining).toContain('41855491592');
    expect(remaining).toContain('2f4aa06d');
    expect(report).toContain('41829567943');
    expect(remaining).toContain('65/65');
    expect(remaining).not.toContain('NOT_VERIFIED:** complete Windows');
    expect(remaining).toContain('Desktop 2.2.4');
    expect(remaining).toContain('live remote catalogue-refresh');
  });

  it('bounds synchronous enforcement without claiming final reviewer-input integrity', () => {
    const enforcement = readDoc('docs/platform-limitations.md')
      .split('## Enforcement Levels')[1]!
      .split('## Gap 1:')[0]!;
    expect(enforcement).not.toContain('Full fail-closed');
    expect(enforcement).toContain('intercepted');
    expect(enforcement).toContain('R4');
    expect(enforcement).toContain('NOT_SUPPORTED');
    expect(enforcement).toContain('trusted-plugin operating model');
    expect(enforcement).toContain('outside the supported V2 security boundary');
    expect(enforcement).toContain('untrusted co-installed plugins');
    expect(enforcement).not.toContain('security requirement remains BLOCKED');
    expect(enforcement).toContain('unobservable');
  });

  it('binds the quick start to the current technical preview and version-bound release guides', () => {
    const content = readDoc('docs/quick-start.md');
    const introduction = content.split('## Prerequisites')[0]!;
    expect(introduction).toContain('2.0.0-tp.5 – Technical Preview');
    expect(introduction).toContain('release-v2.0.0-tp.5.md');
    expect(introduction).toContain('release-v2.0.0-tp.3.md');
    expect(introduction).toContain('not');
    expect(introduction).toContain('recommended');

    const installation = content.split('## Start a Session')[0]!;
    expect(installation).toContain('matching build');
    expect(installation).toContain('version-bound');
    expect(installation).not.toMatch(/latest release/i);
  });
});

function slash(name: string): string {
  return `/${name}`;
}

/**
 * A product alias is a product-facing identity whose invocation differs from
 * the canonical machine command it resolves to. Canonical same-name identities
 * (for example `/override-approve`) are not aliases.
 */
function isProductAlias(definition: InstalledCommandDefinition): boolean {
  const productKind =
    definition.kind === 'preferred_name' ||
    definition.kind === 'action_variant' ||
    definition.kind === 'convenience';
  if (!productKind) return false;
  const canonical = definition.target.workflowCommand;
  return canonical === undefined || definition.invocation !== slash(canonical);
}

const productAliasDefinitions = INSTALLED_COMMANDS.filter(isProductAlias);
const productAliasTemplates = new Set<string>(
  productAliasDefinitions.flatMap((definition) =>
    definition.templateFile === null ? [] : [definition.templateFile],
  ),
);

function canonicalTargetFor(definition: InstalledCommandDefinition): string {
  if (definition.target.workflowCommand) return slash(definition.target.workflowCommand);
  if (definition.target.nativeCommand !== undefined) return slash(definition.target.nativeCommand);
  const invocation = preferredInvocationForTool(definition.target.toolName);
  if (!invocation) throw new TypeError(`no primary invocation for ${definition.id}`);
  return invocation;
}

function installedCoreCommands(): string[] {
  return [
    ...INSTALLED_TEMPLATE_FILES.filter(
      (templateFile) => !productAliasTemplates.has(templateFile),
    ).map((templateFile) => slash(templateFile.replace(/\.md$/, ''))),
    ...INSTALLED_COMMANDS.filter(
      (definition) => definition.templateFile === null && !isProductAlias(definition),
    ).map((definition) => definition.invocation),
  ].sort();
}

function extractCommandHeadings(content: string): string[] {
  return Array.from(content.matchAll(/^### (\/[a-z][a-z-]*)$/gm), (match) => match[1] ?? '').sort();
}

function extractProductCommandRows(content: string): Map<string, string> {
  const rows = new Map<string, string>();
  for (const match of content.matchAll(/^\| `(\/[a-z][a-z-]*)`\s+\| `([^`]+)`/gm)) {
    const alias = match[1];
    const target = match[2];
    if (alias && target) rows.set(alias, target);
  }
  return rows;
}

function extractPhaseTableNames(content: string): string[] {
  return [
    ...new Set(
      Array.from(content.matchAll(/^\| ([A-Z][A-Z_]+)\s+\|/gm), (match) => match[1] ?? ''),
    ),
  ].sort();
}

function policyModes(): string[] {
  return [SOLO_POLICY, TEAM_POLICY, TEAM_CI_POLICY, REGULATED_POLICY]
    .map((policy) => policy.mode)
    .sort();
}

function extractSettingSection(content: string, setting: string): string {
  const heading = `### ${setting}`;
  const startIdx = content.indexOf(heading);
  if (startIdx < 0) throw new Error(`Missing documentation section for ${setting}`);
  const afterHeading = content.indexOf('\n', startIdx) + 1;
  let endIdx = content.indexOf('\n### ', afterHeading);
  if (endIdx < 0) endIdx = content.length;
  return content.slice(afterHeading, endIdx).trim();
}

function extractJsonExample(content: string, sectionHeading: string): unknown {
  const sectionIdx = content.indexOf(sectionHeading);
  if (sectionIdx < 0) throw new Error(`Missing section: ${sectionHeading}`);
  const blockMatch = content.slice(sectionIdx).match(/```json\s*\n([\s\S]*?)\n```/);
  if (!blockMatch?.[1]) throw new Error(`Missing JSON example in ${sectionHeading}`);
  try {
    return JSON.parse(blockMatch[1]);
  } catch (error) {
    throw new Error(
      `Invalid JSON in ${sectionHeading}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

describe('usability readiness and recovery documentation', () => {
  it('documents the four doctor readiness levels and no artificial governance activation', () => {
    for (const file of ['docs/quick-start.md', 'docs/installation.md']) {
      const content = readDoc(file);
      for (const level of [
        'Installed',
        'Configured',
        'Native host loaded',
        'Operational readiness',
      ]) {
        expect(content, `${file} missing readiness level ${level}`).toContain(level);
      }
      expect(content, file).toMatch(/installed repository without a session is valid/i);
      expect(content.replace(/\s+/g, ' '), file).toMatch(
        /do not start governance solely to clear a diagnostic/i,
      );
    }
    const rollback = readDoc('docs/upgrade-rollback.md');
    expect(rollback).toContain('freshly installed repo-scoped configuration without sessions');
    expect(rollback).toContain('do not activate a governance session solely to clear this');
    expect(rollback).toContain('INVENTORY_UNREADABLE');
  });
});

describe('documentation/user-docs-drift', () => {
  describe('HAPPY — docs/commands.md command surface', () => {
    it('advanced command headings match installed core command templates', () => {
      expect(extractCommandHeadings(readDoc('docs/commands.md'))).toEqual(installedCoreCommands());
    });

    it('product command table maps product aliases to canonical targets', () => {
      const rows = extractProductCommandRows(readDoc('docs/commands.md'));

      for (const definition of productAliasDefinitions) {
        const documentedTarget = rows.get(definition.invocation);
        expect(
          documentedTarget,
          `docs/commands.md must document ${definition.invocation}`,
        ).toBeTruthy();
        expect(documentedTarget).toContain(canonicalTargetFor(definition));

        if (definition.target.fixedArgs?.verdict !== undefined) {
          expect(documentedTarget).toContain(String(definition.target.fixedArgs.verdict));
        }
        if (definition.target.fixedArgs?.whyBlocked === true) {
          expect(documentedTarget).toContain('--why-blocked');
        }
      }
    });
  });

  describe('HAPPY — installation links to the canonical command reference', () => {
    it('does not duplicate product alias mappings', () => {
      const content = readDoc('docs/installation.md');

      expect(content).toContain('[Commands](./commands.md)');
      expect(content).not.toContain('**Product aliases');
      expect(content).not.toContain('`/ticket` + `/plan`');
    });
  });

  describe('BAD — docs/phases.md cannot drift from topology/schema', () => {
    it('phase reference contains every schema phase exactly once', () => {
      expect(extractPhaseTableNames(readDoc('docs/phases.md'))).toEqual([...Phase.options].sort());
    });

    it('documented phase and flow counts match schema/topology', () => {
      const content = readDoc('docs/phases.md');
      const readyTransitions = TRANSITIONS.get('READY');
      // READY also carries the emergency ABORT transition; the documented flow
      // count is the number of flow-selection targets, not the raw event count.
      const flowCount = [...(readyTransitions?.values() ?? [])].filter(
        (phase) => phase !== 'ABORTED',
      ).length;
      expect(flowCount).toBe(3);
      expect(content).toContain(`${Phase.options.length} explicit workflow phases`);
      expect(content).toContain(`${flowCount} independent flows`);
      expect(content).toContain(`${readyTransitions?.size} transitions from READY`);
    });

    it('documented user gates match topology USER_GATES', () => {
      const content = readDoc('docs/phases.md');
      for (const gate of USER_GATES) {
        expect(content).toContain(gate);
      }
      expect(content).toMatch(/USER_GATES = \{PLAN_REVIEW,\s+EVIDENCE_REVIEW, ARCH_REVIEW\}/);
    });
  });

  describe('CORNER — docs/configuration.md policy values match presets', () => {
    it('policy.defaultMode enum lists every runtime policy mode', () => {
      const content = readDoc('docs/configuration.md');
      for (const mode of policyModes()) {
        expect(content).toContain(mode);
      }
      expect(content).toContain('**Values:** `solo`, `team`, `team-ci`, `regulated`');
    });

    it('review iteration defaults match policy presets', () => {
      const content = readDoc('docs/configuration.md');
      for (const budget of ['plan', 'architecture', 'implementation'] as const) {
        expect(SOLO_POLICY.reviewBudget[budget]).toBe(TEAM_POLICY.reviewBudget[budget]);
        expect(TEAM_CI_POLICY.reviewBudget[budget]).toBe(REGULATED_POLICY.reviewBudget[budget]);
      }
      expect(content).toContain(
        `**Default:** \`${TEAM_POLICY.reviewBudget.plan}\` for every budget in every policy preset`,
      );
    });

    it('configuration schema example validates against FlowGuardConfigSchema', () => {
      const example = extractJsonExample(
        readDoc('docs/configuration.md'),
        '## Configuration Schema',
      );
      const result = FlowGuardConfigSchema.safeParse(example);
      expect(result.success).toBe(true);
    });

    it('documents the built-in policy default from TEAM_POLICY authority', () => {
      const content = readDoc('docs/configuration.md');
      expect(TEAM_POLICY.mode).toBe('team');
      expect(content).toContain('**Default:** `team`');
      expect(content).toContain('Built-in default: `team`');
    });

    it('review iteration bounds match schema max(10) for each budget', () => {
      const content = readDoc('docs/configuration.md');
      const section = extractSettingSection(content, 'policy.reviewBudget');
      expect(section).toContain('(1-10)');
      expect(section).not.toContain('(1-20)');
    });

    it('distinguishes explicit, persisted, and built-in policy mode sources', () => {
      const content = readDoc('docs/configuration.md');
      const section = extractSettingSection(content, 'policy.defaultMode');
      expect(section).toContain('Explicit `/hydrate` tool argument');
      expect(section).toContain('`flowguard.json`');
      expect(section).toContain('Built-in default: `team`');
      expect(section).toContain('installer persists `--policy-mode`');
    });

    it('host-selection matrix documents enforcement levels and host lifecycle without claiming activation', () => {
      const content = readDoc('docs/installation.md');
      expect(content).toContain('## Host Selection Matrix');

      // All three hosts present
      expect(content).toContain('OpenCode');
      expect(content).toContain('Claude Code');
      expect(content).toContain('Codex');

      // Enforcement levels from authority
      expect(content).toContain('`synchronous`');
      expect(content).toContain('`hook_gated`');

      // Each host documents its activation boundary, not governance activation
      expect(content).toMatch(
        /Installer verifies\/restarts the running host; not governance activation/,
      );
      expect(content).toContain('Installed INACTIVE parity');
      expect(content).toMatch(/Restart Claude/);
      expect(content).toMatch(/Restart Codex/);

      // Key limitations present
      expect(content).toContain('Hook timeout');
      expect(content).toContain('NOT_VERIFIED_NATIVE_LOAD');
    });
  });

  describe('EDGE — upgrade/recovery docs match the installer CLI contract', () => {
    it('uses supported inspect flags and repo-isolated non-production install commands', () => {
      const content = readDoc('docs/upgrade-rollback.md');
      expect(content).toContain(
        'npx --package ./flowguard-core-{current}.tgz flowguard inspect --upgrade-check',
      );
      expect(content).not.toContain('inspect --install-scope');
      const nonProduction = content.slice(
        content.indexOf('### Non-Production Testing'),
        content.indexOf('### Post-Upgrade Verification'),
      );
      expect(nonProduction).toContain('--install-scope repo');
      expect(nonProduction).not.toContain('--install-scope global');
      expect(nonProduction).toContain(
        'npx --package /path/to/new/flowguard-core-{new}.tgz flowguard install',
      );
      expect(nonProduction).toContain('--host opencode --install-scope repo');
      expect(nonProduction).toContain('--core-tarball /path/to/new/flowguard-core-{new}.tgz');
      expect(nonProduction).toContain('--checksums-file /path/to/new/checksums.sha256');
    });

    it('binds rollback checksums to the executed artifact, preserves scope/no-restart, and keeps strict version-aware', () => {
      const content = readDoc('docs/upgrade-rollback.md');
      const rollbackStart = content.indexOf('### Standard Rollback');
      const rollbackEnd = content.indexOf('\n## Artifact Management');
      expect(rollbackStart).toBeGreaterThan(-1);
      expect(rollbackEnd).toBeGreaterThan(rollbackStart);
      const rollback = content.slice(rollbackStart, rollbackEnd);

      expect(rollback).toContain('inspect --rollback-preflight');
      expect(rollback).toContain('EXPECTED_SHA256');
      expect(rollback).toContain('--policy-mode "$ROLLBACK_POLICY_MODE"');
      expect(rollback).toContain('--no-restart-host');
      expect(rollback).toContain('RESTORE_TMP="${CONFIG}.restore.$$"');
      for (const block of [...rollback.matchAll(/```(?:bash|powershell)\n([\s\S]*?)```/g)].map(
        (match) => match[1] ?? '',
      )) {
        expect(block).not.toContain('--install-scope global');
        expect(block).not.toContain('--strict');
        if (block.includes('flowguard install')) {
          expect(block).toContain('--no-restart-host');
        }
      }

      expect(rollback).toMatch(/Use `--strict` only with rollback artifacts that support it/i);
      expect(rollback).toContain('Wave 2B or later');
      expect(rollback).toContain('Artifacts from before Wave 2B reject unknown options');
      expect(rollback).toContain('flowguard doctor');
    });
  });

  describe('EDGE — docs/policies.md policy table matches runtime gates', () => {
    it('policy docs name all runtime modes and user gates', () => {
      const content = readDoc('docs/policies.md');
      for (const label of ['Solo', 'Team', 'Team-CI', 'Regulated']) {
        expect(content).toContain(label);
      }
      for (const gate of USER_GATES) {
        expect(content).toContain(gate);
      }
    });

    it('human gate counts match runtime policy presets', () => {
      const content = readDoc('docs/policies.md');
      expect(content).toContain(`| Solo      | 0`);
      expect(content).toContain(`| Team      | ${USER_GATES.size}`);
      expect(content).toContain(`| Team-CI   | 0 (CI only)`);
      expect(content).toContain(`| Regulated | ${USER_GATES.size}`);
    });
  });
});
