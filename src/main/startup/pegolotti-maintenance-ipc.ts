import { withPegolottiDatabaseAuthority } from '../pegolotti/database-worker/pegolotti-database-authority'
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { lstat, readFile, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { z } from 'zod'
import {
  isNativeLocalLocation,
  LOCAL_EXECUTION_HOST_ID
} from '../../shared/execution-host/execution-host'
import type { PegolottiMaintenanceConversation } from '../../shared/pegolotti-logs'
import type { PegolottiMaintenanceInspection } from '../../shared/pegolotti-maintenance-validation'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { provisionPegolottiMaintenanceCoordinator } from '../pegolotti/incident-orchestration'
import { PegolottiCandidateValidation } from '../pegolotti/maintenance-candidate-validation'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import { refreshPegolottiConnectorActivation } from './pegolotti-connector-activation'
import { registerPegolottiConnectorRequestIpc } from './pegolotti-connector-request-ipc'
import { registerPegolottiConnectorRequestsIpc } from './pegolotti-connector-requests-ipc'
import { publishPegolottiLogs, resumePegolottiIncidentTasks } from './pegolotti-incident-dispatch'
import { registerPegolottiMaintenanceReleaseIpc } from './pegolotti-maintenance-release-ipc'
import { registerPegolottiOrchestratedWorkIpc } from './pegolotti-orchestrated-work-ipc'
import {
  inspectPegolottiMaintenanceTask,
  openPegolottiMaintenanceTask,
  pegolottiMaintenanceContext,
  runPegolottiMaintenanceTask
} from './pegolotti-maintenance-operations'

const selection = z.object({
  sessionId: z.string().min(1).max(128),
  workspaceId: z.string().min(1).max(4096),
  automatic: z.boolean()
})

async function pegolottiWorktree(
  runtime: OrcaRuntimeService,
  workspaceId: string
): Promise<string | null> {
  try {
    const checkout = await runtime.showManagedWorktree(`id:${workspaceId}`, LOCAL_EXECUTION_HOST_ID)
    if (checkout.id !== workspaceId || checkout.isArchived) {
      return null
    }
    const root = await realpath(checkout.path)
    const candidate = await realpath(join(root, 'resources', 'pegolotti', 'product.json'))
    const scopedPath = relative(root, candidate)
    if (
      !scopedPath ||
      isAbsolute(scopedPath) ||
      scopedPath === '..' ||
      scopedPath.startsWith(`..${sep}`)
    ) {
      return null
    }
    const manifest = await lstat(candidate)
    if (!manifest.isFile() || manifest.size > 8192) {
      return null
    }
    const product: unknown = JSON.parse(await readFile(candidate, 'utf8'))
    return z.object({ appId: z.literal('com.pegolotti.ade') }).safeParse(product).success
      ? checkout.displayName
      : null
  } catch {
    return null
  }
}

async function maintenanceConversations(
  runtime: OrcaRuntimeService
): Promise<PegolottiMaintenanceConversation[]> {
  await runtime.ensureStructuredAgentSessionHost()
  const records = getStructuredAgentSessionHost()?.deps.store.listRecords() ?? []
  const names = new Map<string, string | null>()
  const options: PegolottiMaintenanceConversation[] = []
  for (const record of records.toSorted((a, b) => b.updatedAt - a.updatedAt)) {
    const { location, sessionId, conversationName } = record
    if (
      record.provider !== 'codex' ||
      !isNativeLocalLocation(location) ||
      location.workspaceKind !== 'git-worktree'
    ) {
      continue
    }
    if (!names.has(location.workspaceId)) {
      if (names.size >= 20) {
        break
      }
      names.set(location.workspaceId, await pegolottiWorktree(runtime, location.workspaceId))
    }
    const name = names.get(location.workspaceId)
    if (name) {
      options.push({
        sessionId,
        workspaceId: location.workspaceId,
        label: `${name} · ${conversationName ?? 'Conversation Codex'}`
      })
      if (options.length === 20) {
        break
      }
    }
  }
  return options
}

export function registerPegolottiMaintenanceIpc(
  requireMainWindow: (event: IpcMainInvokeEvent) => void,
  getLogs: () => PegolottiLogStore
): void {
  const validator = new PegolottiCandidateValidation()
  const requireRuntime = () => {
    if (!state.runtime) {
      throw new Error('Le moteur de tâches est en cours de démarrage.')
    }
    return state.runtime
  }
  const requireExpert = (event: IpcMainInvokeEvent): void => {
    requireMainWindow(event)
    if (state.store?.getSettings().pegolottiExpertMode !== true) {
      throw new Error('La coordination de maintenance se configure en mode Expert.')
    }
  }
  const access = (event: IpcMainInvokeEvent, expert: boolean) => {
    const runtime = requireRuntime()
    const profile = state.activeOrcaProfile
    if (!profile) {
      throw new Error('Le profil local est en cours de démarrage.')
    }
    const assertCurrent = () => {
      if (expert) {
        requireExpert(event)
      } else {
        requireMainWindow(event)
      }
      if (state.runtime !== runtime || state.activeOrcaProfile !== profile) {
        throw new Error('Le profil a changé pendant cette opération.')
      }
    }
    assertCurrent()
    return { runtime, profileId: profile.profile.id, assertCurrent }
  }
  ipcMain.handle('pegolotti:maintenanceSettings', async (event) => {
    const { assertCurrent } = access(event, false)
    const result = await withPegolottiDatabaseAuthority(assertCurrent, () =>
      getLogs().maintenance()
    )
    assertCurrent()
    return result
  })
  registerPegolottiConnectorRequestIpc(requireMainWindow, requireRuntime, getLogs)
  registerPegolottiConnectorRequestsIpc(requireMainWindow, getLogs)
  registerPegolottiOrchestratedWorkIpc(requireMainWindow, getLogs)
  ipcMain.handle('pegolotti:maintenanceConversations', async (event) => {
    const { runtime, assertCurrent } = access(event, true)
    const result = await maintenanceConversations(runtime)
    assertCurrent()
    return result
  })
  ipcMain.handle('pegolotti:setupMaintenance', async (event, input: unknown) => {
    const { runtime, profileId, assertCurrent } = access(event, true)
    const { sessionId, workspaceId, automatic } = selection.parse(input)
    const logs = getLogs()
    let revision = logs.coordinatorRevision
    let saving = false
    const assertSelectionCurrent = () => {
      assertCurrent()
      if (logs.coordinatorRevision !== revision + (saving ? 1 : 0)) {
        throw new Error('La coordination de maintenance a changé.')
      }
    }
    if (!(await pegolottiWorktree(runtime, workspaceId))) {
      throw new Error('Choisis une conversation dans un espace Git dédié à Pegolotti.')
    }
    assertSelectionCurrent()
    const coordinator = await provisionPegolottiMaintenanceCoordinator(
      runtime,
      {
        sessionId,
        workspaceId
      },
      assertSelectionCurrent
    )
    assertSelectionCurrent()
    const previous = await logs.maintenance()
    assertSelectionCurrent()
    const keepOpeningDate =
      previous.coordinator?.runId === coordinator.runId && previous.automaticSince
    saving = true
    try {
      await withPegolottiDatabaseAuthority(assertSelectionCurrent, () =>
        logs.saveMaintenance(
          coordinator,
          automatic ? keepOpeningDate || new Date().toISOString() : null
        )
      )
    } finally {
      saving = false
    }
    assertCurrent()
    if (logs.coordinatorRevision !== revision + 2) {
      throw new Error('La coordination de maintenance a changé.')
    }
    revision += 2
    refreshPegolottiConnectorActivation()
    publishPegolottiLogs(profileId)
    if (automatic) {
      resumePegolottiIncidentTasks(profileId, logs)
    }
    const result = await withPegolottiDatabaseAuthority(assertSelectionCurrent, () =>
      logs.maintenance()
    )
    assertSelectionCurrent()
    return result
  })
  const incidentContext = async (event: IpcMainInvokeEvent, id: unknown, expert = false) => {
    const { runtime, profileId, assertCurrent } = access(event, expert)
    return pegolottiMaintenanceContext(runtime, profileId, getLogs(), id, () => {
      try {
        assertCurrent()
        return true
      } catch {
        return false
      }
    })
  }
  ipcMain.handle('pegolotti:openMaintenanceTask', async (event, id: unknown) =>
    openPegolottiMaintenanceTask(await incidentContext(event, id))
  )
  ipcMain.handle('pegolotti:startMaintenanceWorker', async (event, id: unknown) => {
    const context = await incidentContext(event, id)
    return runPegolottiMaintenanceTask(
      context.business ? context : await incidentContext(event, id, true)
    )
  })
  ipcMain.handle(
    'pegolotti:inspectMaintenanceCandidate',
    async (event, id: unknown): Promise<PegolottiMaintenanceInspection> =>
      inspectPegolottiMaintenanceTask(await incidentContext(event, id, true), validator)
  )
  registerPegolottiMaintenanceReleaseIpc(
    requireExpert,
    (event, id) => incidentContext(event, id, true),
    requireRuntime,
    validator,
    requireMainWindow,
    getLogs
  )
}
