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
import type { PegolottiLogStore } from '../pegolotti/pegolotti-logs'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { mainProcessState as state } from './main-process-state'
import { refreshPegolottiConnectorActivation } from './pegolotti-connector-activation'
import { registerPegolottiConnectorRequestIpc } from './pegolotti-connector-request-ipc'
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
  ipcMain.handle('pegolotti:maintenanceSettings', (event) => {
    requireMainWindow(event)
    return getLogs().maintenance()
  })
  registerPegolottiConnectorRequestIpc(requireMainWindow, requireRuntime, getLogs)
  registerPegolottiOrchestratedWorkIpc(requireMainWindow, getLogs)
  ipcMain.handle('pegolotti:maintenanceConversations', (event) => {
    requireExpert(event)
    return maintenanceConversations(requireRuntime())
  })
  ipcMain.handle('pegolotti:setupMaintenance', async (event, input: unknown) => {
    requireExpert(event)
    const { sessionId, workspaceId, automatic } = selection.parse(input)
    const profileId = state.activeOrcaProfile?.profile.id
    const runtime = requireRuntime()
    const logs = getLogs()
    if (!profileId || !(await pegolottiWorktree(runtime, workspaceId))) {
      throw new Error('Choisis une conversation dans un espace Git dédié à Pegolotti.')
    }
    const coordinator = await provisionPegolottiMaintenanceCoordinator(runtime, {
      sessionId,
      workspaceId
    })
    if (state.activeOrcaProfile?.profile.id !== profileId || state.runtime !== runtime) {
      throw new Error('Le profil a changé pendant la configuration.')
    }
    const previous = logs.maintenance()
    const keepOpeningDate =
      previous.coordinator?.runId === coordinator.runId && previous.automaticSince
    logs.saveMaintenance(
      coordinator,
      automatic ? keepOpeningDate || new Date().toISOString() : null
    )
    refreshPegolottiConnectorActivation()
    publishPegolottiLogs(profileId)
    if (automatic) {
      resumePegolottiIncidentTasks(profileId, logs)
    }
    return logs.maintenance()
  })
  const incidentContext = (event: IpcMainInvokeEvent, id: unknown) => {
    requireMainWindow(event)
    const profileId = state.activeOrcaProfile?.profile.id
    if (!profileId) {
      throw new Error('L’incident ou la coordination de maintenance est indisponible.')
    }
    return pegolottiMaintenanceContext(requireRuntime(), profileId, getLogs(), id)
  }
  ipcMain.handle('pegolotti:openMaintenanceTask', (event, id: unknown) =>
    openPegolottiMaintenanceTask(incidentContext(event, id))
  )
  ipcMain.handle('pegolotti:startMaintenanceWorker', (event, id: unknown) => {
    requireExpert(event)
    return runPegolottiMaintenanceTask(incidentContext(event, id))
  })
  ipcMain.handle(
    'pegolotti:inspectMaintenanceCandidate',
    async (event, id: unknown): Promise<PegolottiMaintenanceInspection> => {
      requireExpert(event)
      return inspectPegolottiMaintenanceTask(incidentContext(event, id), validator)
    }
  )
  registerPegolottiMaintenanceReleaseIpc(
    requireExpert,
    incidentContext,
    requireRuntime,
    validator,
    requireMainWindow,
    getLogs
  )
}
