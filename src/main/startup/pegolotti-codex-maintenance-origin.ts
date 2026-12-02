import { agentSessionLeaseAdmitsWriter } from '../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import type {
  CodexStructuredDynamicToolCall,
  CodexStructuredDynamicToolOrigin
} from '../codex/structured/tools/codex-structured-dynamic-tool'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { readPegolottiConnectorCoordinator } from '../pegolotti/connector-authoring-registration'
import { samePegolottiCoordinator } from '../pegolotti/orchestrated-work'
import type { PegolottiLogStore } from '../pegolotti/pegolotti-logs'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readActingSessionRecord } from '../runtime/rpc/orchestration/callers/orchestration-session-caller'
import { mainProcessState as state } from './main-process-state'
import { pegolottiConnectorDirectoryForProfile } from './pegolotti-connector-activation'

export function pegolottiCodexMaintenanceOrigin(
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
    record.location.workspaceKind !== 'git-worktree' ||
    record.location.workspaceId !== origin.workspaceId
  ) {
    return
  }
  const readConnector = () =>
    readPegolottiConnectorCoordinator(pegolottiConnectorDirectoryForProfile(profileId))
  const readMaintenance = () => getLogs().maintenance().coordinator
  const own = (candidate: ReturnType<typeof readMaintenance>) =>
    candidate?.sessionId === origin.sessionId && candidate.workspaceId === origin.workspaceId
      ? candidate
      : null
  const connector = own(readConnector())
  const reader = connector ? readConnector : readMaintenance
  const coordinator = connector ?? own(readMaintenance())
  if (!coordinator) {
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
          current?.location.workspaceId === origin.workspaceId &&
          current.lease.runtimeFence === origin.fence &&
          agentSessionLeaseAdmitsWriter(current.lease) &&
          samePegolottiCoordinator(coordinator, reader())
        )
      }
      return {
        isCurrent,
        async caller() {
          await readActingSessionRecord(runtime, origin.sessionId, 'orchestration.dispatch')
          return isCurrent()
        }
      }
    }
  }
}
