import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { localInteractiveTerminalAvailable } from '../../../../../../shared/terminal/runtime-policy/local-interactive-terminal'
import { buildNewTabAgentMenuRows } from '../../../../../../shared/agent-launch/picker/agent-launch-picker-rows'
import { agentPickerEntriesFromRows } from '../../../../../../shared/agent-launch/picker/agent-launch-picker'

export function usesLocalNativeAgentMenu(executionHostId: string | undefined): boolean {
  return executionHostId === 'local' && !localInteractiveTerminalAvailable
}

export function buildAgentMenuRowsOnHost(
  executionHostId: ExecutionHostId | undefined,
  input: Parameters<typeof buildNewTabAgentMenuRows>[0]
) {
  const nativeOnly = usesLocalNativeAgentMenu(executionHostId)
  return buildNewTabAgentMenuRows({
    ...input,
    settings: nativeOnly
      ? {
          ...input.settings,
          nativeChatProviders: { ...input.settings?.nativeChatProviders, codex: true }
        }
      : input.settings
  })
    .filter((row) => !nativeOnly || row.kind === 'chat' || row.kind === 'chat-unavailable')
    .map((row) => ({ ...row, executionHostId }))
}

export function agentPickerEntriesOnHost(
  executionHostId: string,
  ...args: Parameters<typeof agentPickerEntriesFromRows>
) {
  const [rows, detected, ...defaults] = args
  return agentPickerEntriesFromRows(
    rows,
    usesLocalNativeAgentMenu(executionHostId) ? [] : detected,
    ...defaults
  )
}
