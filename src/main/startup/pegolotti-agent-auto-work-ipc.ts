import { ipcMain } from 'electron'
import { pegolottiAgentAutoWorkUpdateSchema } from '../../shared/pegolotti-agent-auto-work'
import { mainProcessState as state } from './main-process-state'
import {
  pegolottiAgentAutoWorkLedger,
  requestPegolottiAgentAutoWork
} from './pegolotti-agent-auto-work'
import { requirePegolottiMainWindow } from './pegolotti-main-window'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import { requestPegolottiProductReview } from './pegolotti-product-review'

function activeProfileId(): string {
  const profileId = state.activeOrcaProfile?.profile.id
  if (!profileId) {
    throw new Error('Le profil Pegolotti est en cours de chargement.')
  }
  return profileId
}

export function registerPegolottiAgentAutoWorkIpc(): void {
  ipcMain.handle('pegolotti:agentAutoWork', (event) => {
    requirePegolottiMainWindow(event)
    return pegolottiAgentAutoWorkLedger(activeProfileId()).settings()
  })
  ipcMain.handle('pegolotti:setAgentAutoWork', async (event, input: unknown) => {
    requirePegolottiMainWindow(event)
    const { profileId, agent, enabled } = pegolottiAgentAutoWorkUpdateSchema.parse(input)
    if (activeProfileId() !== profileId) {
      throw new Error('Le profil a changé. Rouvrez la vue d’ensemble.')
    }
    const ledger = pegolottiAgentAutoWorkLedger(profileId)
    await ledger.setEnabled(agent, enabled)
    if (enabled && state.activeOrcaProfile?.profile.id === profileId) {
      if (agent === 'products') {
        requestPegolottiProductReview(profileId)
      } else {
        try {
          for (const id of getPegolottiServiceForProfile(profileId).liveSupplierIds()) {
            requestPegolottiAgentAutoWork(profileId, id)
          }
        } catch {
          // The profile service is still starting; its startup resume covers these suppliers.
        }
      }
    }
    return ledger.settings()
  })
}
