import { agentSessionLeaseAdmitsWriter } from '../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import type {
  CodexStructuredDynamicToolCall,
  CodexStructuredDynamicToolOrigin
} from '../codex/structured/tools/codex-structured-dynamic-tool'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  connectorStorageRevision,
  readRegisteredPegolottiConnectorCoordinators
} from '../pegolotti/database-worker/connector-storage-client'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { PegolottiMaintenanceCoordinator } from '../pegolotti/incident-orchestration'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readActingSessionRecord } from '../runtime/rpc/orchestration/callers/orchestration-session-caller'
import { mainProcessState as state } from './main-process-state'
import { pegolottiConnectorDirectoryForProfile } from './pegolotti-connector-activation'

export async function pegolottiCodexMaintenanceOrigin(
  runtime: OrcaRuntimeService,
  getLogs: () => PegolottiLogStore,
  origin: CodexStructuredDynamicToolOrigin
) {
  const profile = state.activeOrcaProfile
  if (!profile || state.runtime !== runtime) {
    return
  }
  const profileId = profile.profile.id
  const host = getStructuredAgentSessionHost()
  const record = host?.deps.store.getRecord(origin.sessionId)
  if (
    record?.provider !== 'codex' ||
    !isNativeLocalLocation(record.location) ||
    !['git-worktree', 'folder'].includes(record.location.workspaceKind) ||
    record.location.workspaceId !== origin.workspaceId
  ) {
    return
  }
  const logs = getLogs()
  const directory = pegolottiConnectorDirectoryForProfile(profileId)
  const connectorRevision = connectorStorageRevision(directory)
  const maintenanceRevision = logs.coordinatorRevision
  const own = (candidate: PegolottiMaintenanceCoordinator | null) =>
    candidate?.sessionId === origin.sessionId &&
    candidate.workspaceId === origin.workspaceId &&
    record.location.workspaceKind ===
      (candidate.connectorMode === 'native' ? 'folder' : 'git-worktree')
      ? candidate
      : null
  const connector =
    (await readRegisteredPegolottiConnectorCoordinators(directory))
      .map(own)
      .find((candidate) => candidate !== null) ?? null
  const coordinator = connector ?? own((await logs.maintenance()).coordinator)
  const sourceIsCurrent = () =>
    connector
      ? connectorStorageRevision(directory) === connectorRevision
      : logs.coordinatorRevision === maintenanceRevision
  if (
    !coordinator ||
    !sourceIsCurrent() ||
    state.runtime !== runtime ||
    state.activeOrcaProfile !== profile ||
    host !== getStructuredAgentSessionHost()
  ) {
    return
  }
  return {
    profileId,
    role: connector ? ('connectors' as const) : ('maintenance' as const),
    call(call: CodexStructuredDynamicToolCall) {
      const isCurrent = (): boolean => {
        if (
          call.signal.aborted ||
          call.sessionId !== origin.sessionId ||
          call.workspaceId !== origin.workspaceId ||
          call.fence !== origin.fence ||
          state.runtime !== runtime ||
          state.activeOrcaProfile !== profile ||
          host !== getStructuredAgentSessionHost()
        ) {
          return false
        }
        const current = host?.deps.store.getRecord(origin.sessionId)
        return Boolean(
          current?.provider === 'codex' &&
          isNativeLocalLocation(current.location) &&
          current.location.workspaceKind ===
            (coordinator.connectorMode === 'native' ? 'folder' : 'git-worktree') &&
          current.location.workspaceId === origin.workspaceId &&
          current.lease.runtimeFence === origin.fence &&
          agentSessionLeaseAdmitsWriter(current.lease) &&
          sourceIsCurrent()
        )
      }
      return {
        isCurrent,
        async caller() {
          const acting = await readActingSessionRecord(
            runtime,
            origin.sessionId,
            'orchestration.dispatch'
          )
          return (
            isCurrent() &&
            acting.record.location.workspaceId === origin.workspaceId &&
            acting.record.lease.runtimeFence === origin.fence &&
            agentSessionLeaseAdmitsWriter(acting.record.lease)
          )
        }
      }
    }
  }
}
