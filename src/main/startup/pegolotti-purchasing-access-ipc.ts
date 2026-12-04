import { isPegolottiAssistantPermissionMode } from '../../shared/bots/pegolotti-assistant-permissions'
import { ipcMain } from 'electron'
import {
  findPegolottiPurchasingAssistant,
  hasPegolottiSupplierReadAccess
} from '../../shared/bots/pegolotti-supplier-access'
import {
  pegolottiPurchasingAccessApprovalSchema,
  type PegolottiPurchasingAccessResult
} from '../../shared/pegolotti-purchasing-access'
import {
  pegolottiBasketCalculation,
  PegolottiBasketCalculationError
} from '../pegolotti/basket-calculation'
import {
  suppliersForBasketRevision,
  takeBasketSupplierAccess
} from '../pegolotti/basket-supplier-access-proposals'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'
import { getPegolottiServiceForProfile } from './pegolotti-profile-service'
import { requirePegolottiMainWindow } from './pegolotti-main-window'
import { setSupplierReadAccessFor } from './pegolotti-supplier-read-access'

export function registerPegolottiPurchasingAccessIpc(): void {
  ipcMain.handle(
    'pegolotti:approvePurchasingAccess',
    async (event, input: unknown): Promise<PegolottiPurchasingAccessResult> => {
      requirePegolottiMainWindow(event)
      const approval = pegolottiPurchasingAccessApprovalSchema.parse(input)
      const { profileId } = approval
      const assertAccess = await requirePegolottiCommercialAccess('preparation', profileId)
      requirePegolottiMainWindow(event)
      const service = getPegolottiServiceForProfile(profileId)
      const runtime = state.runtime
      const profile = state.activeOrcaProfile
      const isCurrent = () => {
        if (state.runtime !== runtime || state.activeOrcaProfile !== profile) {
          return false
        }
        assertAccess()
        return true
      }
      const proposal = await takeBasketSupplierAccess(service, approval, isCurrent)
      const currentBuyer = () =>
        runtime?.bots.enabled() ? findPegolottiPurchasingAssistant(runtime.bots.list()) : undefined

      const revision = service.storageRevision()
      const required = await suppliersForBasketRevision(service, proposal.revision, isCurrent)
      await setSupplierReadAccessFor(
        profileId,
        proposal.botId,
        proposal.supplierIds,
        true,
        (current) => {
          if (
            !isCurrent() ||
            service.storageRevision() !== revision ||
            currentBuyer()?.id !== current.id ||
            current.paused ||
            proposal.supplierIds.some(
              (id) => !required.includes(id) || !service.liveSupplierIds().includes(id)
            )
          ) {
            throw new Error('L’Agent Achats ou les fournisseurs de cette préparation ont changé.')
          }
        }
      )

      try {
        const receipt = await pegolottiBasketCalculation(service).recalculateSaved(
          proposal.revision,
          {
            isCurrent,
            canReadSupplier: (id) => {
              const buyer = currentBuyer()
              return (
                buyer?.id === proposal.botId &&
                isPegolottiAssistantPermissionMode(buyer.permissionMode) &&
                !buyer.paused &&
                hasPegolottiSupplierReadAccess(buyer, id)
              )
            }
          }
        )
        return {
          status: 'calculated',
          receipt: {
            kind: 'basket-receipt',
            profileId,
            receiptId: receipt.receiptId,
            calculatedAt: receipt.calculatedAt
          }
        }
      } catch (error) {
        return {
          status: 'granted',
          issue:
            error instanceof PegolottiBasketCalculationError
              ? error.message
              : 'Le calcul reste indisponible. Relance-le dans la conversation de l’Agent Achats.'
        }
      }
    }
  )
}
