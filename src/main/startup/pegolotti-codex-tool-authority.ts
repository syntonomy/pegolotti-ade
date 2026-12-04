import { isNativeLocalLocation } from '../../shared/execution-host/execution-host'
import { agentSessionLeaseAdmitsWriter } from '../../shared/agent-session/lifecycle/leases/agent-session-lease-adjudication'
import type {
  CodexStructuredDynamicTool,
  CodexStructuredDynamicToolOrigin
} from '../codex/structured/tools/codex-structured-dynamic-tool'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import {
  withoutPegolottiDatabaseAuthority,
  withPegolottiDatabaseAuthority
} from '../pegolotti/database-worker/pegolotti-database-authority'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'

export function guardPegolottiCodexTool(
  tool: CodexStructuredDynamicTool,
  origin: CodexStructuredDynamicToolOrigin,
  runtime: OrcaRuntimeService
): CodexStructuredDynamicTool {
  const profile = state.activeOrcaProfile
  return {
    descriptor: tool.descriptor,
    async invoke(call) {
      const assertCurrent = (): void => {
        call.signal.throwIfAborted()
        const record = getStructuredAgentSessionHost()?.deps.store.getRecord(origin.sessionId)
        if (
          !profile ||
          state.runtime !== runtime ||
          state.activeOrcaProfile !== profile ||
          call.sessionId !== origin.sessionId ||
          call.workspaceId !== origin.workspaceId ||
          call.fence !== origin.fence ||
          record?.provider !== 'codex' ||
          !isNativeLocalLocation(record.location) ||
          record.location.workspaceId !== origin.workspaceId ||
          record.lease.runtimeFence !== origin.fence ||
          !agentSessionLeaseAdmitsWriter(record.lease)
        ) {
          throw new Error('Cette conversation ou son autorisation a changé.')
        }
      }
      assertCurrent()
      // Provider callbacks may outlive the delegating call whose async context created them.
      const result = await withoutPegolottiDatabaseAuthority(() =>
        withPegolottiDatabaseAuthority(assertCurrent, () => tool.invoke(call))
      )
      assertCurrent()
      return result
    }
  }
}
