import { realpath } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import {
  PEGOLOTTI_MISSION_HISTORY_STATES,
  PEGOLOTTI_MISSION_OBJECTIVE_MAX,
  PEGOLOTTI_MISSION_TITLE_MAX
} from '../../shared/pegolotti-missions'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import { readPegolottiMissionHistory } from '../pegolotti/mission-history'
import { createMission, missionFromWorkspace, missionWorkspaces } from '../pegolotti/missions'
import { mainProcessState as state } from './main-process-state'
import {
  pegolottiConnectorDirectoryForProfile,
  readPegolottiConnectorCoordinators
} from './pegolotti-connector-activation'
import { readConnectorDeliveryOutcomes } from '../pegolotti/connector-delivery-outcomes'
import { currentPegolottiLogs } from './pegolotti-profile-logs'

const missionInput = z.object({
  title: z.string().trim().min(1).max(PEGOLOTTI_MISSION_TITLE_MAX),
  objective: z.string().trim().max(PEGOLOTTI_MISSION_OBJECTIVE_MAX).optional()
})

const historyQuery = z.object({
  profileId: z.string().min(1).max(128),
  ownerId: z.string().min(1).max(256).optional(),
  state: z.enum(PEGOLOTTI_MISSION_HISTORY_STATES).optional(),
  days: z.union([z.literal(1), z.literal(7), z.literal(30)]).optional(),
  search: z.string().trim().max(100).optional(),
  before: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional()
})

function activeMissions(event: IpcMainInvokeEvent) {
  if (
    state.mainWindow?.webContents !== event.sender ||
    event.senderFrame !== event.sender.mainFrame
  ) {
    throw new Error('Cette action doit provenir de la fenêtre principale.')
  }
  const profileId = state.activeOrcaProfile?.profile.id
  const { runtime, store } = state
  if (!profileId || !runtime || !store) {
    throw new Error('Le profil Pegolotti est en cours de démarrage.')
  }
  return {
    profileId,
    runtime,
    store,
    directory: join(getOrcaProfileDirectory(profileId), 'pegolotti-ade', 'missions'),
    assertCurrentProfile: () => {
      if (
        state.activeOrcaProfile?.profile.id !== profileId ||
        state.runtime !== runtime ||
        state.store !== store
      ) {
        throw new Error('Le profil Pegolotti a changé pendant cette action.')
      }
    }
  }
}

export function registerPegolottiMissionsIpc(): void {
  ipcMain.handle('pegolotti:listMissions', (event) => {
    const { runtime, directory } = activeMissions(event)
    return missionWorkspaces(runtime, directory).map(missionFromWorkspace)
  })
  ipcMain.handle('pegolotti:missionHistory', async (event, input: unknown) => {
    const { profileId, runtime, directory, assertCurrentProfile } = activeMissions(event)
    const query = historyQuery.parse(input)
    if (query.profileId !== profileId) {
      throw new Error('Le profil Pegolotti a changé pendant cette action.')
    }
    return readPegolottiMissionHistory(
      runtime,
      directory,
      query,
      () => readPegolottiConnectorCoordinators(profileId, currentPegolottiLogs()),
      assertCurrentProfile,
      () => readConnectorDeliveryOutcomes(pegolottiConnectorDirectoryForProfile(profileId))
    )
  })
  ipcMain.handle('pegolotti:createMission', async (event, input: unknown) => {
    const { runtime, store, directory, assertCurrentProfile } = activeMissions(event)
    const mission = await createMission(
      runtime,
      directory,
      missionInput.parse(input),
      assertCurrentProfile
    )
    await store.flushPendingOrThrowAsync({ drainToStableGeneration: false })
    assertCurrentProfile()
    return mission
  })
  ipcMain.handle('pegolotti:openMissionFolder', async (event, input: unknown) => {
    const { runtime, directory, assertCurrentProfile } = activeMissions(event)
    const mission = missionWorkspaces(runtime, directory).find(({ id }) => id === input)
    if (!mission) {
      throw new Error('Mission introuvable.')
    }
    const [root, folder] = await Promise.all([realpath(directory), realpath(mission.folderPath)])
    assertCurrentProfile()
    if (relative(root, dirname(folder)) !== '' || (await shell.openPath(folder))) {
      throw new Error('Le dossier de la mission n’a pas pu être ouvert.')
    }
  })
}
