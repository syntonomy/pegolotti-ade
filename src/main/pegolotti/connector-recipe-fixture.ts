import {
  connectorRecipeCatalogue,
  invoiceId,
  existingLine,
  portalOrder,
  cartChanges
} from './connector-recipe-catalogue'
import { isDeepStrictEqual } from 'node:util'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiCartChange, PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type { PegolottiConnectorRecipeSamples } from '../../shared/pegolotti-connector-recipe-samples'
import { connectorRecipeInvoicePdf } from './connector-recipe-pdf'
import type { DeclarativeSupplierTransport } from './declarative-supplier-adapter'
import { prestaShopCartRecipe } from './connector-prestashop-cart-recipe'
import { readPrestaShopDocumentRecipe } from './connector-prestashop-document-recipe'
import { withPrestaShopCartProductId } from './prestashop-cart'
import { connectorRecipeRenderedReader } from './connector-recipe-rendered-reader'
import { readPrestaShopReadOnlyCatalogue } from './prestashop-catalogue-traversal'
import {
  serializeConnectorRecipeResponse,
  readConnectorProgramFixtureResponse,
  connectorProgramRenderedFixtureReader
} from './connector-program-recipe-response'
import { createConnectorRecipeRequestDiagnostics } from './connector-recipe-request-diagnostic'

export function connectorRecipeFixture(
  manifest: Extract<PegolottiConnectorManifest, { version: 1 }>
) {
  const pdf = connectorRecipeInvoicePdf()
  const { routes, recipe, prestashopCatalogue } = manifest
  const { first, second, nextCatalogueProducts, defaultDispatchOffer } =
    connectorRecipeCatalogue(manifest)
  const nextCursor = manifest.prestashopCart || prestashopCatalogue ? '2' : 'second'
  const catalogueNext = `${routes.catalogue}?${new URLSearchParams({
    [manifest.queryParameters?.catalogueCursor ?? 'cursor']: nextCursor
  })}`
  const prestaInvoice = '/index.php?controller=pdf-invoice&id_order=71'
  const invoicePdf =
    manifest.prestashopDocuments && manifest.invoiceImport?.mode === 'portal'
      ? prestaInvoice
      : routes.invoicePdf &&
        `${routes.invoicePdf}?${new URLSearchParams({
          [manifest.queryParameters?.invoiceId ?? 'id']: invoiceId
        })}`
  const quote = manifest.dispatchOffer
  const quotePaths = quote
    ? [first, second].map(
        (product) =>
          `${quote.path}?${new URLSearchParams([
            [
              quote.referenceParameter,
              manifest.prestashopCart ? withPrestaShopCartProductId(product).id : product.id
            ]
          ])}`
      )
    : []
  const reads = new Set<string | undefined>()
  const readOnly = manifest.mode === 'catalogue-read-only'
  const partialReadOnly = readOnly && manifest.catalogueCoverage !== 'complete'
  const actions: PegolottiCartChange[] = []
  const promotionSource = manifest.promotions?.mode === 'catalogue' ? manifest.promotions : null
  let promotionCheck: 'partial' | 'settled' | undefined
  let line: PegolottiSupplierCart['lines'][number] | undefined
  let forbidden = false
  const diagnostics = createConnectorRecipeRequestDiagnostics(manifest.origin)
  const refuse = (): never => {
    forbidden = true
    throw diagnostics.missing()
  }
  const prestaCart = manifest.prestashopCart ? prestaShopCartRecipe(manifest, refuse) : undefined
  const expectedChanges =
    prestaCart?.steps.map(({ action }) => action) ??
    cartChanges.filter(({ kind }) => !manifest.cartVariants || kind !== 'set-variant')
  const parsePath = (path: string) => {
    const url = new URL(path, manifest.origin)
    if (url.origin !== manifest.origin || url.username || url.password || url.hash) {
      refuse()
    }
    return url.pathname + url.search
  }
  type Sample = Exclude<
    keyof PegolottiConnectorRecipeSamples,
    'writes' | 'promotionChecks' | 'dispatchOffers' | 'programReads' | 'invoiceTexts'
  >
  type Endpoint = Exclude<Sample, 'catalogueFirst' | 'catalogueNext'> | 'catalogue'

  function serve(path: string, acceptsJson: boolean): Response {
    diagnostics.request(path)
    reads.add(path)
    const explicit = readConnectorProgramFixtureResponse(manifest, path, parsePath)
    if (explicit) {
      prestaCart?.observeRead(path)
      return explicit
    }
    const cartResponse = prestaCart?.read(path, acceptsJson)
    if (cartResponse) {
      return cartResponse
    }
    if (prestashopCatalogue?.indexPath === path && !acceptsJson) {
      const links = prestashopCatalogue.categoryPaths.map(
        (category, index) => `<a href="${category}">Catégorie ${index + 1}</a>`
      )
      const response = new Response(
        `<body id="index"><nav id="top-menu">${links.join('')}</nav><script>var prestashop = ${manifest.prestashopAccount ? '{"customer":{"is_logged":true,"email":"recipe@merchant.invalid"}}' : '{}'};</script></body>`,
        { headers: { 'content-type': 'text/html' } }
      )
      Object.defineProperty(response, 'url', { value: new URL(path, manifest.origin).href })
      return response
    }
    if (path === invoicePdf && !acceptsJson) {
      const response = new Response(Uint8Array.from(pdf), {
        headers: { 'content-type': 'application/pdf' }
      })
      Object.defineProperty(response, 'url', { value: new URL(path, manifest.origin).href })
      return response
    }
    const document = readPrestaShopDocumentRecipe(manifest, path, invoicePdf)
    if (document) {
      return acceptsJson ? refuse() : document
    }
    const serialize = (endpoint: Endpoint | 'offer', payload: unknown) =>
      serializeConnectorRecipeResponse(manifest, endpoint, path, payload, acceptsJson, refuse)
    const quoteIndex = quotePaths.indexOf(path)
    if (quoteIndex !== -1) {
      return serialize(
        'offer',
        recipe ? recipe.dispatchOffers?.[quoteIndex] : defaultDispatchOffer(quoteIndex)
      )
    }
    const response = (key: Sample, endpoint: Endpoint, standard: unknown) => {
      let payload = standard
      if (recipe) {
        payload = key === 'cart' ? recipe.cart?.[actions.length] : recipe[key]
        const promotionPages = promotionCheck && recipe.promotionChecks?.[promotionCheck]
        if (promotionPages && (key === 'catalogueFirst' || key === 'catalogueNext')) {
          payload = promotionPages[key === 'catalogueFirst' ? 0 : 1]
        }
      }
      return serialize(endpoint, payload)
    }
    switch (path) {
      case routes.account:
        return response('account', 'account', { id: 'fixture-account' })
      case routes.catalogue:
        return response('catalogueFirst', 'catalogue', {
          products: promotionSource
            ? [{ ...first, promotion: promotionCheck ? 'inactive' : 'active' }]
            : [first],
          nextCursor,
          ...(promotionCheck === 'partial' && { incomplete: true })
        })
      case catalogueNext:
        return response('catalogueNext', 'catalogue', {
          products: nextCatalogueProducts(promotionCheck),
          nextCursor: null
        })
      case routes.orders:
        return response('orders', 'orders', { orders: [portalOrder()] })
      case routes.invoices:
        return response('invoices', 'invoices', {
          invoices: [{ id: invoiceId, number: 'F-123', issuedOn: '2026-10-20', totalCents: 4431 }]
        })
      case routes.cart:
        return response('cart', 'cart', { lines: line ? [existingLine, line] : [existingLine] })
      default: {
        return prestashopCatalogue?.categoryPaths.includes(path)
          ? response('catalogueNext', 'catalogue', {
              products: nextCatalogueProducts(promotionCheck),
              nextCursor: null
            })
          : refuse()
      }
    }
  }

  function write(raw: string, encoding: 'json' | 'form', body: unknown) {
    diagnostics.request(raw)
    const action = expectedChanges[actions.length]
    if (prestaCart && action) {
      const response = prestaCart.write(parsePath(raw), encoding, body)
      actions.push(action)
      return response
    }
    const expected = recipe?.writes?.[actions.length]
    if (
      !action ||
      parsePath(raw) !== (expected?.path ?? routes.cartMutation) ||
      encoding !== (expected?.encoding ?? 'json') ||
      !isDeepStrictEqual(body, expected ? expected.body : action)
    ) {
      return refuse()
    }
    switch (action.kind) {
      case 'add':
        if (line || action.productId !== 'rice-5' || action.quantity !== 2) {
          return refuse()
        }
        line = {
          id: 'recipe-line',
          productId: 'rice-5',
          name: 'Riz basmati',
          quantity: 2,
          variant: '5 kg'
        }
        break
      case 'set-quantity':
        if (!line || action.lineId !== line.id || action.quantity !== 3) {
          return refuse()
        }
        line = { ...line, quantity: 3 }
        break
      case 'set-variant':
        if (!line || action.lineId !== line.id || action.productId !== 'rice-10') {
          return refuse()
        }
        line = { ...line, productId: 'rice-10', variant: '10 kg' }
        break
      case 'remove':
        if (!line || action.lineId !== line.id) {
          return refuse()
        }
        line = undefined
        break
    }
    actions.push(action)
    return Response.json({})
  }

  const read = async (raw: string, json: boolean) =>
    diagnostics.response(serve(parsePath(raw), json))
  const transport: DeclarativeSupplierTransport = {
    onProgramFailure: diagnostics.programFailure,
    readPrestaShopCatalogue: (accountKey, cursor = null) =>
      readPrestaShopReadOnlyCatalogue(transport, manifest, accountKey, () => {}, cursor),
    readRenderedNetwork: connectorRecipeRenderedReader(manifest, (path) =>
      serve(parsePath(path), true)
    ),
    async openLogin() {
      refuse()
    },
    readJson: (raw) => read(raw, true),
    read: (raw) => read(raw, false),
    readRenderedDocument: connectorProgramRenderedFixtureReader(
      manifest,
      parsePath,
      (path) => {
        diagnostics.request(path)
        reads.add(path)
      },
      refuse
    ),
    async postJson(raw, body) {
      return write(raw, 'json', body)
    },
    async postCart(raw, form) {
      return write(raw, 'form', form.toString())
    }
  }
  return {
    transport,
    pdf,
    prestaCart,
    incompleteCatalogue: diagnostics.incomplete,
    setPromotionCheck(check: 'partial' | 'settled'): void {
      promotionCheck = check
    },
    verifyRequests(expectedActions: PegolottiCartChange['kind'][]): void {
      diagnostics.verify({
        reads,
        refused: forbidden,
        required: [
          routes.account,
          routes.catalogue,
          ...(!partialReadOnly ? [catalogueNext] : []),
          ...(prestashopCatalogue
            ? [
                prestashopCatalogue.indexPath,
                ...(!partialReadOnly ? prestashopCatalogue.categoryPaths : [])
              ]
            : []),
          routes.invoices,
          invoicePdf,
          ...quotePaths,
          ...(recipe?.programReads ?? [])
            .filter((sample) => sample.transport !== 'rendered')
            .map((sample) => parsePath(sample.path)),
          ...(manifest.orderSource === 'portal' ? [routes.orders] : []),
          ...(!readOnly
            ? [manifest.prestashopCart ? `${routes.cart}?action=show` : routes.cart]
            : [])
        ],
        forbidden: manifest.orderSource === 'portal' ? [] : [routes.orders],
        expectedActions,
        actions: actions.map(({ kind }) => kind)
      })
    }
  }
}
