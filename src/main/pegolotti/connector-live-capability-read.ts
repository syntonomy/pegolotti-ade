import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiConnectorLiveReadProof } from '../../shared/pegolotti-connector-recipe-proof'
import type {
  SupplierAdapter,
  SupplierCatalogueProduct,
  SupplierCollectionContext,
  SupplierPromotionCollection
} from './supplier-adapter'
import { connectorManifestId } from './connector-activation-record'
import { SupplierPortalContractError } from './supplier-failure-log'
import { readSupplierPortalPdf } from './supplier-portal-pdf'
import { sameSupplierOrigin } from './supplier-portal-origin'
import { ConnectorPromotionCoverageFailure } from './connector-promotion-coverage'
import { ConnectorLiveReadBudgetExceeded } from './connector-live-read-budget'
import {
  connectorLiveReadFailure,
  withConnectorLiveReadStage,
  type ConnectorLiveReadProgress
} from './connector-recipe-diagnostic'

type CapabilityReadProof = Pick<
  PegolottiConnectorLiveReadProof,
  'ordersRead' | 'invoicesRead' | 'offerRead' | 'promotionsRead'
>

export async function withConnectorLiveReadDeadline<T>(
  deadline: number | (() => number),
  read: () => Promise<T>,
  onTimeout: (error: SupplierPortalContractError) => SupplierPortalContractError = (error) => error
): Promise<T> {
  const current = typeof deadline === 'number' ? () => deadline : deadline
  if (current() - Date.now() <= 0) {
    throw onTimeout(new ConnectorLiveReadBudgetExceeded())
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      read(),
      new Promise<never>((_resolve, reject) => {
        const arm = () => {
          const remaining = current() - Date.now()
          if (remaining <= 0) {
            reject(onTimeout(new ConnectorLiveReadBudgetExceeded()))
            return
          }
          timer = setTimeout(arm, remaining)
        }
        arm()
      })
    ])
  } finally {
    if (timer) {
      clearTimeout(timer)
    }
  }
}

export async function readConnectorLiveCapabilities(
  manifest: PegolottiConnectorManifest,
  adapter: SupplierAdapter,
  accountKey: string,
  product: SupplierCatalogueProduct | undefined,
  assertCurrent: () => void,
  deadline: number,
  progress?: ConnectorLiveReadProgress,
  cataloguePromotions?: SupplierPromotionCollection,
  catalogueProducts?: readonly SupplierCatalogueProduct[]
): Promise<CapabilityReadProof> {
  const proof: CapabilityReadProof = {}
  const readStage = progress?.read ?? withConnectorLiveReadStage
  const collectDocuments = adapter.collectDocuments?.bind(adapter)
  const readDispatchOffer = adapter.readDispatchOffer?.bind(adapter)
  const promotions = adapter.promotions?.bind(adapter)
  const assertActive = () => {
    assertCurrent()
    if (Date.now() >= deadline) {
      throw new ConnectorLiveReadBudgetExceeded()
    }
  }
  const orders = manifest.orderSource === 'portal'
  const invoices = manifest.version === 2 || (manifest.invoiceImport?.mode ?? 'portal') === 'portal'
  let sampledPdf = false
  let pdfsVerified = 0
  let deferredPdfReads = 0
  let documentFailure: { error: unknown } | undefined
  const context = (
    documentOperation: SupplierCollectionContext['documentOperation']
  ): SupplierCollectionContext => ({
    accountKey,
    documentOperation,
    documentDetailLimit: 3,
    knownInvoices: new Set<string>(),
    knownOrderDetails: new Set<string>(),
    deferredInvoiceFiles: new Set<string>(),
    reportReadFailure(operation, error) {
      // PrestaShop reports null download permits; later PDFs are deliberately deferred here.
      if (
        operation === 'invoice-list' &&
        deferredPdfReads > 0 &&
        error instanceof Error &&
        error.message === 'Le portail n’a pas encore publié le document attendu.'
      ) {
        return
      }
      documentFailure ??= { error }
    },
    async downloadInvoice(request) {
      assertActive()
      if (documentOperation !== 'invoice-list' || sampledPdf) {
        deferredPdfReads++
        return null
      }
      sampledPdf = true
      try {
        const response = await request()
        assertActive()
        const url = sameSupplierOrigin(response.url, manifest.origin)
        const bytes = url && (await readSupplierPortalPdf(response, url))
        assertActive()
        if (!bytes) {
          throw new SupplierPortalContractError(
            'Le PDF échantillonné du fournisseur est invalide ou trop volumineux.'
          )
        }
        pdfsVerified++
        const checked = new Response(new Uint8Array(bytes), {
          status: response.status,
          headers: response.headers
        })
        Object.defineProperties(checked, {
          url: { value: response.url },
          redirected: { value: false }
        })
        return checked
      } catch (error) {
        documentFailure ??= { error }
        throw error
      }
    }
  })
  if ((orders || invoices) && !collectDocuments) {
    throw connectorLiveReadFailure(
      orders ? 'orders' : 'invoices',
      new SupplierPortalContractError('La lecture des documents annoncés est indisponible.')
    )
  }
  if (orders && collectDocuments) {
    await readStage('orders', async () => {
      assertActive()
      const result = await collectDocuments(0, context('orders'))
      assertActive()
      if (documentFailure) {
        throw documentFailure.error
      }
      if (!Array.isArray(result.orders)) {
        throw new SupplierPortalContractError(
          'La lecture des commandes annoncées n’a pas renvoyé de liste.'
        )
      }
      proof.ordersRead = {
        listed: result.orders.length,
        detailed: result.orders.filter((order) => order.detailsStatus === 'available').length,
        lines: result.orders.reduce((total, order) => total + order.lines.length, 0),
        sampled: true
      }
    })
  }
  if (invoices && collectDocuments) {
    await readStage('invoices', async () => {
      assertActive()
      const result = await collectDocuments(0, context('invoice-list'))
      assertActive()
      if (documentFailure) {
        throw documentFailure.error
      }
      proof.invoicesRead = {
        documents: result.invoices.length,
        pdfsVerified,
        deferredPdfReads,
        sampled: true
      }
    })
  }
  if (manifest.version === 1 && manifest.dispatchOffer && !readDispatchOffer) {
    throw connectorLiveReadFailure(
      'offer',
      new SupplierPortalContractError('La lecture de l’offre annoncée est indisponible.')
    )
  }
  if (readDispatchOffer) {
    await readStage('offer', async () => {
      assertActive()
      if (!product) {
        throw new SupplierPortalContractError(
          'Aucune référence réelle ne permet de vérifier l’offre.'
        )
      }
      const offer = await readDispatchOffer(accountKey, {
        ...product,
        supplierId: connectorManifestId(manifest),
        observedAt: new Date().toISOString()
      })
      assertActive()
      if (offer.product.id !== product.id || offer.product.supplierId !== adapter.id) {
        throw new SupplierPortalContractError(
          'L’offre ne correspond pas à la référence réelle vérifiée.'
        )
      }
      proof.offerRead = { products: 1, sampled: true }
    })
  }
  if (manifest.version === 1 && manifest.promotions?.mode === 'catalogue' && !promotions) {
    throw connectorLiveReadFailure(
      'promotions',
      new SupplierPortalContractError('La lecture des promotions annoncées est indisponible.')
    )
  }
  if (promotions) {
    await readStage('promotions', async () => {
      assertActive()
      const result =
        manifest.version === 1 && manifest.promotions?.mode === 'catalogue' && cataloguePromotions
          ? cataloguePromotions
          : await promotions(accountKey, AbortSignal.timeout(Math.max(1, deadline - Date.now())))
      assertActive()
      if (
        manifest.version === 1 &&
        manifest.promotions?.mode === 'catalogue' &&
        manifest.promotions.coverage === 'listed' &&
        result.coverage !== 'listed'
      ) {
        throw new ConnectorPromotionCoverageFailure(result, catalogueProducts)
      }
      proof.promotionsRead = {
        products: result.products.length,
        coverage: result.coverage,
        sampled: true
      }
    })
  }
  return proof
}
