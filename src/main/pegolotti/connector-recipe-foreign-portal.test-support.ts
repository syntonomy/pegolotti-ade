import type { ConnectorProjection } from '../../shared/pegolotti-connector-projection'
import type { PegolottiConnectorRecipeSamples } from '../../shared/pegolotti-connector-recipe-samples'

const get = (...path: string[]): ConnectorProjection => ({ kind: 'get', path })
const literal = (value: string | null): ConnectorProjection => ({ kind: 'literal', value })
const record = <Fields extends Record<string, ConnectorProjection>>(fields: Fields) => ({
  kind: 'record' as const,
  fields
})
const list = (path: string[], item: ConnectorProjection): ConnectorProjection => ({
  kind: 'list',
  path,
  item
})
const euro = (field: string): ConnectorProjection => ({
  kind: 'get',
  path: [field],
  convert: 'euro-cents'
})
const attribute = (name: string): ConnectorProjection => ({
  kind: 'element',
  take: 'attribute',
  attribute: name
})

function cataloguePage(
  size: number,
  amount: string,
  cursor = '',
  promotion?: 'active' | 'inactive'
) {
  return `<!doctype html><section id="feed" ${cursor}>
    <article class="reference" data-sku="rice-${size}" data-code="RIZ-${size}"
      data-group="rice" data-size="${size} kg" data-unit="sac" data-net="${amount}" ${promotion ? `data-promotion="${promotion}"` : ''}>
      <strong>Riz basmati</strong><span class="pack">Sac de ${size} kg</span>
      <span class="spec" data-name="Origine">Inde</span>
    </article></section>`
}

const oil = { key: 'unrelated', sku: 'olive-oil', label: 'Huile d’olive', units: '4' }
function basket(size?: number, units?: string) {
  return {
    basket: {
      entries: size
        ? [
            oil,
            {
              key: 'recipe-line',
              sku: `rice-${size}`,
              label: 'Riz basmati',
              units: units ?? '2',
              choice: `${size} kg`
            }
          ]
        : [oil]
    }
  }
}

const responses = {
  account: record({ id: { kind: 'get', path: ['buyer', 'key'], convert: 'string' } }),
  catalogue: record({
    nextCursor: {
      kind: 'element',
      selector: { id: 'feed' },
      take: 'attribute',
      attribute: 'data-more',
      fallback: null
    },
    products: {
      kind: 'list',
      selector: { tag: 'article', className: 'reference' },
      item: record({
        id: attribute('data-sku'),
        reference: attribute('data-code'),
        variant: attribute('data-size'),
        variantGroupId: attribute('data-group'),
        unit: attribute('data-unit'),
        name: { kind: 'element', selector: { tag: 'strong' }, take: 'text' },
        packaging: { kind: 'element', selector: { className: 'pack' }, take: 'text' },
        amountCents: {
          kind: 'element',
          take: 'attribute',
          attribute: 'data-net',
          convert: 'euro-cents'
        },
        taxBasis: literal('HT'),
        availability: literal('available'),
        attributes: {
          kind: 'list',
          selector: { className: 'spec' },
          item: record({ name: attribute('data-name'), value: { kind: 'element', take: 'text' } })
        }
      })
    }
  }),
  invoices: record({
    invoices: list(
      ['data', 'docs'],
      record({
        id: get('key'),
        number: get('document'),
        issuedOn: get('day'),
        totalCents: euro('gross')
      })
    )
  }),
  orders: record({
    orders: list(
      ['history', 'purchases'],
      record({
        id: get('key'),
        reference: get('number'),
        orderedOn: get('day'),
        status: get('delivery'),
        totalCents: euro('gross'),
        detailsStatus: literal('available'),
        lines: list(
          ['items'],
          record({
            name: get('product'),
            reference: get('sku'),
            quantity: get('units'),
            unitPriceCents: euro('net'),
            totalCents: euro('netTotal'),
            taxBasis: literal('HT')
          })
        )
      })
    )
  }),
  cart: record({
    lines: list(
      ['basket', 'entries'],
      record({
        id: get('key'),
        productId: get('sku'),
        name: get('label'),
        variant: get('choice'),
        quantity: { kind: 'get', path: ['units'], convert: 'number' }
      })
    )
  })
} satisfies Record<string, ConnectorProjection>

const recipe = {
  account: `<!doctype html><script type="application/json" id="buyer-state">{"buyer":{"key":42}}</script>`,
  catalogueFirst: cataloguePage(5, '21,00', 'data-more="second"'),
  catalogueNext: cataloguePage(10, '39,00'),
  invoices: {
    data: { docs: [{ key: 'invoice-123', document: 'F-123', day: '2026-10-20', gross: '44,31' }] }
  },
  orders: {
    history: {
      purchases: [
        {
          key: 'order-71',
          number: 'BC-71',
          day: '2026-10-19',
          delivery: 'livrée',
          gross: '82,30',
          items: [
            {
              product: 'Riz basmati 10 kg',
              sku: 'RIZ-10',
              units: 2,
              net: '39,00',
              netTotal: '78,00'
            }
          ]
        }
      ]
    }
  },
  cart: [basket(), basket(5), basket(5, '3'), basket(10, '3'), basket()],
  writes: [
    { path: '/basket/items/add', encoding: 'json', body: { item: { code: 'rice-5', units: 2 } } },
    { path: '/basket/items/change', encoding: 'form', body: 'item=recipe-line&qty=3' },
    {
      path: '/basket/items/replace',
      encoding: 'json',
      body: { item: 'recipe-line', sku: 'rice-10', previousUnits: 3 }
    },
    { path: '/basket/items/remove', encoding: 'form', body: 'sku=rice-10' }
  ]
} satisfies PegolottiConnectorRecipeSamples

export const foreignPortalRecipe = {
  queryParameters: { catalogueCursor: 'continuation', invoiceId: 'document' },
  htmlDom: { catalogue: true },
  htmlJson: { account: 'buyer-state' },
  responses,
  recipe,
  cartWrites: {
    add: {
      path: '/basket/items/add',
      encoding: 'json',
      fields: [
        { to: ['item', 'code'], from: 'productId' },
        { to: ['item', 'units'], from: 'quantity' }
      ]
    },
    'set-quantity': {
      path: '/basket/items/change',
      encoding: 'form',
      fields: [
        { to: ['item'], from: 'lineId' },
        { to: ['qty'], from: 'quantity' }
      ]
    },
    'set-variant': {
      path: '/basket/items/replace',
      encoding: 'json',
      fields: [
        { to: ['item'], from: 'lineId' },
        { to: ['sku'], from: 'productId' },
        { to: ['previousUnits'], from: 'currentQuantity' }
      ]
    },
    remove: {
      path: '/basket/items/remove',
      encoding: 'form',
      fields: [{ to: ['sku'], from: 'currentProductId' }]
    }
  }
}

const { invoices: _invoiceProjection, ...manualInvoiceResponses } = responses
const { invoices: _invoiceSample, ...manualInvoiceSamples } = recipe

export const foreignPortalManualInvoiceRecipe = {
  ...foreignPortalRecipe,
  invoiceImport: { mode: 'manual', reason: 'Les factures sont envoyées séparément du portail.' },
  queryParameters: { catalogueCursor: 'continuation' },
  responses: manualInvoiceResponses,
  recipe: manualInvoiceSamples
} as const

const projectedCatalogue = responses.catalogue.fields
const projectedProducts = projectedCatalogue.products
export const foreignPortalPromotionRecipe = {
  ...foreignPortalManualInvoiceRecipe,
  promotions: { mode: 'catalogue', coverage: 'listed' },
  responses: {
    ...manualInvoiceResponses,
    catalogue: {
      ...responses.catalogue,
      fields: {
        ...projectedCatalogue,
        incomplete: { kind: 'element', selector: { hasAttribute: 'data-partial' }, take: 'exists' },
        products: {
          ...projectedProducts,
          item: {
            ...projectedProducts.item,
            fields: { ...projectedProducts.item.fields, promotion: attribute('data-promotion') }
          }
        }
      }
    }
  },
  recipe: {
    ...manualInvoiceSamples,
    catalogueFirst: cataloguePage(5, '21,00', 'data-more="second"', 'active'),
    catalogueNext: cataloguePage(10, '39,00', '', 'active'),
    promotionChecks: {
      partial: [
        cataloguePage(5, '21,00', 'data-more="second" data-partial', 'inactive'),
        '<!doctype html><section id="feed"></section>'
      ],
      settled: [
        cataloguePage(5, '21,00', 'data-more="second"', 'inactive'),
        cataloguePage(8, '32,00', '', 'inactive')
      ]
    }
  }
} as const
