import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { readPegolottiConnectorRequests } from '../pegolotti/connector-request-overview'
import type { PegolottiLogStore } from '../pegolotti/database-worker/pegolotti-logs-client'
import { mainProcessState as state } from './main-process-state'
import { pegolottiConnectorStoreForProfile } from './pegolotti-connector-activation'
import { readPegolottiCoordinatorSnapshot } from './pegolotti-connector-coordinator-snapshot'
import { requirePegolottiActiveProfile } from './pegolotti-main-window'

export function registerPegolottiConnectorRequestsIpc(
  requireMainWindow: (event: IpcMainInvokeEvent) => void,
  getLogs: () => PegolottiLogStore
): void {
  ipcMain.handle('pegolotti:connectorRequests', async (event) => {
    requireMainWindow(event)
    const profileId = requirePegolottiActiveProfile()
    const { runtime, activeOrcaProfile: profile } = state
    const assertCurrent = () => {
      requireMainWindow(event)
      if (!runtime || state.runtime !== runtime || state.activeOrcaProfile !== profile) {
        throw new Error('Le profil a changé pendant la lecture des demandes.')
      }
    }
    assertCurrent()
    if (!runtime) {
      throw new Error('Le profil Pegolotti est en cours de démarrage.')
    }
    await runtime.ensureStructuredAgentSessionHost()
    assertCurrent()
    const records = getStructuredAgentSessionHost()?.deps.store
    const snapshot = await readPegolottiCoordinatorSnapshot(runtime, profileId, getLogs())
    assertCurrent()
    if (!snapshot || !records) {
      throw new Error('Le suivi des demandes de connecteurs est indisponible.')
    }
    const store = pegolottiConnectorStoreForProfile(profileId)
    return readPegolottiConnectorRequests({
      runtime,
      profileId,
      coordinators: snapshot.coordinators,
      records,
      readReceipt: (dispatchId) => store.read(dispatchId),
      assertCurrent: () => {
        assertCurrent()
        if (!snapshot.isCurrent() || getStructuredAgentSessionHost()?.deps.store !== records) {
          throw new Error('La coordination des demandes de connecteurs a changé.')
        }
      }
    })
  })
}
