import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiEasyCmdSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { collectDeclarativePromotions } from './declarative-supplier-promotions'
import { createEasyCmdCatalogueReader, easyCmdCataloguePaths } from './easycmd-catalogue-reader'
import { readEasyCmdInvoices } from './easycmd-invoice-reader'
import { parseSupplierInvoice } from './supplier-invoice-parser'
import { readEasyCmdOrders } from './easycmd-order-reader'
import { isSupplierPortalPushback, withSupplierPortalAccountCheck } from './supplier-portal-pass'
import { createEasyCmdSupplierCatalogue } from './easycmd-supplier-catalogue'
import { createEasyCmdCart } from './easycmd-cart'
import type { createEasyCmdCartSelection } from './easycmd-cart-selection'
import type { EasyCmdDraftDiscarded } from './easycmd-cart-draft'
import {
  SupplierLoginRequired,
  supplierPortalSignIn,
  type SupplierAdapter,
  type SupplierCollectionContext
} from './supplier-adapter'
import type { SupplierPortalSession } from './supplier-portal-session'

export type EasyCmdSupplierTransport = Pick<
  SupplierPortalSession,
  'read' | 'postReadForm' | 'openLogin' | 'openCheckout'
> &
  Partial<
    Pick<
      SupplierPortalSession,
      | 'confirmLoginDestination'
      | 'postCart'
      | 'postJson'
      | 'signInAutomatically'
      | 'persistSession'
      | 'usesNativeSession'
    >
  >

export function createEasyCmdSupplierAdapter(
  id: PegolottiLiveSupplierId,
  { version, name, origin, documents, orderDraft, invoiceLayout }: PegolottiEasyCmdSupplierManifest,
  transport: EasyCmdSupplierTransport,
  selection?: ReturnType<typeof createEasyCmdCartSelection>,
  onDiscarded?: EasyCmdDraftDiscarded,
  preserveEmptyOrderDraft?: string
): SupplierAdapter {
  const reader = createEasyCmdCatalogueReader(origin, {
    readHtml: (path) => transport.read(path),
    postReadForm: (path, body) => transport.postReadForm(path, body)
  })
  const catalogue = createEasyCmdSupplierCatalogue(origin, reader)
  if (orderDraft && (!selection || !transport.postCart || !transport.postJson)) {
    throw new Error('Le brouillon Easy CMD qualifié exige sa sélection et son transport natifs.')
  }
  const ordering =
    orderDraft && selection && transport.postCart && transport.postJson
      ? createEasyCmdCart(
          id,
          origin,
          {
            read: transport.read.bind(transport),
            postCart: transport.postCart.bind(transport),
            postJson: transport.postJson.bind(transport),
            openCheckout: transport.openCheckout.bind(transport)
          },
          reader,
          selection,
          onDiscarded,
          preserveEmptyOrderDraft
        )
      : undefined
  const verifyAccount = async () => {
    const key = await reader.verifyAccount()
    await transport.confirmLoginDestination?.()
    return key
  }
  const requireAccount = async (expected: string | null) => {
    if (!expected || (await withSupplierPortalAccountCheck(expected, verifyAccount)) !== expected) {
      throw new SupplierLoginRequired('Le compte a changé sur le portail fournisseur.')
    }
  }
  async function collectDocuments(revision: number, context: SupplierCollectionContext) {
    const { accountKey, documentDetailLimit, documentOperation } = context
    const { knownOrderDetails, reportReadFailure } = context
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
        detailLimit: documentDetailLimit,
        reportReadFailure: (error) => reportReadFailure?.('orders', error)
      })
      await requireAccount(accountKey)
      const notice = [invoices.notice, history.notice].filter(Boolean).join(' ')
      return {
        invoices: invoices.invoices,
        orders: history.orders,
        orderCoverage: history.orderCoverage,
        ...(notice && { notice })
      }
    } catch (error) {
      reportReadFailure?.('orders', error)
      // Keep the invoices this pass already read; the paused pass resumes the orders.
      if (!isSupplierPortalPushback(error) || !invoices.invoices.length) {
        throw error
      }
      return {
        invoices: invoices.invoices,
        notice: 'Le portail a freiné la lecture : les commandes seront lues à la reprise.'
      }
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
    catalogueRecordsPrices: true,
    invoiceImport: documents?.invoices ? 'portal' : 'manual',
    ...(!documents?.invoices &&
      documents?.invoiceChannel && { invoiceChannel: documents.invoiceChannel }),
    orderHistory: true,
    orderSource: 'portal',
    parseInvoice: (text) => parseSupplierInvoice(id, text, [], invoiceLayout),
    connect: (onReturn) => transport.openLogin(onReturn),
    ...supplierPortalSignIn(transport),
    verifyAccount,
    catalogue,
    ...(ordering && {
      orderEntry: 'direct-order' as const,
      cart: ordering.cart,
      openCheckout: ordering.openCheckout
    }),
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
        if (ordering) {
          return await ordering.openOrderPortal(accountKey, assertCurrent)
        }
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
