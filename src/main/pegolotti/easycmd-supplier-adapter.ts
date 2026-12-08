import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiEasyCmdSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { collectDeclarativePromotions } from './declarative-supplier-promotions'
import { createEasyCmdCatalogueReader, easyCmdCataloguePaths } from './easycmd-catalogue-reader'
import { readEasyCmdInvoices } from './easycmd-invoice-reader'
import { readEasyCmdOrders } from './easycmd-order-reader'
import { createEasyCmdSupplierCatalogue } from './easycmd-supplier-catalogue'
import {
  SupplierLoginRequired,
  type SupplierAdapter,
  type SupplierCollectionContext
} from './supplier-adapter'
import type { SupplierPortalSession } from './supplier-portal-session'

export type EasyCmdSupplierTransport = Pick<
  SupplierPortalSession,
  'read' | 'postReadForm' | 'openLogin' | 'openCheckout'
> &
  Partial<Pick<SupplierPortalSession, 'confirmLoginDestination'>>

export function createEasyCmdSupplierAdapter(
  id: PegolottiLiveSupplierId,
  { version, name, origin, documents }: PegolottiEasyCmdSupplierManifest,
  transport: EasyCmdSupplierTransport
): SupplierAdapter {
  const reader = createEasyCmdCatalogueReader(origin, {
    readHtml: (path) => transport.read(path),
    postReadForm: (path, body) => transport.postReadForm(path, body)
  })
  const catalogue = createEasyCmdSupplierCatalogue(origin, reader)
  const verifyAccount = async () => {
    const key = await reader.verifyAccount()
    await transport.confirmLoginDestination?.()
    return key
  }
  const requireAccount = async (expected: string | null) => {
    if (!expected || (await verifyAccount()) !== expected) {
      throw new SupplierLoginRequired('Le compte a changé sur le portail fournisseur.')
    }
  }
  async function collectDocuments(revision: number, context: SupplierCollectionContext) {
    const { accountKey, documentOperation, knownOrderDetails, reportReadFailure } = context
    await requireAccount(accountKey)
    let invoices: Awaited<ReturnType<typeof readEasyCmdInvoices>> = { invoices: [] }
    if (documents?.invoices && documentOperation !== 'orders') {
      try {
        invoices = await readEasyCmdInvoices(
          id,
          origin,
          documents.invoices,
          (path, accept) => transport.read(path, accept),
          context
        )
      } catch (error) {
        reportReadFailure?.('invoice-list', error)
        if (error instanceof SupplierLoginRequired || documentOperation === 'invoice-list') {
          throw error
        }
        invoices = { invoices: [], notice: 'Les factures du portail restent indisponibles.' }
      }
    }
    if (documentOperation === 'invoice-list') {
      await requireAccount(accountKey)
      return invoices
    }
    try {
      const history = await readEasyCmdOrders(origin, (path) => transport.read(path), {
        revision,
        knownOrderDetails,
        reportReadFailure: (error) => reportReadFailure?.('orders', error)
      })
      await requireAccount(accountKey)
      const notice = [invoices.notice, history.notice].filter(Boolean).join(' ')
      return { invoices: invoices.invoices, orders: history.orders, ...(notice && { notice }) }
    } catch (error) {
      reportReadFailure?.('orders', error)
      throw error
    }
  }
  return {
    id,
    name,
    description: 'Catalogue et commandes du portail Easy CMD.',
    catalogueImageOrigin: origin,
    catalogueMetadata: { photos: 'published', promotions: 'product-indicator' },
    catalogueSourceVersion: version,
    cataloguePromotionCoverage: 'listed',
    invoiceImport: documents?.invoices ? 'portal' : 'manual',
    orderHistory: true,
    orderSource: 'portal',
    connect: (onReturn) => transport.openLogin(onReturn),
    verifyAccount,
    catalogue,
    promotions(accountKey, signal) {
      return collectDeclarativePromotions(
        (cursor) => catalogue(accountKey, cursor),
        'listed',
        signal
      )
    },
    collectDocuments,
    async collect(revision, context) {
      return { prices: [], ...(await collectDocuments(revision, context)) }
    },
    async openOrderPortal(accountKey, assertCurrent) {
      assertCurrent()
      try {
        await requireAccount(accountKey)
      } catch (error) {
        if (error instanceof SupplierLoginRequired) {
          return { status: 'session-required' }
        }
        throw error
      }
      assertCurrent()
      const url = new URL(easyCmdCataloguePaths.preparation, origin).href
      await transport.openCheckout({ cartUrl: url }, assertCurrent)
      return { status: 'opened' }
    }
  }
}
