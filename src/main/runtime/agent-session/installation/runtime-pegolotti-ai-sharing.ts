import { basename } from 'node:path'
import type { PegolottiAiSharingScope } from '../../../../shared/pegolotti-ai-sharing'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { isStructuredAgentId } from '../../../../shared/agent-session/lifecycle/provider-handles/agent-session-provider-handle-encoding'
import type { AgentSessionAccountHome } from '../../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import type { AgentSessionRecord } from '../../../../shared/agent-session/lifecycle/agent-session-record'
import type { AgentSessionSharingContext } from '../../../native-chat/agent-session-wire/providers/structured-agent-session-sharing-guard'
import type { RuntimeStore } from '../../construction/runtime-store-contract'
import { createPegolottiAiSharingPolicy } from '../../../pegolotti/ai-sharing-authorization'
import { structuredAgentConfiguredArgs } from '../../../native-chat/agent-launch/structured-agent-configured-args'

export function runtimePegolottiAiSharingPolicy(store: RuntimeStore) {
  return createPegolottiAiSharingPolicy({
    isRequired: () => store.isPegolottiDesktopProfile?.() === true,
    profileId: () => {
      const directory = store.getProfileStorageDirectory?.()
      return directory ? basename(directory) : null
    },
    getSettings: () => store.getSettings(),
    subscribe: (changed) => store.onSettingsChanged?.(changed) ?? (() => {})
  })
}

export async function resolveRuntimePegolottiAiSharingContext(
  scope: PegolottiAiSharingScope,
  ports: {
    store: RuntimeStore
    readRecord: (sessionId: string) => Promise<AgentSessionRecord | null>
    resolveEnvironment: (agent: string) => Promise<Record<string, string>>
    resolveAccountHome: (agent: string) => Promise<AgentSessionAccountHome>
    resolveLaunchAccountHome: (
      record: AgentSessionRecord
    ) => Promise<AgentSessionAccountHome | null>
    resolveWorkspacePath: (workspaceId: string) => Promise<string>
  }
): Promise<AgentSessionSharingContext> {
  const record = scope.sessionId ? await ports.readRecord(scope.sessionId) : undefined
  const refused: AgentSessionSharingContext = {
    agent: scope.agent,
    hostId: scope.hostId,
    sessionId: scope.sessionId,
    ...(record ? { record } : {})
  }
  if (
    !isStructuredAgentId(scope.agent) ||
    (scope.sessionId && !record && !scope.workspaceId) ||
    (record && record.provider !== scope.agent) ||
    (scope.hostId && scope.hostId !== LOCAL_EXECUTION_HOST_ID) ||
    record?.location.wslDistro ||
    (record && record.location.executionHostId !== LOCAL_EXECUTION_HOST_ID)
  ) {
    return refused
  }
  const workspaceId = record?.location.workspaceId ?? scope.workspaceId
  const launchDirectory =
    record?.launchDirectory ??
    (workspaceId ? await ports.resolveWorkspacePath(workspaceId) : undefined)
  if (!launchDirectory) {
    return refused
  }
  return {
    ...refused,
    launchDirectory,
    accountHome: record
      ? ((await ports.resolveLaunchAccountHome(record)) ?? record.accountHome)
      : await ports.resolveAccountHome(scope.agent),
    options: record?.options,
    launchArgs:
      record?.launchArgs ?? structuredAgentConfiguredArgs(scope.agent, ports.store.getSettings()),
    launchEnv: await ports.resolveEnvironment(scope.agent)
  }
}
