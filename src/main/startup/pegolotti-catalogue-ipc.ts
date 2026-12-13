import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { pegolottiCatalogueFiltersSchema } from '../../shared/pegolotti-catalogue-search'
import * as z from 'zod'
import { pegolottiLiveSupplierIdSchema as supplierId } from '../../shared/pegolotti-supplier-id-schema'
import {
  pegolottiCartChangeSchema,
  pegolottiCartScopeFingerprint,
  pegolottiCatalogueCartQuantitySchema
} from '../../shared/pegolotti-cart-schema'
import type { PegolottiService } from '../pegolotti'
import { readSupplierCatalogueImage } from '../pegolotti/supplier-catalogue-image'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiActiveProfile } from './pegolotti-main-window'

const productIdSchema = z.string().min(1).max(240)
const profileId = z.string().min(1).max(128)
const orderPortalScope = z.strictObject({ profileId, supplierId })
const cartFingerprint = z.string().regex(/^[a-f0-9]{64}$/u)
const checkoutScope = z.strictObject({
  profileId,
  supplierId,
  proof: z.strictObject({
    scopeFingerprint: cartFingerprint.nullable(),
    contentFingerprint: cartFingerprint
  })
})
const catalogueProductScope = z.object({
  profileId,
  supplierId,
  productId: productIdSchema
})
const listing = z.object({
  query: z.string().max(200),
  offset: z.number().int().min(0).max(1_000_000),
  limit: z.number().int().min(1).max(100),
  productId: productIdSchema.optional(),
  filters: pegolottiCatalogueFiltersSchema.optional()
})

export function registerPegolottiCatalogueIpc(
  fromMainWindow: (event: IpcMainInvokeEvent, start?: boolean) => PegolottiService
): void {
  function assertCartScope(event: IpcMainInvokeEvent, service: PegolottiService, id: string): void {
    if (id !== requirePegolottiActiveProfile() || fromMainWindow(event) !== service) {
      throw new Error('Le profil actif a changé. Relis le panier.')
    }
  }

  ipcMain.handle('pegolotti:catalogueProducts', (event, id: unknown, input: unknown) => {
    const commerce = fromMainWindow(event).commerce
    const { query, offset, limit, productId, filters } = listing.parse(input)
    return commerce.list(supplierId.parse(id), query, offset, limit, productId, filters)
  })
  ipcMain.handle('pegolotti:cataloguePromotionPeriods', async (event, input: unknown) => {
    const {
      profileId: requestedProfile,
      supplierId: supplier,
      productId
    } = catalogueProductScope.parse(input)
    const service = fromMainWindow(event, false)
    if (
      requestedProfile !== requirePegolottiActiveProfile() ||
      !service.liveSupplierIds().includes(supplier)
    ) {
      return null
    }
    return (await service.commerce.promotions?.observations.periods(supplier, productId)) ?? []
  })
  ipcMain.handle('pegolotti:cataloguePriceLinks', async (event, input: unknown) => {
    const {
      profileId: requestedProfile,
      supplierId: supplier,
      productId
    } = catalogueProductScope.parse(input)
    const service = fromMainWindow(event, false)
    if (
      requestedProfile !== requirePegolottiActiveProfile() ||
      !service.liveSupplierIds().includes(supplier)
    ) {
      return null
    }
    const product = await service.commerce.product(supplier, productId)
    return product ? await service.prices.catalogueLinks(requestedProfile, product) : null
  })
  ipcMain.handle('pegolotti:catalogueStockHistory', (event, input: unknown) => {
    const scope = catalogueProductScope.parse(input)
    const service = fromMainWindow(event, false)
    if (
      scope.profileId !== requirePegolottiActiveProfile() ||
      !service.liveSupplierIds().includes(scope.supplierId)
    ) {
      return null
    }
    return service.commerce.stockHistory(scope.supplierId, scope.productId)
  })
  ipcMain.handle('pegolotti:catalogueRelatedProducts', async (event, input: unknown) => {
    const scope = catalogueProductScope.parse(input)
    const service = fromMainWindow(event, false)
    const supplierIds = service.liveSupplierIds()
    return scope.profileId === requirePegolottiActiveProfile() &&
      supplierIds.includes(scope.supplierId)
      ? await service.commerce.relatedProducts(scope.supplierId, scope.productId, supplierIds)
      : null
  })
  ipcMain.handle('pegolotti:catalogueGraph', async (event, input: unknown) => {
    const requested = profileId.parse(input)
    const service = fromMainWindow(event, false)
    return requested === requirePegolottiActiveProfile()
      ? await service.commerce.catalogueGraph(service.liveSupplierIds())
      : null
  })
  ipcMain.handle('pegolotti:catalogueStoreTarget', async (event, input: unknown) => {
    const {
      profileId: requestedProfile,
      supplierId: supplier,
      productId
    } = catalogueProductScope.parse(input)
    const service = fromMainWindow(event, false)
    return requestedProfile === requirePegolottiActiveProfile()
      ? await service.restaurantStore.catalogueProductTarget(supplier, productId)
      : null
  })
  ipcMain.handle(
    'pegolotti:catalogueProductImage',
    async (event, id: unknown, productId: unknown) => {
      const commerce = fromMainWindow(event).commerce
      const supplier = supplierId.parse(id)
      const product = await commerce.product(supplier, productIdSchema.parse(productId))
      return product
        ? await readSupplierCatalogueImage(product, commerce.catalogueImageOrigin(supplier))
        : null
    }
  )
  ipcMain.handle('pegolotti:checkCatalogueLiveOffer', (event, input: unknown) => {
    const {
      profileId: requestedProfile,
      supplierId: supplier,
      productId
    } = z
      .strictObject({
        profileId,
        supplierId,
        productId: productIdSchema
      })
      .parse(input)
    const profile = state.activeOrcaProfile
    const service = fromMainWindow(event)
    return service.commerce.checkLiveOffer(
      supplier,
      productId,
      () =>
        profile?.profile.id === requestedProfile &&
        profile === state.activeOrcaProfile &&
        !event.sender.isDestroyed() &&
        fromMainWindow(event) === service
    )
  })
  ipcMain.handle('pegolotti:importCatalogue', (event, id: unknown) =>
    fromMainWindow(event).commerce.beginImport(supplierId.parse(id))
  )
  ipcMain.handle('pegolotti:readSupplierCart', async (event, id: unknown) => {
    const activeProfile = requirePegolottiActiveProfile()
    const service = fromMainWindow(event)
    const cart = await service.commerce.readCatalogueCart(supplierId.parse(id), activeProfile)
    assertCartScope(event, service, activeProfile)
    return cart
  })
  ipcMain.handle('pegolotti:openSupplierCheckout', (event, input: unknown) => {
    const scope = checkoutScope.parse(input)
    const service = fromMainWindow(event)
    return service.commerce.openCheckout(scope, () =>
      assertCartScope(event, service, scope.profileId)
    )
  })
  ipcMain.handle('pegolotti:openSupplierOrderPortal', (event, input: unknown) => {
    const scope = orderPortalScope.parse(input)
    const profile = state.activeOrcaProfile
    const service = fromMainWindow(event, false)
    return service.openSupplierOrderPortal(scope.supplierId, () => {
      if (
        scope.profileId !== requirePegolottiActiveProfile() ||
        state.activeOrcaProfile !== profile ||
        event.sender.isDestroyed() ||
        fromMainWindow(event, false) !== service
      ) {
        throw new Error('Le profil actif a changé. Rouvre le portail fournisseur.')
      }
    })
  })
  ipcMain.handle('pegolotti:setCatalogueCartQuantity', (event, id: unknown, input: unknown) => {
    const activeProfile = requirePegolottiActiveProfile()
    const service = fromMainWindow(event)
    return service.commerce.setCatalogueCartQuantity(
      supplierId.parse(id),
      pegolottiCatalogueCartQuantitySchema.parse(input),
      activeProfile,
      () => assertCartScope(event, service, activeProfile)
    )
  })
  ipcMain.handle(
    'pegolotti:prepareSupplierCartChange',
    async (event, id: unknown, input: unknown, requestedScope: unknown) => {
      const activeProfile = requirePegolottiActiveProfile()
      const service = fromMainWindow(event)
      const fingerprint = pegolottiCartScopeFingerprint.parse(requestedScope)
      const proposal = await service.commerce.prepareCartChange(
        supplierId.parse(id),
        pegolottiCartChangeSchema.parse(input),
        undefined,
        fingerprint ? { profileId: activeProfile, fingerprint } : undefined
      )
      assertCartScope(event, service, activeProfile)
      return proposal
    }
  )
  ipcMain.handle('pegolotti:confirmCartChange', (event, id: unknown) => {
    const activeProfile = requirePegolottiActiveProfile()
    const service = fromMainWindow(event)
    return service.commerce.confirmCartChange(z.uuid().parse(id), () =>
      assertCartScope(event, service, activeProfile)
    )
  })
}
