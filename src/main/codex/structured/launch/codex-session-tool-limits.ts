import type { AgentSessionToolLimits } from '../../../runtime/agent-session/launch/agent-session-tool-limits'

/** The thread config that removes the withheld tools from Codex, on a new or resumed thread. */
export function codexToolLimitsThreadConfig(
  limits: AgentSessionToolLimits | null
): Record<string, false> {
  return {
    ...(limits?.shell ? { 'features.shell_tool': false, 'features.unified_exec': false } : {}),
    ...(limits?.subagents ? { 'features.multi_agent': false } : {})
  }
}
