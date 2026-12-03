import { randomUUID } from 'node:crypto'
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import * as z from 'zod'
import type { PegolottiBasketResult } from '../../shared/pegolotti-basket'
import { pegolottiBasketCartReviewRequestSchema } from '../../shared/pegolotti-basket-carts'
import { pegolottiBasketNeedSchema } from '../../shared/pegolotti-basket-draft-edit'
import {
  PEGOLOTTI_DEMO_PRODUCTS,
  PEGOLOTTI_DEMO_SUPPLIERS,
  type PegolottiDemoBasketCart
} from '../../shared/pegolotti-demo-basket'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiMainWindow } from './pegolotti-main-window'

const demoProductIds = new Set(PEGOLOTTI_DEMO_PRODUCTS.map(({ id }) => id))
const demoRequest = pegolottiBasketCartReviewRequestSchema.omit({ planId: true }).extend({
  needs: z
    .array(pegolottiBasketNeedSchema.pick({ productId: true, quantity: true }))
    .min(1)
    .max(PEGOLOTTI_DEMO_PRODUCTS.length)
    .refine(
      (needs) =>
        needs.every(({ productId }) => demoProductIds.has(productId)) &&
        new Set(needs.map(({ productId }) => productId)).size === needs.length
    )
})

type DemoPlan = {
  id: string
  result: Extract<PegolottiBasketResult, { suppliers: unknown }>
  filled?: PegolottiDemoBasketCart[]
}

export function registerPegolottiDemoBasketIpc(): void {
  const plans = new WeakMap<NonNullable<typeof state.activeOrcaProfile>, DemoPlan>()

  function profileFor(event: IpcMainInvokeEvent, profileId: string) {
    requirePegolottiMainWindow(event)
    const profile = state.activeOrcaProfile
    if (!profile || profile.profile.id !== profileId) {
      throw new Error('Le profil de la démonstration a changé.')
    }
    return profile
  }

  ipcMain.handle('pegolotti:calculateDemoBasket', async (event, raw: unknown) => {
    const { profileId, needs } = demoRequest.parse(raw)
    const profile = profileFor(event, profileId)
    const { calculatePegolottiDemoBasket } = await import('../pegolotti/pegolotti-demo-basket')
    if (profileFor(event, profileId) !== profile) {
      throw new Error('Le profil de la démonstration a changé.')
    }
    plans.delete(profile)
    const result = await calculatePegolottiDemoBasket(needs)
    if (!('suppliers' in result)) {
      return result
    }
    const id = randomUUID()
    plans.set(profile, { id, result })
    return { ...result, cartPlanId: id }
  })

  ipcMain.handle('pegolotti:fillDemoBasketCarts', (event, raw: unknown) => {
    const { profileId, planId } = pegolottiBasketCartReviewRequestSchema.parse(raw)
    const plan = plans.get(profileFor(event, profileId))
    if (!plan || plan.id !== planId) {
      throw new Error('Recalcule la préparation de démonstration avant de la remplir.')
    }
    plan.filled ??= PEGOLOTTI_DEMO_SUPPLIERS.map((supplierId) => ({
      supplierId,
      quote: plan.result.suppliers.find((quote) => quote.supplierId === supplierId) ?? null,
      lines: plan.result.lines.filter((line) => line.supplierId === supplierId)
    }))
    return plan.filled
  })
}
