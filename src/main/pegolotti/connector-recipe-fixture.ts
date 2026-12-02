import { isDeepStrictEqual } from 'node:util'
import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiCartChange, PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type { PegolottiConnectorRecipeSamples } from '../../shared/pegolotti-connector-recipe-samples'
import { connectorRecipeInvoicePdf } from './connector-recipe-pdf'
import type { DeclarativeSupplierTransport } from './declarative-supplier-adapter'
import {
  prestaShopCartRecipe,
  prestaShopRecipeReferences
} from './connector-prestashop-cart-recipe'
import { withPrestaShopCartProductId } from './prestashop-cart'

const firstVariant = {
  id: 'rice-5',
  name: 'Riz basmati',
  reference: 'RIZ-5',
  category: 'Épicerie',
  packaging: 'Sac de 5 kg',
  unit: 'sac',
  variant: '5 kg',
  variantGroupId: 'rice',
  amountCents: 2100,
  taxBasis: 'HT',
  availability: 'available',
  attributes: [{ name: 'Origine', value: 'Inde' }]
} as const

const secondVariant = {
  ...firstVariant,
  id: 'rice-10',
  reference: 'RIZ-10',
  packaging: 'Sac de 10 kg',
  variant: '10 kg',
  amountCents: 3900
} as const

const invoiceId = 'invoice-123'

const existingLine = {
  id: 'unrelated',
  productId: 'olive-oil',
  name: 'Huile d’olive',
  quantity: 4
}

function portalOrder() {
  return {
    id: 'order-71',
    reference: 'BC-71',
    orderedOn: '2026-10-19',
    status: 'livrée',
    totalCents: 8230,
    currency: 'EUR',
    detailsStatus: 'available',
    lines: [
      {
        name: 'Riz basmati 10 kg',
        reference: 'RIZ-10',
        quantity: 2,
        unitPriceCents: 3900,
        totalCents: 7800,
        taxBasis: 'HT'
      }
    ]
  }
}

const cartChanges = [
  { kind: 'add', productId: 'rice-5', quantity: 2 },
  { kind: 'set-quantity', lineId: 'recipe-line', quantity: 3 },
  { kind: 'set-variant', lineId: 'recipe-line', productId: 'rice-10' },
  { kind: 'remove', lineId: 'recipe-line' }
] as const satisfies readonly PegolottiCartChange[]

export function connectorRecipeFixture(
  manifest: Extract<PegolottiConnectorManifest, { version: 1 }>
) {
  const pdf = connectorRecipeInvoicePdf()
  const { routes, recipe, prestashopCatalogue } = manifest
  const first = manifest.prestashopCart
    ? { ...firstVariant, ...prestaShopRecipeReferences[0] }
    : firstVariant
  const second = manifest.prestashopCart
    ? { ...secondVariant, ...prestaShopRecipeReferences[1] }
    : secondVariant
  const nextCursor = manifest.prestashopCart || prestashopCatalogue ? '2' : 'second'
  const catalogueNext = `${routes.catalogue}?${new URLSearchParams({
    [manifest.queryParameters?.catalogueCursor ?? 'cursor']: nextCursor
  })}`
  const prestaOrderDetail = '/index.php?controller=order-detail&id_order=71'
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
  const reads = new Set<string>()
  const actions: PegolottiCartChange[] = []
  const promotionSource = manifest.promotions?.mode === 'catalogue' ? manifest.promotions : null
  let promotionCheck: 'partial' | 'settled' | undefined
  let line: PegolottiSupplierCart['lines'][number] | undefined
  let forbidden = false
  const refuse = (): never => {
    forbidden = true
    throw new Error('Appel inattendu pendant la recette isolée.')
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
    'writes' | 'promotionChecks' | 'dispatchOffers'
  >
  type Endpoint = Exclude<Sample, 'catalogueFirst' | 'catalogueNext'> | 'catalogue'

  function standardNextCatalogueProducts() {
    if (!promotionSource) {
      return [second]
    }
    if (promotionCheck === 'partial') {
      return []
    }
    if (promotionCheck === 'settled' && promotionSource.coverage === 'listed') {
      return [
        {
          id: manifest.prestashopCart ? '901' : 'olive-oil',
          name: 'Huile d’olive',
          promotion: 'inactive'
        }
      ]
    }
    return [{ ...second, promotion: promotionCheck ? 'inactive' : 'active' }]
  }

  function serve(path: string, acceptsJson: boolean): Response {
    reads.add(path)
    const cartResponse = prestaCart?.read(path, acceptsJson)
    if (cartResponse) {
      return cartResponse
    }
    if (prestashopCatalogue?.indexPath === path && !acceptsJson) {
      const links = prestashopCatalogue.categoryPaths.map(
        (category, index) => `<a href="${category}">Catégorie ${index + 1}</a>`
      )
      const response = new Response(
        `<body id="index"><nav id="top-menu">${links.join('')}</nav><script>var prestashop = {};</script></body>`,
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
    if (manifest.prestashopDocuments) {
      const document =
        path === routes.account
          ? '<body id="my-account"><main id="content"></main></body>'
          : path === routes.orders
            ? `<body id="history"><main id="content"><table>
              <thead><tr><th>Référence de commande</th><th>Date</th><th>Prix total</th><th>État</th></tr></thead>
              <tbody><tr><td>BC-71</td><td>19/10/2026</td><td>82,30 €</td><td>Livrée</td><td>
              <a href="${prestaOrderDetail}">Détails</a>${invoicePdf === prestaInvoice ? `<a href="${prestaInvoice}">Facture</a>` : ''}
              </td></tr></tbody></table></main></body>`
            : path === prestaOrderDetail
              ? `<body id="order-detail"><main id="content"><table id="order-products">
                <thead><tr><th>Produit</th><th>Quantité</th><th>Prix unitaire HT</th><th>Prix total HT</th></tr></thead>
                <tbody><tr><td><strong>Riz basmati 10 kg</strong> Référence : RIZ-10</td><td>2</td><td>39,00 €</td><td>78,00 €</td></tr></tbody>
                </table></main></body>`
              : undefined
      if (document) {
        if (acceptsJson) {
          return refuse()
        }
        const response = new Response(
          document.replace(
            '</body>',
            '<script>var prestashop = {"customer":{"is_logged":true,"email":"recipe@merchant.invalid"}};</script></body>'
          ),
          { headers: { 'content-type': 'text/html' } }
        )
        Object.defineProperty(response, 'url', { value: new URL(path, manifest.origin).href })
        return response
      }
    }
    const serialize = (endpoint: Endpoint | 'offer', payload: unknown) => {
      const html = manifest.htmlJson?.[endpoint] || manifest.htmlDom?.[endpoint]
      if (html) {
        if (acceptsJson || typeof payload !== 'string') {
          return refuse()
        }
        const result = new Response(payload, { headers: { 'content-type': 'text/html' } })
        if (prestashopCatalogue && endpoint === 'catalogue') {
          Object.defineProperty(result, 'url', { value: new URL(path, manifest.origin).href })
        }
        return result
      }
      return acceptsJson && payload !== undefined ? Response.json(payload) : refuse()
    }
    const quoteIndex = quotePaths.indexOf(path)
    if (quoteIndex !== -1) {
      return serialize(
        'offer',
        recipe
          ? recipe.dispatchOffers?.[quoteIndex]
          : quoteIndex === 0
            ? {
                product: { ...first, amountCents: 2300 },
                currency: 'EUR',
                priceBasis: 'pack',
                vatRate: 5.5,
                stockPacks: 6,
                availableOn: '2026-10-21',
                deliveryOn: '2026-10-22',
                validThrough: '2026-10-23'
              }
            : {
                product: {
                  ...second,
                  amountCents: null,
                  taxBasis: null,
                  availability: null
                },
                currency: 'EUR',
                priceBasis: 'pack'
              }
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
          products: standardNextCatalogueProducts(),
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
      default:
        return prestashopCatalogue?.categoryPaths.includes(path)
          ? response('catalogueNext', 'catalogue', {
              products: standardNextCatalogueProducts(),
              nextCursor: null
            })
          : refuse()
    }
  }

  function write(raw: string, encoding: 'json' | 'form', body: unknown) {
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

  const transport: DeclarativeSupplierTransport = {
    async openLogin() {
      refuse()
    },
    async readJson(raw) {
      return serve(parsePath(raw), true)
    },
    async read(raw) {
      return serve(parsePath(raw), false)
    },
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
    setPromotionCheck(check: 'partial' | 'settled'): void {
      promotionCheck = check
    },
    receivedAll(expectedActions: PegolottiCartChange['kind'][]): boolean {
      return (
        !forbidden &&
        reads.has(routes.account) &&
        reads.has(routes.catalogue) &&
        reads.has(catalogueNext) &&
        (!prestashopCatalogue ||
          (reads.has(prestashopCatalogue.indexPath) &&
            prestashopCatalogue.categoryPaths.every((path) => reads.has(path)))) &&
        (!routes.invoices || reads.has(routes.invoices)) &&
        (!invoicePdf || reads.has(invoicePdf)) &&
        quotePaths.every((path) => reads.has(path)) &&
        reads.has(routes.orders) === (manifest.orderSource === 'portal') &&
        reads.has(routes.cart) &&
        actions.map(({ kind }) => kind).join(',') === expectedActions.join(',')
      )
    }
  }
}
