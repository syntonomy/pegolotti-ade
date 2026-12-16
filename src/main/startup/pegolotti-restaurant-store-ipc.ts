import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import * as z from 'zod'
import { isOpenBotItemStatus } from '../../shared/bots/bot-items'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import { PEGOLOTTI_PURCHASE_PERIODS } from '../../shared/pegolotti-purchase-statistics'
import {
  PEGOLOTTI_STORE_ALTERNATIVE_COMMENT_LIMIT,
  PEGOLOTTI_PROPOSAL_KINDS,
  PEGOLOTTI_STORE_LINK_KINDS,
  PEGOLOTTI_STORE_UNITS,
  type PegolottiStoreProduct
} from '../../shared/pegolotti-restaurant-store'
import type { PegolottiService } from '../pegolotti'
import { pegolottiProductProposalUid } from '../bots/pegolotti-product-proposals'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'
import { requirePegolottiMainWindow } from './pegolotti-main-window'
import { requestPegolottiProductReview } from './pegolotti-product-review'
import {
  decidePegolottiProductProposal,
  linkPegolottiStoreOffer,
  readPegolottiProductProposal
} from './pegolotti-restaurant-proposal-actions'
export { resumePegolottiProductProposalCompletions } from './pegolotti-restaurant-proposal-actions'

const id = z.uuid()
const profileSchema = z.string().min(1).max(160)
const storeProductScope = z.strictObject({
  profileId: profileSchema,
  productId: id
})
const purchaseProductScope = storeProductScope.extend({
  supplierId: pegolottiLiveSupplierIdSchema.optional()
})
const comparisonTarget = storeProductScope.extend({
  reference: z
    .strictObject({
      supplierId: pegolottiLiveSupplierIdSchema,
      supplierProductId: z.string().min(1).max(240)
    })
    .optional()
})
const proposalUid = z.string().regex(/^pegolotti-product-[a-f0-9]{64}$/)
const replacementRules = z.strictObject({
  brand: z.enum(['same-brand', 'any-brand']),
  size: z.enum(['same-size', 'close-size'])
})
const searchSettings = z.strictObject({ archivedCatalogues: z.boolean() })
const proposalScope = z.strictObject({
  profileId: profileSchema,
  uid: proposalUid,
  revision: z.number().int().positive()
})
const proposalEntry = {
  supplierId: pegolottiLiveSupplierIdSchema,
  supplierProductId: z.string().min(1).max(240)
}
const proposalDecisionKind = z.enum(['rejected', 'deferred'])
const proposalDecision = z.union([
  proposalScope.extend({ ...proposalEntry, decision: proposalDecisionKind }),
  proposalScope.extend({
    candidates: z.array(z.strictObject(proposalEntry)).min(1).max(100),
    decision: proposalDecisionKind
  })
])
const productInput = z.strictObject({
  name: z.string().trim().min(1).max(150),
  unit: z.enum(PEGOLOTTI_STORE_UNITS)
})
const productNameInput = z.string().trim().min(1).max(150)
const alternativeComment = z.string().trim().max(PEGOLOTTI_STORE_ALTERNATIVE_COMMENT_LIMIT)
const offerInput = z.strictObject({
  productId: id,
  supplierId: pegolottiLiveSupplierIdSchema,
  supplierProductId: z.string().min(1).max(240),
  kind: z.enum(PEGOLOTTI_STORE_LINK_KINDS),
  relationship: z.enum(PEGOLOTTI_PROPOSAL_KINDS).optional(),
  quantityPerPack: z.number().positive().max(1_000_000).nullable(),
  usageComment: alternativeComment.optional(),
  expectedPackQuantity: z.number().positive().max(1_000_000).optional(),
  proposal: proposalScope.optional()
})

async function productsWithPendingProposals(
  service: PegolottiService,
  products: PegolottiStoreProduct[]
): Promise<PegolottiStoreProduct[]> {
  const { runtime, activeOrcaProfile } = state
  if (!runtime || !activeOrcaProfile) {
    return products
  }
  const pending = await service.restaurantStore.productProposals.pendingForProducts(
    products.map(({ id }) => id)
  )
  const items = pending.length
    ? (
        await runtime.botItems
          .store()
          .viewRows(pending.map(({ uid }) => uid))
          .catch(() => null)
      )?.items
    : []
  if (state.runtime !== runtime || state.activeOrcaProfile !== activeOrcaProfile) {
    return []
  }
  if (!items) {
    return products
  }
  const owners = new Map(
    items
      .filter(({ status }) => isOpenBotItemStatus(status))
      .map(({ uid, ownerBotId }) => [uid, ownerBotId])
  )
  const counts = new Map<string, number>()
  for (const { uid, botId, productId } of pending) {
    if (owners.get(uid) === botId && uid === pegolottiProductProposalUid(botId, productId)) {
      counts.set(productId, (counts.get(productId) ?? 0) + 1)
    }
  }
  return products.map((product) => ({
    ...product,
    pendingSupplierProposalCount: counts.get(product.id) ?? 0
  }))
}

export function registerPegolottiRestaurantStoreIpc(
  fromMainWindow: (event: IpcMainInvokeEvent, start?: boolean) => PegolottiService
): void {
  ipcMain.handle(
    'pegolotti:restaurantStore:purchaseStatistics',
    async (event, period, scope: unknown) => {
      const { profileId, productId, supplierId } = purchaseProductScope.parse(scope)
      if (profileId !== state.activeOrcaProfile?.profile.id) {
        throw new Error('Ce profil Pegolotti n’est pas actif.')
      }
      const { products } = await fromMainWindow(event).restaurantStore.purchaseStatistics(
        z.enum(PEGOLOTTI_PURCHASE_PERIODS).parse(period),
        productId,
        supplierId ? new Set([supplierId]) : undefined
      )
      return { products }
    }
  )
  ipcMain.handle('pegolotti:statistics:purchases', async (event, profile, period, supplier) => {
    requirePegolottiMainWindow(event)
    const profileId = profileSchema.parse(profile)
    const range = z.enum(PEGOLOTTI_PURCHASE_PERIODS).parse(period)
    const supplierId = pegolottiLiveSupplierIdSchema.optional().parse(supplier)
    const assertAccess = await requirePegolottiCommercialAccess('statistics', profileId)
    assertAccess()
    return fromMainWindow(event, false).restaurantStore.purchaseStatistics(
      range,
      undefined,
      supplierId ? new Set([supplierId]) : undefined
    )
  })
  ipcMain.handle('pegolotti:restaurantStore:listProducts', async (event, query: unknown = '') => {
    const service = fromMainWindow(event)
    const products = await service.restaurantStore.listProducts(z.string().max(150).parse(query))
    // The store's screen shows pictures; agents read the same list without them.
    const offers = await service.restaurantStore.mainOffers()
    return productsWithPendingProposals(
      service,
      products.map((product) =>
        offers[product.id] ? { ...product, mainOffer: offers[product.id] } : product
      )
    )
  })
  ipcMain.handle('pegolotti:restaurantStore:product', async (event, rawProductId: unknown) => {
    const store = fromMainWindow(event).restaurantStore
    const productId = id.parse(rawProductId)
    const details = await store.product(productId)
    if (!details) {
      return null
    }
    const proposalUids = await store.productProposals.pendingForProduct(productId)
    return proposalUids.length > 0 ? { ...details, proposalUids } : details
  })
  ipcMain.handle('pegolotti:restaurantStore:compareOffers', async (event, input: unknown) => {
    const { profileId, productId, reference } = comparisonTarget.parse(input)
    const profile = state.activeOrcaProfile
    if (profile?.profile.id !== profileId) {
      throw new Error('Ce profil Pegolotti n’est pas actif.')
    }
    const service = fromMainWindow(event, false)
    const isCurrent = () =>
      profile === state.activeOrcaProfile &&
      !event.sender.isDestroyed() &&
      fromMainWindow(event, false) === service
    const { compareCurrentStoreOffers } = await import('../pegolotti/store-offer-comparisons')
    return compareCurrentStoreOffers(
      productId,
      service.restaurantStore,
      service.commerce,
      isCurrent,
      reference
    )
  })
  ipcMain.handle('pegolotti:restaurantStore:createProduct', (event, input: unknown) =>
    fromMainWindow(event).restaurantStore.createProduct(productInput.parse(input))
  )
  ipcMain.handle(
    'pegolotti:restaurantStore:renameProduct',
    (event, productId: unknown, name: unknown) =>
      fromMainWindow(event).restaurantStore.renameProduct(
        id.parse(productId),
        productNameInput.parse(name)
      )
  )
  ipcMain.handle('pegolotti:restaurantStore:linkOffer', (event, input: unknown) =>
    linkPegolottiStoreOffer(fromMainWindow(event), offerInput.parse(input))
  )
  ipcMain.handle(
    'pegolotti:restaurantStore:setDefaultOffer',
    (event, productId: unknown, linkId: unknown) =>
      fromMainWindow(event).restaurantStore.setDefaultOffer(id.parse(productId), id.parse(linkId))
  )
  ipcMain.handle(
    'pegolotti:restaurantStore:setAlternativeComment',
    (event, productId: unknown, linkId: unknown, comment: unknown) =>
      fromMainWindow(event).restaurantStore.setAlternativeComment(
        id.parse(productId),
        id.parse(linkId),
        alternativeComment.parse(comment)
      )
  )
  ipcMain.handle(
    'pegolotti:restaurantStore:withdrawLink',
    (event, productId: unknown, linkId: unknown) =>
      fromMainWindow(event).restaurantStore.withdrawLink(id.parse(productId), id.parse(linkId))
  )
  ipcMain.handle('pegolotti:restaurantStore:replacementRules', (event) =>
    fromMainWindow(event).restaurantStore.replacementRules()
  )
  ipcMain.handle('pegolotti:restaurantStore:setReplacementRules', (event, rules: unknown) =>
    fromMainWindow(event).restaurantStore.setReplacementRules(replacementRules.parse(rules))
  )
  ipcMain.handle('pegolotti:restaurantStore:searchSettings', (event) =>
    fromMainWindow(event).restaurantStore.searchSettings()
  )
  ipcMain.handle(
    'pegolotti:restaurantStore:setSearchSettings',
    async (event, settings: unknown) => {
      const saved = await fromMainWindow(event).restaurantStore.setSearchSettings(
        searchSettings.parse(settings)
      )
      requestPegolottiProductReview()
      return saved
    }
  )
  ipcMain.handle('pegolotti:restaurantStore:legacyMerges', (event) =>
    fromMainWindow(event).restaurantStore.legacyMerges()
  )
  ipcMain.handle('pegolotti:restaurantStore:keepLegacyMerge', (event, sourceId: unknown) =>
    fromMainWindow(event).restaurantStore.keepLegacyMerge(id.parse(sourceId))
  )
  ipcMain.handle('pegolotti:restaurantStore:productMerges', (event, productId: unknown) =>
    fromMainWindow(event).restaurantStore.productMerges(id.parse(productId))
  )
  ipcMain.handle(
    'pegolotti:restaurantStore:separateMerge',
    (event, productId: unknown, mergeId: unknown) =>
      fromMainWindow(event).restaurantStore.separateMerge(id.parse(productId), id.parse(mergeId))
  )
  ipcMain.handle(
    'pegolotti:restaurantStore:proposalReview',
    (event, rawProfile: unknown, rawUid: unknown) =>
      readPegolottiProductProposal(
        fromMainWindow(event, false),
        profileSchema.parse(rawProfile),
        proposalUid.parse(rawUid)
      )
  )
  ipcMain.handle('pegolotti:restaurantStore:decideProposal', async (event, rawInput: unknown) => {
    await decidePegolottiProductProposal(
      fromMainWindow(event, false),
      proposalDecision.parse(rawInput)
    )
  })
}
