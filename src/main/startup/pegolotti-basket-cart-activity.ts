import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  PEGOLOTTI_BASKET_CART_ACTIVITY_CHANGED,
  PEGOLOTTI_BASKET_CART_ACTIVITY_CHANNEL,
  type PegolottiBasketCartActivityUpdate,
  type PegolottiBasketCartApplication,
  type PegolottiBasketCartStep
} from '../../shared/pegolotti-basket-carts'
import type { PegolottiService } from '../pegolotti'
import {
  basketCartDispatchLines,
  type BasketCartTarget,
  type SavedBasketCartPlan
} from '../pegolotti/basket-cart-plan'
import { pegolottiBasketCalculation } from '../pegolotti/basket-calculation'
import { pegolottiBasketCartTargets } from '../pegolotti/gpt-basket-cart-lines'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiActiveProfile } from './pegolotti-main-window'
import { observeBasketPortal } from './pegolotti-basket-portal-preview'

type SupplierStep = Omit<PegolottiBasketCartStep, 'supplierName'>
type ObservedApplication = { planId: string; observedAt: number; currentStep?: SupplierStep }
const observations = new WeakMap<PegolottiService, ObservedApplication>()

const interrupted: PegolottiBasketCartApplication = {
  status: 'blocked',
  issue: 'Le remplissage s’est interrompu avant la lecture du résultat.',
  confirmed: []
}

async function readActivity(
  profileId: string,
  service: PegolottiService
): Promise<PegolottiBasketCartActivityUpdate> {
  const plan = await service.basketDraft.carts.read()
  const observation = observations.get(service)
  const observedAt =
    observation && observation.planId === plan?.id ? observation.observedAt : undefined
  const running = Boolean(
    observedAt !== undefined && pegolottiBasketCalculation(service).isApplying()
  )
  const application =
    plan?.application ?? (observedAt !== undefined && !running ? interrupted : null)
  const phase = running ? 'running' : application?.status
  if (!plan || !phase) {
    return { profileId, activity: null }
  }
  const targets = pegolottiBasketCartTargets(basketCartDispatchLines(plan.result))
  const currentStep = running ? observation?.currentStep : undefined
  return {
    profileId,
    activity: {
      phase,
      observedAt,
      receiptId: plan.receiptId,
      targets: targets.length,
      supplierId: application?.supplierId,
      ...(currentStep && {
        currentStep: { ...currentStep, supplierName: service.supplierName(currentStep.supplierId) }
      }),
      issue: running ? undefined : application?.issue,
      verified: (application?.confirmed ?? []).flatMap(
        ({ supplierId, supplierProductId, packs }) => {
          const target = targets.find(
            (item) => item.supplierId === supplierId && item.supplierProductId === supplierProductId
          )
          return target && target.packs === packs
            ? [
                {
                  supplierId,
                  supplierProductId,
                  supplierName: service.supplierName(supplierId),
                  name: target.name,
                  packs
                }
              ]
            : []
        }
      )
    }
  }
}

export function registerPegolottiBasketCartActivityIpc(
  get: (event: IpcMainInvokeEvent) => PegolottiService
): void {
  ipcMain.handle(PEGOLOTTI_BASKET_CART_ACTIVITY_CHANNEL, async (event) => {
    const service = get(event)
    const result = await readActivity(requirePegolottiActiveProfile(), service)
    if (get(event) !== service) {
      throw new Error('Le profil a changé pendant la lecture des paniers.')
    }
    return result
  })
}

async function publishPegolottiBasketCartActivity(
  profileId: string,
  service: PegolottiService,
  plan: SavedBasketCartPlan,
  currentStep?: SupplierStep
): Promise<void> {
  observations.set(service, { planId: plan.id, observedAt: Date.now(), currentStep })
  const window = state.mainWindow
  const profile = state.activeOrcaProfile
  if (!window || window.isDestroyed() || state.activeOrcaProfile?.profile.id !== profileId) {
    return
  }
  try {
    const activity = await readActivity(profileId, service)
    if (
      state.activeOrcaProfile === profile &&
      state.mainWindow === window &&
      !window.isDestroyed()
    ) {
      window.webContents.send(PEGOLOTTI_BASKET_CART_ACTIVITY_CHANGED, activity)
    }
  } catch (error) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      console.warn('[pegolotti] État des paniers non transmis.', error)
    }
  }
}

export function observePegolottiBasketCartApplication(
  profileId: string,
  service: PegolottiService,
  plan: SavedBasketCartPlan,
  isActive: () => boolean
) {
  const { carts } = service.basketDraft
  const portal = observeBasketPortal(profileId, service, isActive)
  let currentStep: SupplierStep | undefined
  const publish = () => publishPegolottiBasketCartActivity(profileId, service, plan, currentStep)
  return {
    publish,
    closePreview: portal.close,
    onSupplierStep: async (step: SupplierStep) => {
      currentStep = step
      portal.follow(step.supplierId)
      await publish()
    },
    pending: (target: BasketCartTarget) => carts.pending(target),
    reserveWrite: async (target: BasketCartTarget) => {
      await carts.reserveWrite(plan.id, target)
      await publish()
    },
    recordVerified: async (proofs: BasketCartTarget[], observed: BasketCartTarget) => {
      await carts.recordVerified(plan.id, proofs, observed)
      await publish()
    }
  }
}
