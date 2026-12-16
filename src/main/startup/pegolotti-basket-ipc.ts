import { announcePegolottiPreparedCarts } from './pegolotti-basket-cart-event'
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  pegolottiBasketCartConfirmationSchema,
  pegolottiBasketCartReviewRequestSchema,
  type PegolottiBasketCartApplication,
  type PegolottiBasketCartReviewRequest
} from '../../shared/pegolotti-basket-carts'
import {
  basketCartDispatchLines,
  canDispatchBasketCartPlan,
  type SavedBasketCartPlan
} from '../pegolotti/basket-cart-plan'
import {
  PEGOLOTTI_BASKET_DRAFT_CHANGED,
  pegolottiBasketDraftSaveSchema
} from '../../shared/pegolotti-basket-draft-edit'
import { pegolottiBasketReceiptTargetSchema } from '../../shared/pegolotti-basket-receipt'
import type { PegolottiService } from '../pegolotti'
import { pegolottiBasketCalculation } from '../pegolotti/basket-calculation'
import { assertPegolottiCommercialModuleWritable } from '../pegolotti/commercial-module-write'
import { readPegolottiBasketCartPlan } from '../pegolotti/gpt-basket-cart-review'
import { plannedPriceFulfillment } from '../pegolotti/basket-price-fulfillment'
import { pegolottiBasketCalculationScopeSchema } from '../../shared/pegolotti-basket-preferences'
import {
  allDispatchLinesAvailable,
  basketCatalogueOfferScope,
  collectDispatchOffers
} from '../pegolotti/gpt-dispatch-offers'
import { mainProcessState as state } from './main-process-state'
import {
  preparePegolottiCommercialAccess,
  requirePegolottiCommercialAccess
} from './pegolotti-commercial-extension-access'
import { registerPegolottiCommercialModulesIpc } from './pegolotti-commercial-modules-ipc'
import { registerPegolottiTreasuryProjectionIpc } from './pegolotti-treasury-projection-ipc'
import { registerPegolottiBasketPreferencesIpc } from './pegolotti-basket-preferences-ipc'
import {
  observePegolottiBasketCartApplication,
  registerPegolottiBasketCartActivityIpc
} from './pegolotti-basket-cart-activity'

export function publishPegolottiBasketDraftChange(profileId: string): void {
  const window = state.mainWindow
  if (!window || window.isDestroyed() || state.activeOrcaProfile?.profile.id !== profileId) {
    return
  }
  try {
    window.webContents.send(PEGOLOTTI_BASKET_DRAFT_CHANGED, profileId)
  } catch (error) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      console.warn('[pegolotti] Mise à jour de la préparation non transmise.', error)
    }
  }
}

function cartResume(plan: SavedBasketCartPlan) {
  return {
    result: { ...plan.result, ...(canDispatchBasketCartPlan(plan) && { cartPlanId: plan.id }) },
    application: plan.application
  }
}

export function registerPegolottiBasketIpc(
  get: (event: IpcMainInvokeEvent) => PegolottiService
): void {
  registerPegolottiTreasuryProjectionIpc(get)
  registerPegolottiBasketPreferencesIpc(get)
  registerPegolottiBasketCartActivityIpc(get)
  registerPegolottiCommercialModulesIpc(get, assertPegolottiCommercialModuleWritable)
  const assertActive = (event: IpcMainInvokeEvent, service: PegolottiService) => {
    if (get(event) !== service) {
      throw new Error('Le profil a changé pendant la préparation.')
    }
  }
  const isSameProfile = (event: IpcMainInvokeEvent, service: PegolottiService): boolean => {
    try {
      return get(event) === service
    } catch {
      return false
    }
  }
  async function preparationAccess(
    event: IpcMainInvokeEvent,
    service: PegolottiService,
    profileId?: string
  ) {
    const canAccess = await preparePegolottiCommercialAccess('preparation', profileId)
    assertActive(event, service)
    if (!canAccess()) {
      throw new Error('Activez la préparation de commande dans Extensions.')
    }
    return () => {
      try {
        return isSameProfile(event, service) && canAccess()
      } catch {
        return false
      }
    }
  }
  async function cartPlan(event: IpcMainInvokeEvent, scope: PegolottiBasketCartReviewRequest) {
    const service = get(event)
    const canAccess = await preparationAccess(event, service, scope.profileId)
    const calculation = pegolottiBasketCalculation(service)
    const { carts } = service.basketDraft
    const plan = await carts.read()
    if (
      state.activeOrcaProfile?.profile.id !== scope.profileId ||
      !plan ||
      plan.id !== scope.planId ||
      !canDispatchBasketCartPlan(plan) ||
      calculation.isApplying()
    ) {
      throw new Error('Recalcule la préparation pour confirmer les paniers à remplir.')
    }
    const isCurrent = () => Date.now() < plan.expiresAt && canAccess()
    const isActive = async () => isCurrent() && (await carts.current(plan.id)) && isCurrent()
    const readCartReview = () => readPegolottiBasketCartPlan(service, plan, isActive)
    return { service, calculation, carts, plan, isCurrent, isActive, readCartReview }
  }
  ipcMain.handle('pegolotti:basketDraft', async (event) => {
    const service = get(event)
    const { draft, revision } = await pegolottiBasketCalculation(service).readSavedDraft({
      isCurrent: () => isSameProfile(event, service)
    })
    const plan = await service.basketDraft.carts.read()
    return plan
      ? {
          ...draft,
          revision,
          cartResume: cartResume(plan)
        }
      : { ...draft, revision }
  })
  ipcMain.handle('pegolotti:saveBasketDraft', (event, input: unknown) => {
    const service = get(event)
    const request = pegolottiBasketDraftSaveSchema.parse(input)
    return pegolottiBasketCalculation(service).saveDraft(request, {
      isCurrent: () =>
        state.activeOrcaProfile?.profile.id === request.profileId && isSameProfile(event, service)
    })
  })
  ipcMain.handle('pegolotti:basketReceipt', async (event, input: unknown) => {
    const service = get(event)
    const { profileId, receiptId } = pegolottiBasketReceiptTargetSchema.parse(input)
    await requirePegolottiCommercialAccess('preparation', profileId)
    assertActive(event, service)
    const { draft, revision } = await pegolottiBasketCalculation(service).readSavedDraft({
      isCurrent: () =>
        state.activeOrcaProfile?.profile.id === profileId && isSameProfile(event, service)
    })
    const receipt = await service.basketDraft.receipts.read(receiptId, revision)
    const plan = await service.basketDraft.carts.read()
    return {
      ...receipt,
      draft,
      draftRevision: revision,
      ...(receipt.status === 'matched' &&
        plan?.receiptId === receiptId && {
          cartResume: cartResume(plan)
        })
    }
  })
  ipcMain.handle('pegolotti:calculateBasket', async (event, input: unknown, scope: unknown) => {
    const service = get(event)
    const known = pegolottiBasketCalculationScopeSchema.optional().parse(scope)
    const isCurrent = await preparationAccess(event, service, known?.profileId)
    return pegolottiBasketCalculation(service).calculateFromScreen(
      input,
      { isCurrent },
      known?.expectedRevision,
      known?.fulfillments
    )
  })
  ipcMain.handle('pegolotti:previewBasketCarts', async (event, input: unknown) => {
    const scope = pegolottiBasketCartReviewRequestSchema.parse(input)
    const { carts, plan, isActive, readCartReview } = await cartPlan(event, scope)
    const token = await carts.beginReviewToken()
    const { view, fingerprints } = await readCartReview()
    if (!(await isActive())) {
      throw new Error('La préparation ou le profil a changé. Vérifie de nouveau les paniers.')
    }
    return {
      ...view,
      ...(fingerprints && {
        confirmation: await carts.issueReview(token, scope, plan.expiresAt, fingerprints)
      })
    }
  })
  ipcMain.handle('pegolotti:applyBasketCarts', async (event, input: unknown) => {
    const scope = pegolottiBasketCartConfirmationSchema.parse(input)
    const { service, calculation, carts, plan, isCurrent, isActive, readCartReview } =
      await cartPlan(event, scope)
    const approved = await carts.consumeReview(scope)
    const confirmed = plan.application?.confirmed ?? []
    if (plan.application?.status === 'completed') {
      return plan.application
    }
    const save = async (outcome: PegolottiBasketCartApplication) => {
      await carts.saveApplication(plan.id, outcome)
      announcePegolottiPreparedCarts(scope.profileId, plan.id, outcome)
      return outcome
    }
    const blocked = (issue: string) =>
      save({ status: confirmed.length ? 'partial' : 'blocked', confirmed, issue })
    const { publish, onSupplierStep, closePreview, ...journal } =
      observePegolottiBasketCartApplication(scope.profileId, service, plan, isCurrent)
    calculation.beginApplication()
    await publish()
    try {
      const { applyPegolottiGptBasketCarts } = await import('../pegolotti/gpt-basket-carts')
      assertActive(event, service)
      // Only the lines Pegolotti puts in a cart are rechecked; cart-less ones are ordered by hand.
      const filled = basketCartDispatchLines(plan.result)
      const products = (
        await Promise.all(
          filled.map(async ({ supplierId, supplierProductId }) =>
            service.commerce.product(supplierId, supplierProductId)
          )
        )
      ).flatMap((product) => (product ? [product] : []))
      const confirmations = await collectDispatchOffers(products, service.commerce, isActive, {
        ...basketCatalogueOfferScope(await service.basketDraft.readPreferences(), new Date()),
        fulfillment: plannedPriceFulfillment(plan.offers)
      })
      if (!(await isActive()) || !allDispatchLinesAvailable(filled, confirmations, plan.offers)) {
        return await blocked(
          'Les prix, disponibilités ou délais du panier ont changé. Recalcule la préparation.'
        )
      }
      const { readPegolottiProfileCommercialEvidence } =
        await import('../pegolotti/gpt-basket-profile-evidence')
      const commercial = await readPegolottiProfileCommercialEvidence(service)
      const moduleBlocker = commercial.moduleBlockers()[0]
      if (moduleBlocker || !(await isActive()) || commercial.revision !== plan.commercialRevision) {
        return await blocked(
          moduleBlocker ??
            'Les conditions d’achat, les stocks ou la trésorerie ont changé. Recalcule la préparation.'
        )
      }
      const current = await readCartReview()
      const isPlanCurrent = async () => (await isActive()) && !commercial.moduleBlockers().length
      if (
        !(await isPlanCurrent()) ||
        current.fingerprints?.size !== approved.size ||
        [...approved].some(
          ([supplierId, fingerprint]) => current.fingerprints?.get(supplierId) !== fingerprint
        )
      ) {
        return await blocked(
          commercial.moduleBlockers()[0] ??
            'Un panier ou son compte a changé. Vérifie de nouveau les paniers avant de confirmer.'
        )
      }
      return await save(
        await applyPegolottiGptBasketCarts(plan.result, {
          commerce: service.commerce,
          store: service.restaurantStore,
          confirmedOffers: confirmations,
          isActive: isPlanCurrent,
          onSupplierStep,
          reviewedCart: (supplierId) =>
            current.view.suppliers.find((supplier) => supplier.supplierId === supplierId)
              ?.existing ?? null,
          reviewedQuantity: ({ supplierId, supplierProductId }) =>
            current.view.suppliers
              .find((supplier) => supplier.supplierId === supplierId)
              ?.targets.find((target) => target.supplierProductId === supplierProductId)
              ?.currentPacks ?? null,
          journal: { confirmed, ...journal }
        })
      )
    } finally {
      closePreview()
      calculation.endApplication()
      await publish()
    }
  })
}
