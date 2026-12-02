import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import { pegolottiCartChangeSchema } from '../../shared/pegolotti-cart-schema'
import type {
  SupplierAdapter,
  SupplierCataloguePage,
  SupplierCollectionContext,
  SupplierDocumentOperation
} from './supplier-adapter'
import { SupplierLoginRequired } from './supplier-adapter'
import {
  declarativeAccount,
  declarativeCart,
  declarativeCatalogue,
  declarativeDispatchOffer,
  declarativeOrders,
  declarativeSupplierFingerprint,
  declarativeSupplierProductUrl
} from './declarative-supplier-payloads'
import { assertPegolottiCartQuantity } from './supplier-cart-expectation'
import {
  declarativeCartQuantities,
  expectedDeclarativeCartChange
} from './declarative-supplier-cart'
import {
  parseConnectorHtml,
  readConnectorResponse,
  requireSupplierResponse
} from './declarative-supplier-response'
import { connectorCartWrite } from './declarative-supplier-cart-write'
import { readDeclarativeSupplierInvoices } from './declarative-supplier-invoice-downloads'
import type { DeclarativeSupplierSession } from './declarative-supplier-session'
import { collectDeclarativePromotions } from './declarative-supplier-promotions'
import { resolveCurrentDeclarativeOffer } from './declarative-supplier-dispatch-offer'
import { resolveSupplierStockEvidence } from './supplier-stock-evidence'
import {
  collectPrestaShopDocuments,
  readPrestaShopProtectedPage
} from './prestashop-supplier-documents'
import { createPrestaShopCart, withPrestaShopCartProductId } from './prestashop-cart'
import {
  hasPrestaShopCategoryCatalogue,
  readPrestaShopCategoryCatalogue
} from './prestashop-catalogue-traversal'
import { prestaShopCartReadUrl } from './prestashop-cart-routes'
import { SupplierPortalContractError } from './supplier-failure-log'

export type DeclarativeSupplierTransport = Pick<
  DeclarativeSupplierSession,
  'openLogin' | 'readJson' | 'read' | 'postJson'
> &
  Partial<Pick<DeclarativeSupplierSession, 'postCart' | 'openCataloguePreview' | 'openCheckout'>>

function withParameter(path: string, key: string, value: string): string {
  return `${path}?${new URLSearchParams([[key, value]])}`
}

export function createDeclarativeSupplierAdapter(
  id: PegolottiLiveSupplierId,
  manifest: PegolottiDeclarativeSupplierManifest,
  transport: DeclarativeSupplierTransport
): SupplierAdapter {
  const { name, origin, routes, orderSource } = manifest
  const checkout = manifest.checkout
  const openCheckout = transport.openCheckout?.bind(transport)
  const quote = manifest.dispatchOffer
  const invoiceImport = manifest.invoiceImport?.mode ?? 'portal'
  const promotionSource = manifest.promotions?.mode === 'catalogue' ? manifest.promotions : null
  const catalogueCursor = manifest.queryParameters?.catalogueCursor ?? 'cursor'
  const prestaCatalogue = manifest.prestashopCatalogue && {
    ...manifest,
    prestashopCatalogue: manifest.prestashopCatalogue
  }
  const verifyAccount = async () => {
    if (manifest.prestashopDocuments) {
      return (
        await readPrestaShopProtectedPage(
          (path, accept) => transport.read(path, accept),
          new URL(routes.account, origin),
          new URL(manifest.loginPath, origin)
        )
      ).account
    }
    const account = await readConnectorResponse(
      transport,
      manifest,
      'account',
      routes.account,
      declarativeAccount
    )
    if (account.authenticated === false) {
      throw new SupplierLoginRequired('Reconnecte le compte sur le portail fournisseur.')
    }
    return declarativeSupplierFingerprint(origin, account.id)
  }
  const requireAccount = async (expected: string) => {
    if (!expected || (await verifyAccount()) !== expected) {
      throw new SupplierLoginRequired('Le compte a changé sur le portail fournisseur.')
    }
  }
  const prestaCart = manifest.prestashopCart
    ? createPrestaShopCart(id, origin, routes.cart, {
        read: async (path, accountKey) => {
          await requireAccount(accountKey)
          const response = await transport.read(path)
          requireSupplierResponse(response, new URL(manifest.loginPath, origin))
          const expected =
            path === routes.cart
              ? prestaShopCartReadUrl(response.url, origin, routes.cart) !== null
              : response.url === new URL(path, origin).href
          if (!expected || !/^text\/html\b/i.test(response.headers.get('content-type') ?? '')) {
            throw new SupplierPortalContractError(
              'Le document PrestaShop attendu est indisponible.'
            )
          }
          const document = parseConnectorHtml(await response.text())
          await requireAccount(accountKey)
          return document
        },
        post: transport.postCart?.bind(transport)
      })
    : undefined
  const readCart = async (accountKey: string): Promise<PegolottiSupplierCart> => {
    if (prestaCart) {
      return prestaCart.read(accountKey)
    }
    await requireAccount(accountKey)
    const cart = await readConnectorResponse(
      transport,
      manifest,
      'cart',
      routes.cart,
      declarativeCart
    )
    await requireAccount(accountKey)
    if (new Set(cart.lines.map(({ id }) => id)).size !== cart.lines.length) {
      throw new Error('Le panier contient plusieurs lignes avec le même identifiant.')
    }
    return { ...cart, supplierId: id }
  }

  async function collectDocuments(_revision: number, context: SupplierCollectionContext) {
    const { accountKey, documentOperation, reportReadFailure } = context
    if (!accountKey) {
      throw new SupplierLoginRequired('Connecte ce fournisseur avant le premier relevé.')
    }
    const reportFailure =
      (operation: SupplierDocumentOperation) =>
      (error: unknown): never => {
        reportReadFailure?.(operation, error)
        throw error
      }
    await requireAccount(accountKey)
    if (manifest.prestashopDocuments) {
      const documents = await collectPrestaShopDocuments(
        id,
        manifest,
        (path, accept) => transport.read(path, accept),
        accountKey,
        _revision,
        context
      ).catch(reportFailure(documentOperation ?? 'orders'))
      await requireAccount(accountKey)
      return documents
    }
    const purchases =
      orderSource === 'portal' && documentOperation !== 'invoice-list'
        ? await readConnectorResponse(
            transport,
            manifest,
            'orders',
            routes.orders,
            declarativeOrders
          ).catch(reportFailure('orders'))
        : undefined
    const documents =
      invoiceImport === 'portal' && documentOperation !== 'orders'
        ? await readDeclarativeSupplierInvoices(id, manifest, transport, context).catch(
            reportFailure('invoice-list')
          )
        : undefined
    await requireAccount(accountKey)
    return {
      invoices: documents?.invoices ?? [],
      orders: purchases?.orders.map((order) => ({
        ...order,
        currency: 'EUR' as const,
        source: 'portal' as const,
        sourceUrl: declarativeSupplierProductUrl(origin, order.sourceUrl) ?? undefined
      })),
      notice: documents?.incomplete ? 'Certaines factures restent à télécharger.' : undefined
    }
  }

  async function catalogue(
    accountKey: string,
    cursor: string | null
  ): Promise<SupplierCataloguePage> {
    await requireAccount(accountKey)
    const path =
      cursor === null ? routes.catalogue : withParameter(routes.catalogue, catalogueCursor, cursor)
    const page: SupplierCataloguePage = prestaCatalogue
      ? await readPrestaShopCategoryCatalogue(transport, prestaCatalogue, cursor)
      : await readConnectorResponse(transport, manifest, 'catalogue', path, declarativeCatalogue)
    await requireAccount(accountKey)
    return {
      ...page,
      ...(!prestaCatalogue &&
        hasPrestaShopCategoryCatalogue(manifest) && {
          incomplete: true,
          partialReason: 'portal-limit'
        }),
      products: page.products.map((product) => ({
        ...(manifest.prestashopCart ? withPrestaShopCartProductId(product) : product),
        ...(product.stockEvidence && {
          availability: resolveSupplierStockEvidence(
            product.stockEvidence,
            product.availability ?? 'unknown',
            null
          ).availability
        }),
        sourceUrl: declarativeSupplierProductUrl(origin, product.sourceUrl),
        imageUrl: declarativeSupplierProductUrl(origin, product.imageUrl),
        ...(promotionSource &&
          product.promotion === 'active' && {
            promotionEvidence: {
              kind: 'supplier-listing',
              label: 'Promotion signalée dans le catalogue'
            }
          })
      }))
    }
  }

  return {
    id,
    name,
    description: 'Catalogue, achats et panier du portail fournisseur.',
    catalogueImageOrigin: origin,
    catalogueMetadata: {
      photos: 'published',
      ...(promotionSource && { promotions: 'product-indicator' })
    },
    invoiceImport,
    orderHistory: orderSource === 'portal',
    orderSource,
    catalogueSourceVersion: manifest.version,
    catalogueStockPublished: true,
    connect: (onReturn) => transport.openLogin(onReturn),
    verifyAccount,
    openCataloguePreview:
      manifest.portalPreview?.kind === 'html'
        ? transport.openCataloguePreview?.bind(transport)
        : undefined,
    openCheckout:
      checkout?.state === 'supported' && openCheckout
        ? async (accountKey, assertCurrent) => {
            assertCurrent()
            const cart = await readCart(accountKey)
            if (!cart.lines.some(({ quantity }) => quantity > 0)) {
              throw new Error('Le panier fournisseur est vide.')
            }
            assertCurrent()
            return openCheckout(
              {
                cartUrl: new URL(checkout.cartPath ?? routes.cart, origin).href,
                reviewUrl: new URL(checkout.reviewPath, origin).href
              },
              assertCurrent
            )
          }
        : undefined,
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
            signal
          )
      : undefined,
    collectDocuments,
    async collect(revision, context) {
      return { prices: [], ...(await collectDocuments(revision, context)) }
    },
    cart: prestaCart ?? {
      read: readCart,
      canChangeVariant: manifest.cartVariants === undefined,
      async change(accountKey, input, _product, expected, authorizeWrite) {
        const change = pegolottiCartChangeSchema.parse(input)
        if (change.kind === 'set-variant' && manifest.cartVariants !== undefined) {
          throw new Error('Le portail ne permet pas de modifier la variante dans le panier.')
        }
        const before = await readCart(accountKey)
        assertPegolottiCartQuantity(before, expected)
        const quantities = expectedDeclarativeCartChange(before, change)
        const write = connectorCartWrite(manifest, change, before)
        authorizeWrite?.()
        const response = await (write.encoding === 'form'
          ? transport.postCart?.(write.path, write.body)
          : transport.postJson(write.path, write.body))
        if (!response) {
          throw new Error('Cette modification du panier est indisponible.')
        }
        requireSupplierResponse(response)
        const after = await readCart(accountKey)
        const actual = declarativeCartQuantities(after)
        if (
          actual.size !== quantities.size ||
          [...quantities].some(
            ([productId, amount]) => Math.abs((actual.get(productId) ?? 0) - amount) > 1e-9
          )
        ) {
          throw new Error('Le portail n’a pas confirmé la modification attendue du panier.')
        }
        return after
      }
    }
  }
}
