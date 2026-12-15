import { compareAppVersions } from '../../../../shared/app-lifecycle/identity/app-version'
import type { AgentSessionToolLimits } from '../../../runtime/agent-session/launch/agent-session-tool-limits'

/** The first Codex whose `[agents]` has `enabled`; older ones read it as a role and refuse the config. */
export const CODEX_AGENTS_ENABLED_MINIMUM_VERSION = '0.145.0'

/** The thread config that removes the withheld tools from Codex, on a new or resumed thread. */
export function codexToolLimitsThreadConfig(
  limits: AgentSessionToolLimits | null
): Record<string, false> {
  return {
    ...(limits?.shell ? { 'features.shell_tool': false, 'features.unified_exec': false } : {}),
    ...(limits?.subagents ? { 'features.multi_agent': false } : {})
  }
}

/** Multi-agent v2 ignores `features.multi_agent`: also turn `agents.enabled` off where the launched
 *  Codex is known to accept it. */
export function codexSubagentsOffForRelease(
  threadConfig: Record<string, unknown> | undefined,
  version: string | null
): Record<string, unknown> | undefined {
  return threadConfig?.['features.multi_agent'] === false &&
    version !== null &&
    compareAppVersions(version, CODEX_AGENTS_ENABLED_MINIMUM_VERSION) >= 0
    ? { ...threadConfig, 'agents.enabled': false }
    : threadConfig
}
