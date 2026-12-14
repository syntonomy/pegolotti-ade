import { setTimeout as delay } from 'node:timers/promises'
import { isSupplierPortalPushback, withSupplierPortalAccountCheck } from './supplier-portal-pass'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiOdooSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { OdooReadProfile } from './odoo-read-profile'
import { parseOdooCatalogue } from './odoo-catalogue'
import { createOdooCart } from './odoo-cart'
import { readOdooCataloguePage } from './odoo-catalogue-import'
import { readOdooDispatchOffer } from './odoo-dispatch'
import { collectOdooInvoices } from './odoo-invoice-collection'
import { collectOdooPromotions } from './odoo-promotions'
import {
  odooTransportPortal,
  readOdooPage,
  verifyOdooAccount,
  type OdooTransport
} from './odoo-portal-read'
import {
  SupplierLoginRequired,
  supplierPortalSignIn,
  type SupplierAdapter,
  type SupplierCollectionContext,
  type SupplierInvoice,
  type SupplierPrice
} from './supplier-adapter'
import { SupplierPortalContractError } from './supplier-failure-log'
import { readOdooSupplierInvoice } from './supplier-invoice-parser'
import type { PegolottiSupplierOrderRequirement } from '../../shared/pegolotti-supplier-order-requirements'
import { createSupplierOrderConditionReader } from './supplier-portal-order-conditions'
import { createSupplierCheckout } from './supplier-portal-checkout'
import { withSupplierCartOrderConditions } from './supplier-cart-order-conditions'

// A safety bound against looping portals; a healthy catalogue ends long before.
const maximumCataloguePages = 1_000
const requestSpacing = 250
type CheckoutPaths = { cartPath?: string; reviewPath: string }

async function collectCatalogue(
  transport: OdooTransport,
  key: string,
  profile?: OdooReadProfile
): Promise<{
  prices: SupplierPrice[]
  incomplete: boolean
}> {
  const prices = new Map<string, SupplierPrice>()
  const conflicts = new Set<string>()
  const portal = odooTransportPortal(transport)
  let path: string | null = portal.routes.catalogue
  let incomplete = false
  for (let page = 1; path && page <= maximumCataloguePages; page++) {
    let document: Awaited<ReturnType<typeof readOdooPage>>
    try {
      document = await readOdooPage(transport, path, key)
    } catch (error) {
      // A paused pass keeps the prices already read; the resume reads the catalogue again.
      if (prices.size && isSupplierPortalPushback(error)) {
        break
      }
      throw error
    }
    const batch = parseOdooCatalogue(document, page, portal, profile)
    if (!batch.recognized) {
      throw new SupplierPortalContractError(`Le catalogue ${portal.name} a changé de format.`)
    }
    incomplete ||= batch.skipped > 0
    for (const price of batch.prices) {
      const previous = prices.get(price.reference)
      if (
        previous &&
        (previous.amountCents !== price.amountCents ||
          previous.taxBasis !== price.taxBasis ||
          previous.promotion !== price.promotion)
      ) {
        conflicts.add(price.reference)
      }
      prices.set(price.reference, price)
    }
    path = batch.nextPath
    if (path) {
      await delay(requestSpacing)
    }
  }
  for (const id of conflicts) {
    prices.delete(id)
  }
  if (!prices.size) {
    throw new Error(`Aucun prix en euros n’a pu être lu dans le catalogue ${portal.name}.`)
  }
  return {
    prices: [...prices.values()],
    incomplete: incomplete || Boolean(path) || conflicts.size > 0
  }
}

export function buildOdooSupplierAdapter(
  transport: OdooTransport,
  id: PegolottiLiveSupplierId,
  profile?: OdooReadProfile,
  checkout?: CheckoutPaths,
  orderRequirements?: readonly PegolottiSupplierOrderRequirement[],
  captureProtocolCart?: (cart: NonNullable<SupplierAdapter['cart']>) => void
): SupplierAdapter {
  const portal = odooTransportPortal(transport)
  const { name, origin } = portal
  const nativeCart = transport.postJson ? createOdooCart(transport, id) : undefined
  if (nativeCart) {
    captureProtocolCart?.(nativeCart)
  }
  const orderPortal = {
    origin,
    routes: { cart: portal.routes.cart },
    checkout: checkout && { state: 'supported' as const, ...checkout },
    orderRequirements
  }
  const orderConditions = createSupplierOrderConditionReader(
    orderPortal,
    transport,
    verifyCollectionAccount
  )
  const cart = withSupplierCartOrderConditions(nativeCart, orderConditions.read)
  async function verifyCollectionAccount(accountKey: string): Promise<void> {
    if (
      (await withSupplierPortalAccountCheck(accountKey, () => verifyOdooAccount(transport))) !==
      accountKey
    ) {
      throw new SupplierLoginRequired(`Le compte ${name} a changé pendant la collecte.`)
    }
  }
  async function collectDocuments(
    _revision: number,
    {
      accountKey,
      knownInvoices,
      downloadInvoice,
      deferredInvoiceFiles,
      reportReadFailure
    }: SupplierCollectionContext
  ) {
    if (!accountKey) {
      throw new SupplierLoginRequired(`La connexion ${name} doit être confirmée.`)
    }
    const reportFailure = (error: unknown) => reportReadFailure?.('invoice-list', error)
    const documents = await collectOdooInvoices(
      transport,
      id,
      accountKey,
      knownInvoices,
      downloadInvoice,
      deferredInvoiceFiles,
      profile?.documents,
      reportFailure
    ).catch((error: unknown) => {
      reportFailure(error)
      throw error
    })
    await verifyCollectionAccount(accountKey)
    return {
      invoices: documents.invoices,
      notice: documents.deferred
        ? 'Le portail a freiné la lecture : les factures restantes seront lues à la reprise.'
        : documents.incomplete
          ? 'Certaines factures restent à récupérer.'
          : undefined
    }
  }
  return {
    catalogueMetadata: { photos: 'published', promotions: 'product-indicator' },
    catalogueStockPublished: Boolean(transport.postJson),
    catalogueImageOrigin: origin,
    id,
    name,
    description: `Catalogue professionnel et factures PDF du portail ${name}`,
    invoiceImport: 'portal',
    orderSource: 'invoice',
    connect: (onReturn) => transport.openLogin(onReturn),
    ...supplierPortalSignIn(transport),
    verifyAccount: async () => {
      const key = await verifyOdooAccount(transport)
      await transport.confirmLoginDestination?.()
      return key
    },
    catalogue: (accountKey, cursor, sources) =>
      readOdooCataloguePage(transport, accountKey, cursor, profile, sources),
    readDispatchOffer: transport.postJson
      ? (accountKey, product) => readOdooDispatchOffer(transport, accountKey, product, id)
      : undefined,
    promotions: (accountKey, signal) =>
      collectOdooPromotions(transport, accountKey, signal, profile),
    cart,
    openCheckout:
      cart &&
      createSupplierCheckout(orderPortal, transport, cart.read, orderConditions.checkoutPath),
    collectDocuments,
    async collect(revision, context) {
      const { accountKey, reportCatalogueFailure } = context
      if (!accountKey) {
        throw new SupplierLoginRequired(`La connexion ${name} doit être vérifiée.`)
      }
      const notice: string[] = []
      const result = { prices: [] as SupplierPrice[], invoices: [] as SupplierInvoice[] }
      let successfulReads = 0
      let documentsRead = false
      try {
        const catalogue = await collectCatalogue(transport, accountKey, profile)
        result.prices = catalogue.prices
        successfulReads++
        if (catalogue.incomplete) {
          notice.push(`Certains tarifs ${name} sont indisponibles sur le relevé de prix.`)
        }
      } catch (error) {
        if (error instanceof SupplierLoginRequired) {
          throw error
        }
        reportCatalogueFailure?.(error)
        notice.push(`Le relevé des prix ${name} n’a pas abouti.`)
      }
      try {
        const documents = await collectDocuments(revision, context)
        result.invoices = documents.invoices
        successfulReads++
        documentsRead = true
        if (documents.notice) {
          notice.push(documents.notice)
        }
      } catch (error) {
        if (error instanceof SupplierLoginRequired) {
          throw error
        }
        notice.push(`La liste de factures ${name} n’a pas pu être lue.`)
      }
      if (!documentsRead) {
        await verifyCollectionAccount(accountKey)
      }
      if (!successfulReads) {
        throw new Error(notice.join(' '))
      }
      return { ...result, notice: notice.length ? notice.join(' ') : undefined }
    }
  }
}

export function createOdooSupplierAdapter(
  manifest: PegolottiOdooSupplierManifest,
  id: PegolottiLiveSupplierId,
  transport: Omit<OdooTransport, 'odooPortal'>,
  captureProtocolCart?: (cart: NonNullable<SupplierAdapter['cart']>) => void
): SupplierAdapter {
  const scoped = {
    odooPortal: manifest,
    openLogin: transport.openLogin.bind(transport),
    read: transport.read.bind(transport),
    readRenderedDocument: transport.readRenderedDocument?.bind(transport),
    postJson: transport.postJson?.bind(transport),
    openCheckout: transport.openCheckout?.bind(transport),
    confirmLoginDestination: transport.confirmLoginDestination?.bind(transport),
    ...supplierPortalSignIn(transport)
  }
  return {
    ...buildOdooSupplierAdapter(
      scoped,
      id,
      undefined,
      manifest.checkout?.state === 'supported' ? manifest.checkout : undefined,
      manifest.orderRequirements,
      captureProtocolCart
    ),
    catalogueSourceVersion: manifest.version,
    openCataloguePreview:
      manifest.portalPreview?.kind === 'odoo'
        ? transport.openCataloguePreview?.bind(transport)
        : undefined,
    parseInvoice: (content) =>
      readOdooSupplierInvoice(manifest.invoiceIssuer, content, manifest.invoiceLayout)
  }
}
