import { connectorRouteAddress } from '../../shared/pegolotti-connector-linked-site'
import { distributionChannel } from '../../shared/distribution/distribution-policy'
import { withSupplierPortalAccountCheck } from './supplier-portal-pass'
import { collectDeclarativeSupplierDocuments } from './declarative-supplier-documents'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { manualInvoiceSource } from '../../shared/pegolotti-connector-document-import'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type {
  SupplierAdapter,
  SupplierCataloguePage,
  SupplierCollectionContext
} from './supplier-adapter'
import { SupplierLoginRequired, supplierPortalSignIn } from './supplier-adapter'
import {
  declarativeAccount,
  declarativeCart,
  declarativeCatalogue,
  declarativeDispatchOffer,
  declarativeSupplierFingerprint
} from './declarative-supplier-payloads'
import {
  parseConnectorHtml,
  readConnectorResponse,
  requireSupplierResponse
} from './declarative-supplier-response'
import type { DeclarativeSupplierTransport } from './declarative-supplier-session'
export type { DeclarativeSupplierTransport } from './declarative-supplier-session'
import { collectDeclarativePromotions } from './declarative-supplier-promotions'
import { resolveCurrentDeclarativeOffer } from './declarative-supplier-dispatch-offer'
import { readPrestaShopProtectedPage } from './prestashop-supplier-documents'
import { parseSupplierInvoice } from './supplier-invoice-parser'
import { createPrestaShopCart, withPrestaShopCartProductId } from './prestashop-cart'
import {
  hasPrestaShopCategoryCatalogue,
  readPrestaShopCategoryCatalogue
} from './prestashop-catalogue-traversal'
import { prestaShopCartReadUrl } from './prestashop-cart-routes'
import { SupplierPortalContractError } from './supplier-failure-log'
import { requireDeclarativeSupplierRoute } from './declarative-supplier-route'
import { createDeclarativeSupplierCart } from './declarative-supplier-cart-adapter'
import { createSupplierOrderConditionReader } from './supplier-portal-order-conditions'
import { createSupplierCheckout } from './supplier-portal-checkout'
import { withSupplierCartOrderConditions } from './supplier-cart-order-conditions'
import { declarativeCatalogueProduct } from './declarative-supplier-catalogue-product'
import { connectorProgramReadHolder } from './connector-program-read-cache'
import { isCartAccountChecked, readCartOperationPage } from './supplier-cart-operation-reads'

function withParameter(path: string, key: string, value: string): string {
  return `${path}?${new URLSearchParams([[key, value]])}`
}

export function createDeclarativeSupplierAdapter(
  id: PegolottiLiveSupplierId,
  manifest: PegolottiDeclarativeSupplierManifest,
  transport: DeclarativeSupplierTransport,
  captureProtocolCart?: (cart: SupplierAdapter['cart']) => void
): SupplierAdapter {
  if (manifest.programs && distributionChannel === 'mac-app-store') {
    throw new SupplierPortalContractError(
      'Les programmes fournisseur ne sont pas disponibles dans cette édition.'
    )
  }
  const { name, origin, routes, orderSource } = manifest
  const partial =
    (manifest.mode === 'catalogue-read-only' && manifest.catalogueCoverage !== 'complete') ||
    Boolean(manifest.renderedNetwork?.catalogue)
  const quote = manifest.dispatchOffer
  const invoiceImport = manifest.invoiceImport?.mode ?? 'portal'
  const promotionSource = manifest.promotions?.mode === 'catalogue' ? manifest.promotions : null
  const catalogueCursor = manifest.queryParameters?.catalogueCursor ?? 'cursor'
  const prestaCatalogue = manifest.prestashopCatalogue && {
    ...manifest,
    prestashopCatalogue: manifest.prestashopCatalogue
  }
  const readAccount = async () => {
    if (
      !manifest.programs?.account &&
      (manifest.prestashopDocuments || manifest.prestashopAccount)
    ) {
      const accountUrl = new URL(routes.account, origin)
      const loginUrl = new URL(manifest.loginPath, origin)
      return (
        await readPrestaShopProtectedPage(
          (path, accept) => transport.read(path, accept),
          accountUrl,
          accountUrl.pathname === loginUrl.pathname ? undefined : loginUrl
        )
      ).account
    }
    const account = await readConnectorResponse(
      transport,
      manifest,
      'account',
      connectorRouteAddress(manifest, 'account', routes.account),
      declarativeAccount
    )
    if (
      account.authenticated === false ||
      ((manifest.mode === 'catalogue-read-only' || manifest.programs?.account) &&
        account.authenticated !== true)
    ) {
      throw new SupplierLoginRequired('Reconnecte le compte sur le portail fournisseur.')
    }
    return declarativeSupplierFingerprint(origin, account.id)
  }
  const verifyAccount = async () => {
    const key = await readAccount()
    await transport.confirmLoginDestination?.()
    return key
  }
  const requireAccount = async (expected: string) => {
    if (
      !isCartAccountChecked(id, expected) &&
      (!expected || (await withSupplierPortalAccountCheck(expected, verifyAccount)) !== expected)
    ) {
      throw new SupplierLoginRequired('Le compte a changé sur le portail fournisseur.')
    }
  }
  const orderConditions = createSupplierOrderConditionReader(manifest, transport, requireAccount)
  const prestaCart = manifest.prestashopCart
    ? createPrestaShopCart(id, origin, requireDeclarativeSupplierRoute(manifest, 'cart'), {
        read: (path, accountKey) =>
          readCartOperationPage(path, async () => {
            await requireAccount(accountKey)
            const response = await transport.read(path)
            requireSupplierResponse(response, new URL(manifest.loginPath, origin))
            const expected = prestaShopCartReadUrl(
              path,
              origin,
              requireDeclarativeSupplierRoute(manifest, 'cart')
            )
              ? prestaShopCartReadUrl(
                  response.url,
                  origin,
                  requireDeclarativeSupplierRoute(manifest, 'cart')
                ) !== null
              : response.url === new URL(path, origin).href
            if (!expected || !/^text\/html\b/i.test(response.headers.get('content-type') ?? '')) {
              throw new SupplierPortalContractError(
                'Le document PrestaShop attendu est indisponible.'
              )
            }
            const document = parseConnectorHtml(await response.text())
            await requireAccount(accountKey)
            return document
          }),
        post: transport.postCart?.bind(transport)
      })
    : undefined
  const readPortalCart = async (accountKey: string): Promise<PegolottiSupplierCart> => {
    if (prestaCart && !manifest.programs?.cart) {
      return prestaCart.read(accountKey)
    }
    await requireAccount(accountKey)
    const cart = await readConnectorResponse(
      transport,
      manifest,
      'cart',
      connectorRouteAddress(manifest, 'cart', requireDeclarativeSupplierRoute(manifest, 'cart')),
      declarativeCart
    )
    await requireAccount(accountKey)
    if (new Set(cart.lines.map(({ id }) => id)).size !== cart.lines.length) {
      throw new Error('Le panier contient plusieurs lignes avec le même identifiant.')
    }
    return { ...cart, supplierId: id }
  }
  const readProtocolCart = (accountKey: string) =>
    readCartOperationPage(`cart:${accountKey}`, () => readPortalCart(accountKey))
  captureProtocolCart?.(
    prestaCart ?? createDeclarativeSupplierCart(manifest, transport, readProtocolCart)
  )
  const readCart = async (accountKey: string) =>
    orderConditions.read(await readProtocolCart(accountKey), accountKey)

  const collectDocuments = (revision: number, context: SupplierCollectionContext) =>
    collectDeclarativeSupplierDocuments(id, manifest, transport, revision, context, requireAccount)

  const catalogueReadHolder = connectorProgramReadHolder()
  async function catalogue(
    accountKey: string,
    cursor: string | null
  ): Promise<SupplierCataloguePage> {
    if (partial && cursor !== null) {
      throw new SupplierPortalContractError('La pagination rendue du catalogue n’est pas vérifiée.')
    }
    await requireAccount(accountKey)
    const route = connectorRouteAddress(manifest, 'catalogue', routes.catalogue)
    const path = cursor === null ? route : withParameter(route, catalogueCursor, cursor)
    if (manifest.prestashopAccount && !transport.readPrestaShopCatalogue) {
      throw new SupplierPortalContractError(
        'La lecture native du catalogue PrestaShop est indisponible.'
      )
    }
    const catalogueReads = catalogueReadHolder.take(accountKey, cursor === null)
    const page: SupplierCataloguePage = await (
      manifest.prestashopAccount && transport.readPrestaShopCatalogue
        ? transport.readPrestaShopCatalogue(accountKey, cursor)
        : prestaCatalogue
          ? readPrestaShopCategoryCatalogue(transport, prestaCatalogue, cursor, catalogueReads)
          : readConnectorResponse(
              transport,
              manifest,
              'catalogue',
              path,
              declarativeCatalogue,
              catalogueReads
            )
    ).catch((error: unknown) => {
      catalogueReadHolder.settle(catalogueReads, false)
      throw error
    })
    catalogueReadHolder.settle(catalogueReads, !partial && page.nextCursor !== null)
    await requireAccount(accountKey)
    return {
      ...page,
      ...(partial && { nextCursor: null }),
      ...((partial || !prestaCatalogue) &&
        (hasPrestaShopCategoryCatalogue(manifest) || partial) && {
          incomplete: true,
          partialReason: 'portal-limit'
        }),
      products: page.products.map((product) => declarativeCatalogueProduct(manifest, product))
    }
  }

  return {
    id,
    name,
    description:
      manifest.mode === 'catalogue-read-only'
        ? name
        : 'Catalogue, achats et panier du portail fournisseur.',
    catalogueImageOrigin: origin,
    catalogueMetadata: {
      photos: manifest.mode === 'catalogue-read-only' ? 'unavailable' : 'published',
      ...(promotionSource && { promotions: 'product-indicator' })
    },
    invoiceImport,
    ...manualInvoiceSource(manifest.invoiceImport),
    orderHistory: orderSource === 'portal',
    orderSource,
    parseInvoice: (text) => parseSupplierInvoice(id, text, manifest.invoiceLayout),
    catalogueSourceVersion: manifest.version,
    ...(promotionSource && { cataloguePromotionCoverage: promotionSource.coverage }),
    catalogueStockPublished: manifest.mode !== 'catalogue-read-only',
    catalogueRecordsPrices: true,
    connect: (onReturn) => transport.openLogin(onReturn),
    ...supplierPortalSignIn(transport),
    verifyAccount,
    openCataloguePreview:
      manifest.portalPreview?.kind === 'html'
        ? transport.openCataloguePreview?.bind(transport)
        : undefined,
    openCheckout: createSupplierCheckout(
      manifest,
      transport,
      readCart,
      orderConditions.checkoutPath
    ),
    catalogue,
    readDispatchOffer: quote
      ? async (accountKey, product) => {
          if (product.supplierId !== id) {
            throw new Error('La référence appartient à un autre fournisseur.')
          }
          await requireAccount(accountKey)
          const offer = await readConnectorResponse(
            transport,
            manifest,
            'offer',
            withParameter(quote.path, quote.referenceParameter, product.id),
            declarativeDispatchOffer
          )
          await requireAccount(accountKey)
          return resolveCurrentDeclarativeOffer(
            origin,
            product,
            manifest.prestashopCart
              ? { ...offer, product: withPrestaShopCartProductId(offer.product) }
              : offer
          )
        }
      : undefined,
    promotions: promotionSource
      ? (accountKey, signal) =>
          collectDeclarativePromotions(
            (cursor) => catalogue(accountKey, cursor),
            promotionSource.coverage,
            signal,
            catalogue
          )
      : undefined,
    collectDocuments,
    async collect(revision, context) {
      return { prices: [], ...(await collectDocuments(revision, context)) }
    },
    ...(manifest.orderEntry && { orderEntry: manifest.orderEntry }),
    cart:
      prestaCart && !manifest.programs?.cart && !manifest.programs?.cartChange
        ? withSupplierCartOrderConditions(prestaCart, orderConditions.read)
        : createDeclarativeSupplierCart(manifest, transport, readCart)
  }
}
