/**
 * @module cli/platform-trust-report
 * @description Projection-only host trust and capability diagnostics for doctor.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { HostId } from '../shared/hosts.js';
import type { DoctorCheck, InstallScope } from './install-types.js';
import { codexInstallStatus, resolveCodexMarketplacePath } from './codex-plugin-install.js';

/** Diagnostic-only projection; never an adapter capability or assurance authority. */
interface HostTrustCapabilities {
  readonly preToolBlock: boolean;
  readonly argMutation: boolean;
  readonly outputReplacement: boolean;
  readonly contextInjection: boolean;
  readonly compactionInjection: boolean;
  readonly reviewTransports: readonly Readonly<Record<string, unknown>>[];
}

interface HostTrustProjection {
  enforcementLevel: 'synchronous' | 'hook_gated' | 'advisory';
  capabilities: HostTrustCapabilities;
  runtimeVerification: string;
  activation: string;
  hookSemantics: string;
  approvalPrimitive: string;
  reviewerTransport: string;
  receiptPreservation: readonly string[];
}

const HOST_TRUST: Record<HostId, HostTrustProjection> = {
  opencode: {
    enforcementLevel: 'synchronous',
    capabilities: {
      preToolBlock: true,
      argMutation: true,
      outputReplacement: true,
      contextInjection: true,
      reviewTransports: [
        {
          kind: 'native_subagent_message_json',
          validatedResult: true,
          parentVisible: true,
          transcriptNavigable: true,
          isolatedAgentIdentity: true,
          permissionIsolation: true,
          assurance: 'host_message_validated',
        },
      ],
      compactionInjection: true,
    },
    runtimeVerification:
      'runtime probe required for Governance active; file existence is not proof',
    activation:
      'local plugin artifacts and import check configure discovery only; V2 watches plugin/config changes, /reload forces rediscovery; governance activation remains NOT_VERIFIED',
    hookSemantics: 'in-process plugin can synchronously block through FlowGuard runtime decisions',
    approvalPrimitive: 'FlowGuard /review-decision with validated obligation-bound ReviewFindings',
    reviewerTransport:
      'native_subagent_message_json uses one native subagent child and a proven terminal JSON capture window validated by FlowGuard; model selection and child identity bind both phases',
    receiptPreservation: [
      'sessionId: preserved by FlowGuard state/audit',
      'reviewDecisionId: preserved by FlowGuard decision receipt',
      'obligationId: preserved by FlowGuard review assurance state',
      'reviewerChildSessionId: preserved by native Task metadata and ReviewInvocationEvidence',
      'nativeHostApprovalId: not preserved by host transport',
    ],
  },
  'claude-code': {
    enforcementLevel: 'hook_gated',
    capabilities: {
      preToolBlock: true,
      argMutation: false,
      outputReplacement: false,
      contextInjection: true,
      // No transport is advertised until a concrete Claude adapter proves the
      // complete structured/visibility contract. Do not compose assumptions
      // from generic agent and hook capabilities.
      reviewTransports: [],
      compactionInjection: true,
    },
    runtimeVerification:
      'NOT_VERIFIED_RUNTIME until Claude Code loads plugin and FlowGuard MCP/hooks report',
    activation:
      'configured means plugin tree exists; native plugin load is not inferred from files',
    hookSemantics:
      'PreToolUse can deny selected tool calls; PostToolUse contextualizes but does not rollback',
    approvalPrimitive: 'FlowGuard /review-decision with validated obligation-bound ReviewFindings',
    reviewerTransport:
      'NOT_VERIFIED: no Claude review transport is advertised until one concrete transport proves the complete contract',
    receiptPreservation: [
      'sessionId: preserved when FlowGuard MCP runtime receives host session context',
      'reviewDecisionId: preserved by FlowGuard decision receipt',
      'obligationId: preserved by FlowGuard review assurance state',
      'nativeHostApprovalId: not preserved by host transport',
    ],
  },
  codex: {
    enforcementLevel: 'hook_gated',
    capabilities: {
      preToolBlock: true,
      argMutation: true,
      outputReplacement: true,
      contextInjection: true,
      // Same fail-closed rule as Claude: generic subagent support is not a
      // review-transport capability until the exact authority contract is proven.
      reviewTransports: [],
      compactionInjection: false,
    },
    runtimeVerification:
      'NOT_VERIFIED_RUNTIME and NOT_VERIFIED_NATIVE_LOAD until Codex loads plugin',
    activation: 'configured requires marketplace entry; native load still NOT_VERIFIED_NATIVE_LOAD',
    hookSemantics:
      '[features].plugin_hooks = true plus /hooks trust review required; PreToolUse is a Bash/apply_patch guardrail, not a complete security boundary',
    approvalPrimitive:
      'FlowGuard flowguard_decision with validated obligation-bound ReviewFindings',
    reviewerTransport:
      'NOT_VERIFIED: no Codex review transport is advertised until one concrete transport proves the complete contract',
    receiptPreservation: [
      'sessionId: preserved when FlowGuard MCP runtime receives host session context',
      'reviewDecisionId: preserved by FlowGuard decision receipt',
      'obligationId: preserved by FlowGuard review assurance state',
      'nativeHostApprovalId: not preserved by host transport',
      'codexHookTrustPromptId: not preserved by host transport',
    ],
  },
};

export function buildPlatformTrustReport(
  host: HostId,
  scope: InstallScope,
  target: string,
): DoctorCheck[] {
  const projection = HOST_TRUST[host];
  const activationStatus = hostActivationStatus(host, scope, target);
  const checks: DoctorCheck[] = [
    {
      file: `trust://${host}/authority`,
      status: 'info',
      detail:
        'projection-only diagnostic; FlowGuard state, policy, audit, and review evidence remain canonical authorities',
    },
    {
      file: `trust://${host}/capabilities`,
      status: 'info',
      detail: `enforcement=${projection.enforcementLevel}; capabilities=${JSON.stringify(projection.capabilities)}`,
    },
    {
      file: `trust://${host}/runtime`,
      status: 'info',
      detail: projection.runtimeVerification,
    },
    {
      file: `trust://${host}/activation`,
      status: activationStatus,
      ...(activationStatus === 'warn' ? { category: 'operational' as const } : {}),
      detail: projection.activation,
    },
    {
      file: `trust://${host}/approval-primitive`,
      status: 'info',
      detail: projection.approvalPrimitive,
    },
    {
      file: `trust://${host}/reviewer-transport`,
      status: 'info',
      detail: projection.reviewerTransport,
    },
    {
      file: `trust://${host}/hook-semantics`,
      status: 'info',
      detail: projection.hookSemantics,
    },
  ];

  for (const receiptField of projection.receiptPreservation) {
    checks.push({
      file: `trust://${host}/receipt-preservation`,
      status: 'info',
      detail: receiptField,
    });
  }

  if (host === 'codex') {
    const codexStatus = codexInstallStatus(scope);
    const marketplaceStatus = codexMarketplaceDoctorStatus(codexStatus);
    checks.push({
      file: resolveCodexMarketplacePath(scope),
      status: marketplaceStatus,
      ...(marketplaceStatus === 'warn' ? { category: 'operational' as const } : {}),
      detail: `Codex marketplace registration: ${codexStatus}; native load NOT_VERIFIED_NATIVE_LOAD`,
    });
  }

  return checks;
}

function codexMarketplaceDoctorStatus(
  status: ReturnType<typeof codexInstallStatus>,
): DoctorCheck['status'] {
  if (status === 'INSTALLED_AND_REGISTERED') return 'warn';
  if (status === 'MARKETPLACE_UNREADABLE' || status === 'MARKETPLACE_MALFORMED') return 'error';
  return 'missing';
}

function hostActivationStatus(
  host: HostId,
  scope: InstallScope,
  target: string,
): DoctorCheck['status'] {
  if (host === 'opencode') return 'warn';
  if (host === 'claude-code') {
    return existsSync(join(target, 'flowguard-plugin', '.claude-plugin', 'plugin.json'))
      ? 'warn'
      : 'missing';
  }
  return codexMarketplaceDoctorStatus(codexInstallStatus(scope));
}
