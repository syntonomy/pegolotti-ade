import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { OrchestrationSessionCaller } from '../runtime/orchestration/addressing/orchestration-caller-identity'
import { resolveOrcaSessionParty } from '../runtime/orchestration/addressing/orchestration-party'
import { createBoundRun } from '../runtime/rpc/methods/orchestration/runs/runs'
import { readActingSessionRecord } from '../runtime/rpc/orchestration/callers/orchestration-session-caller'

type MaintenanceChat = {
  sessionId: string
  workspaceId: string
  connectorSource?: { repoId: string; baseCommit: string }
  connectorMode?: 'native'
}

export type PegolottiMaintenanceCoordinator = MaintenanceChat & { runId: string }

export const maintenanceWorkspaceKind = (chat: Pick<MaintenanceChat, 'connectorMode'>) =>
  chat.connectorMode === 'native' ? 'folder' : 'git-worktree'
export const pegolottiMaintenanceObjective = (chat: MaintenanceChat) =>
  chat.connectorSource || chat.connectorMode === 'native'
    ? 'Création des connecteurs Pegolotti'
    : 'Maintenance de Pegolotti ADE'

export async function requireMaintenanceChat(
  runtime: OrcaRuntimeService,
  chat: MaintenanceChat
): Promise<OrchestrationSessionCaller> {
  const { sessionId, record } = await readActingSessionRecord(
    runtime,
    chat.sessionId,
    'orchestration.taskCreate'
  )
  if (
    record.provider !== 'codex' ||
    record.location.workspaceId !== chat.workspaceId ||
    record.location.workspaceKind !== maintenanceWorkspaceKind(chat)
  ) {
    throw new Error('Choisis une conversation Codex locale dans l’espace Git de maintenance.')
  }
  const caller = resolveOrcaSessionParty(sessionId, runtime.getOrchestrationDb())
  if (caller.terminalHandle !== null) {
    throw new Error('Choisis une conversation de coordination pour la maintenance.')
  }
  return { ...caller, sessionId, workspaceId: chat.workspaceId }
}

export async function provisionPegolottiMaintenanceCoordinator<T extends MaintenanceChat>(
  runtime: OrcaRuntimeService,
  chat: T,
  assertCurrent = () => {}
): Promise<T & { runId: string }> {
  const worktree =
    chat.connectorMode === 'native'
      ? await runtime.showManagedTerminalWorkspace(`id:${chat.workspaceId}`)
      : await runtime.showManagedWorktree(`id:${chat.workspaceId}`, LOCAL_EXECUTION_HOST_ID)
  if (worktree.id !== chat.workspaceId || worktree.isArchived) {
    throw new Error('L’espace Git de maintenance est introuvable.')
  }
  const caller = await requireMaintenanceChat(runtime, chat)
  assertCurrent()
  const db = runtime.getOrchestrationDb()
  const current = db.getCurrentRunForCoordinator(caller)
  if (current && current.objective !== pegolottiMaintenanceObjective(chat)) {
    throw new Error('Choisis une conversation dédiée à la maintenance de Pegolotti.')
  }
  const run =
    current ?? createBoundRun(runtime, caller, caller.address, pegolottiMaintenanceObjective(chat))
  return { ...chat, runId: run.id }
}
