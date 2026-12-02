import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import * as z from 'zod'
import { pegolottiBasketReceiptTargetSchema } from '../../shared/pegolotti-basket-receipt'
import type { PegolottiTreasuryProjectionView } from '../../shared/pegolotti-treasury-projection'
import type { PegolottiService } from '../pegolotti'
import { readPegolottiTreasuryProfileReceipt } from '../pegolotti/treasury-profile-receipt'
import { mainProcessState as state } from './main-process-state'

const treasuryAssistantTarget = z.union([
  pegolottiBasketReceiptTargetSchema,
  pegolottiBasketReceiptTargetSchema.omit({ receiptId: true })
])

export function registerPegolottiTreasuryProjectionIpc(
  get: (event: IpcMainInvokeEvent) => PegolottiService
): void {
  function scope(event: IpcMainInvokeEvent, requestedProfile: string) {
    const profileId = state.activeOrcaProfile?.profile.id
    const service = get(event)
    if (!profileId || requestedProfile !== profileId) {
      throw new Error('La préparation ou le profil a changé.')
    }
    const isCurrent = () =>
      state.activeOrcaProfile?.profile.id === profileId && get(event) === service
    return { service, authority: { source: 'screen' as const, profileId, isCurrent } }
  }
  ipcMain.handle(
    'pegolotti:treasuryProjection',
    async (event, input: unknown): Promise<PegolottiTreasuryProjectionView> => {
      const target = pegolottiBasketReceiptTargetSchema.parse(input)
      const { service, authority } = scope(event, target.profileId)
      return readPegolottiTreasuryProfileReceipt(service, target, authority)
    }
  )
  ipcMain.handle('pegolotti:prepareTreasuryAssistant', async (event, input: unknown) => {
    const target = treasuryAssistantTarget.parse(input)
    const { service, authority } = scope(event, target.profileId)
    if (
      'receiptId' in target &&
      (await readPegolottiTreasuryProfileReceipt(service, target, authority)).status ===
        'unavailable'
    ) {
      throw new Error('Projection indisponible pour ce reçu.')
    }
    const { prepareTreasuryAssistant } = await import('./pegolotti-assistant-provisioning')
    const assistant = await prepareTreasuryAssistant(authority.profileId)
    if (!authority.isCurrent()) {
      throw new Error('La préparation ou le profil a changé.')
    }
    return assistant
  })
}
