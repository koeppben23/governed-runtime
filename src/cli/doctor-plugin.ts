/**
 * @module cli/doctor-plugin
 * @description Plugin activation check for the doctor command.
 *
 * Extracted from doctor-command.ts to keep the module under the 650 LOC
 * threshold. Verifies the FlowGuard audit plugin file exists and
 * @flowguard/core is ESM-importable.
 *
 * @version v1
 */

import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildInstallCommand,
  runningInstallerSourceNote,
  usesRunningInstallerPlaceholder,
} from './install-recovery-command.js';
import type { DoctorCheck, InstallPlatform, InstallScope } from './install-types.js';
import { PLUGIN_RELATIVE_PATH } from './templates.js';

export async function checkPluginActivation(
  target: string,
  context: { readonly host: InstallPlatform; readonly scope: InstallScope },
): Promise<DoctorCheck[]> {
  const checks: DoctorCheck[] = [];
  const pluginFile = join(target, PLUGIN_RELATIVE_PATH);

  if (!existsSync(pluginFile)) {
    const install = buildInstallCommand(context);
    const note = usesRunningInstallerPlaceholder(context) ? ` ${runningInstallerSourceNote()}` : '';
    checks.push({
      file: pluginFile,
      status: 'missing',
      readiness: 'native-load',
      detail: `Plugin file not installed — run ${install ?? 'the install command with the same host and scope'}.${note}`,
    });
    return checks;
  }

  try {
    execSync(`node --input-type=module -e "import('@flowguard/core/integration/plugin')"`, {
      cwd: target,
      stdio: 'pipe',
      timeout: 10_000,
    });
    checks.push({
      file: pluginFile,
      status: 'ok',
      readiness: 'native-load',
      detail:
        'Plugin package importable; native runtime load and governance activation NOT_VERIFIED',
    });
  } catch {
    checks.push({
      file: pluginFile,
      status: 'error',
      readiness: 'native-load',
      detail:
        'Plugin package not importable — verify @flowguard/core is installed and dependencies are present',
    });
  }

  return checks;
}
