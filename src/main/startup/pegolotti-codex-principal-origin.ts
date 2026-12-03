import { createHash } from 'node:crypto'
import { agentSessionLeaseAdmitsWriter } from '../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import type { Bot } from '../../shared/bot-types'
import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import type {
  CodexStructuredDynamicToolCall,
  CodexStructuredDynamicToolOrigin
} from '../codex/structured/tools/codex-structured-dynamic-tool'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { OrchestrationSessionCaller } from '../runtime/orchestration/addressing/orchestration-caller-identity'
import { resolveOrcaSessionParty } from '../runtime/orchestration/addressing/orchestration-party'
import { readActingSessionRecord } from '../runtime/rpc/orchestration/callers/orchestration-session-caller'
import { mainProcessState as state } from './main-process-state'

type PrincipalToolOrigin = {
  profileId: string
  principal: () => Bot | null
  call: (call: CodexStructuredDynamicToolCall) => {
    isCurrent: () => boolean
    requestId: string
    caller: () => Promise<OrchestrationSessionCaller | null>
  }
}

export function pegolottiPrincipalToolOrigin(
  runtime: OrcaRuntimeService,
  origin: CodexStructuredDynamicToolOrigin
): PrincipalToolOrigin | undefined {
  const profile = state.activeOrcaProfile
  const profileId = profile?.profile.id
  const isCurrentProfile = () => state.runtime === runtime && state.activeOrcaProfile === profile
  const principal = () => botOfHomeWorkspace(runtime.bots.list(), origin.workspaceId)
  const original = principal()
  if (
    !profileId ||
    !isCurrentProfile() ||
    original?.pegolottiManagedRole !== 'main-assistant' ||
    original.agent !== 'codex' ||
    original.paused
  ) {
    return undefined
  }

  return {
    profileId,
    principal,
    call(call: CodexStructuredDynamicToolCall) {
      const host = getStructuredAgentSessionHost()
      const isCurrent = () => {
        const current = host?.deps.store.getRecord(origin.sessionId)
        const assistant = principal()
        return (
          isCurrentProfile() &&
          !call.signal.aborted &&
          call.sessionId === origin.sessionId &&
          call.workspaceId === origin.workspaceId &&
          call.fence === origin.fence &&
          assistant?.id === original.id &&
          assistant.agent === 'codex' &&
          assistant.pegolottiManagedRole === 'main-assistant' &&
          !assistant.paused &&
          host === getStructuredAgentSessionHost() &&
          current?.provider === 'codex' &&
          isNativeLocalLocation(current.location) &&
          current.location.workspaceId === origin.workspaceId &&
          current.lease.runtimeFence === origin.fence &&
          agentSessionLeaseAdmitsWriter(current.lease)
        )
      }
      return {
        isCurrent,
        requestId: createHash('sha256')
          .update(JSON.stringify([call.threadId, call.turnId, call.callId]))
          .digest('hex'),
        async caller() {
          const { record, sessionId } = await readActingSessionRecord(
            runtime,
            origin.sessionId,
            'orchestration.dispatch'
          )
          if (
            !isCurrent() ||
            record.location.workspaceId !== origin.workspaceId ||
            record.lease.runtimeFence !== origin.fence ||
            !agentSessionLeaseAdmitsWriter(record.lease)
          ) {
            return null
          }
          return {
            ...resolveOrcaSessionParty(sessionId, runtime.getOrchestrationDb()),
            sessionId,
            workspaceId: record.location.workspaceId
          }
        }
      }
    }
  }
}
