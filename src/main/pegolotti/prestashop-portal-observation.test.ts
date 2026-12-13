import { expect, it } from 'vitest'
import { describeConnectorPortalDocument } from './connector-portal-evidence'
import { parseHtml } from './supplier-html'

it('discovers the published native cart display query without admitting writes or private parameters', () => {
  const document = parseHtml(`<body id="cart">
    <script>var prestashop = {
      "customer":{"is_logged":true,"email":"private@example.test"},
      "urls":{"pages":{"cart":"https://supplier.example.com/panier"}},
      "cart":{"products":[]}
    };</script>
    <a href="//supplier.example.com/panier?action=show">Panier</a>
    <a href="/panier?action=add">Ajouter</a>
    <a href="/panier?action=show&amp;token=private-token">Panier privé</a>
    <a href="https://foreign.example.com/panier?action=show">Autre site</a>
  </body>`)
  const observed = describeConnectorPortalDocument(
    document,
    new URL('https://supplier.example.com/panier?action=show')
  )
  expect(observed.evidence).toMatchObject({
    path: '/panier?action=show',
    prestashop: { page: 'cart', cartReadPath: '/panier?action=show' },
    links: [{ path: '/panier?action=show', label: 'Panier' }]
  })
  expect([...observed.prestaBrowsePaths]).toEqual(['/panier?action=show'])
})

const productIdentity = { id_product: 101, id_product_attribute: 0 }
const productForm = `<form id="add-to-cart-or-refresh">
  <input type="hidden" name="id_product" value="101">
  <input type="hidden" name="id_product_attribute" value="0">
</form>`

function productDetails(payload: string): string {
  const escaped = payload.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
  return `<div id="product-details" data-product="${escaped}"></div>`
}

function observeProduct(details: string, form = productForm, source = '/rayon/101-riz.html') {
  return describeConnectorPortalDocument(
    parseHtml(`<body id="product"><script>var prestashop = {
      "customer":{"is_logged":true,"email":"private@example.test"}
    };</script>${details}${form}</body>`),
    new URL(source, 'https://supplier.example.com')
  ).evidence.prestashop
}

it('observes explicit promotion scalars only on the product and variant bound to the page and form', () => {
  const observed = observeProduct(
    productDetails(
      JSON.stringify({
        ...productIdentity,
        has_discount: false,
        on_sale: '1',
        flags: [{ type: 'new', label: 'private-label' }, { type: 'discount' }],
        token: 'private-product-token',
        name: 'Private product name'
      })
    )
  )
  expect(observed).toMatchObject({
    productFields: { id_product: 'number', id_product_attribute: 'number', name: 'string' },
    productPromotionData: {
      status: 'observed',
      productId: 101,
      variantId: 0,
      fields: {
        has_discount: { present: true, type: 'boolean', supported: true, value: false },
        on_sale: { present: true, type: 'string', supported: true, value: '1' },
        flags: {
          present: true,
          type: 'array',
          supported: true,
          types: ['new', 'discount'],
          inspectedEntries: 2,
          unsupportedEntries: 0,
          truncated: false
        }
      }
    }
  })
  expect(JSON.stringify(observed)).not.toMatch(
    /private-label|private-product-token|Private product/
  )
})

it.each([
  [true, { present: true, type: 'boolean', supported: true, value: true }],
  [0, { present: true, type: 'number', supported: true, value: 0 }],
  [1, { present: true, type: 'number', supported: true, value: 1 }],
  ['0', { present: true, type: 'string', supported: true, value: '0' }]
])(
  'preserves a recognized scalar %j without interpreting its commercial meaning',
  (value, expected) => {
    const observed = observeProduct(
      productDetails(JSON.stringify({ ...productIdentity, has_discount: value }))
    )
    expect(observed).toMatchObject({ productPromotionData: { fields: { has_discount: expected } } })
  }
)

it('reports the bound product stock evidence as the catalogue normalises it', () => {
  const stock = { quantity: -8, available_for_order: '1', allow_oosp: 1 }
  expect(
    observeProduct(productDetails(JSON.stringify({ ...productIdentity, ...stock })))
  ).toMatchObject({
    productFields: { quantity: 'number' },
    productStockEvidence: { reportedQuantity: -8, orderAllowed: true, outOfStockOrderAllowed: true }
  })
  expect(
    observeProduct(
      productDetails(JSON.stringify({ ...productIdentity, ...stock })),
      productForm.replace('value="101"', 'value="102"')
    )
  ).not.toHaveProperty('productStockEvidence')
})

it('distinguishes bound absent fields and an empty flag collection from a negative promotion signal', () => {
  expect(observeProduct(productDetails(JSON.stringify(productIdentity)))).toMatchObject({
    productPromotionData: {
      status: 'observed',
      fields: {
        has_discount: { present: false },
        on_sale: { present: false },
        flags: { present: false }
      }
    }
  })
  expect(
    observeProduct(productDetails(JSON.stringify({ ...productIdentity, flags: [] })))
      ?.productPromotionData
  ).toEqual({
    status: 'observed',
    productId: 101,
    variantId: 0,
    fields: {
      has_discount: { present: false },
      on_sale: { present: false },
      flags: {
        present: true,
        type: 'array',
        supported: true,
        types: [],
        inspectedEntries: 0,
        unsupportedEntries: 0,
        truncated: false
      }
    }
  })
})

it('reports unsupported field types and flag entries without exposing arbitrary keys, labels or values', () => {
  const observed = observeProduct(
    productDetails(
      JSON.stringify({
        ...productIdentity,
        has_discount: 'private-scalar-token',
        on_sale: { privateKey: 'private-nested-token' },
        flags: {
          'private-object-key': { type: 'on-sale', label: 'private-visible-label' },
          hidden: { type: 'private-flag-type', label: 'private-label' },
          incomplete: { label: 'private-other-label' }
        }
      })
    )
  )
  expect(observed?.productPromotionData).toEqual({
    status: 'observed',
    productId: 101,
    variantId: 0,
    fields: {
      has_discount: { present: true, type: 'string', supported: false },
      on_sale: { present: true, type: 'object', supported: false },
      flags: {
        present: true,
        type: 'object',
        supported: false,
        types: ['on-sale'],
        inspectedEntries: 3,
        unsupportedEntries: 2,
        truncated: false
      }
    }
  })
  expect(JSON.stringify(observed)).not.toMatch(/private-|privateKey/)
})

it('bounds semantic flag observations and reports the unread remainder', () => {
  const observed = observeProduct(
    productDetails(
      JSON.stringify({
        ...productIdentity,
        has_discount: null,
        on_sale: 2,
        flags: Array.from({ length: 17 }, () => ({ type: 'discount', label: 'private-label' }))
      })
    )
  )
  expect(observed).toMatchObject({
    productPromotionData: {
      fields: {
        has_discount: { present: true, type: 'null', supported: false },
        on_sale: { present: true, type: 'number', supported: false },
        flags: {
          present: true,
          type: 'array',
          supported: false,
          types: ['discount'],
          inspectedEntries: 16,
          unsupportedEntries: 0,
          truncated: true
        }
      }
    }
  })
})

it.each([
  ['', 'missing-product-data'],
  ['<div id="product-details"></div>', 'missing-product-data'],
  [productDetails('{'), 'invalid-product-data'],
  [productDetails('[]'), 'invalid-product-data'],
  [
    productDetails(JSON.stringify({ ...productIdentity, name: 'x'.repeat(256_000) })),
    'product-data-too-large'
  ],
  [productDetails(JSON.stringify(productIdentity)).repeat(2), 'ambiguous-product-data']
])('leaves unavailable or invalid product data unobserved (case %#)', (details, reason) => {
  expect(observeProduct(details)?.productPromotionData).toEqual({ status: 'unobserved', reason })
})

it.each([
  [{ id_product: 101 }, productForm, '/rayon/101-riz.html'],
  [{ id_product: 0, id_product_attribute: 0 }, productForm, '/rayon/101-riz.html'],
  [productIdentity, productForm, '/rayon/102-autre.html'],
  [productIdentity, productForm, '/rayon/101-riz.html?token=private-token'],
  [productIdentity, productForm, '/rayon/101-riz.html#private-fragment'],
  [productIdentity, productForm.repeat(2), '/rayon/101-riz.html'],
  [productIdentity, productForm.replace('value="101"', 'value="102"'), '/rayon/101-riz.html'],
  [
    productIdentity,
    productForm.replace('name="id_product"', 'disabled name="id_product"'),
    '/rayon/101-riz.html'
  ],
  [
    productIdentity,
    productForm.replace('</form>', '<input name="id_product" value="101"></form>'),
    '/rayon/101-riz.html'
  ],
  [
    productIdentity,
    productForm.replace('</form>', '<input name="id_product_attribute" value="0"></form>'),
    '/rayon/101-riz.html'
  ],
  [{ id_product: 101, id_product_attribute: 2 }, productForm, '/rayon/101-riz.html'],
  [
    { id_product: 101, id_product_attribute: 2 },
    '<form id="add-to-cart-or-refresh"><input name="id_product" value="101"></form>',
    '/rayon/101-riz.html'
  ]
])(
  'withholds field observations when product identity is not uniquely bound (%j)',
  (payload, form, source) => {
    const observed = observeProduct(
      productDetails(JSON.stringify({ ...payload, has_discount: false })),
      form,
      source
    )
    expect(observed?.productPromotionData).toEqual({
      status: 'unobserved',
      reason: 'identity-unverified'
    })
  }
)

it('accepts a matching explicit variant and a zero variant with no optional form variant field', () => {
  expect(
    observeProduct(
      productDetails(
        JSON.stringify({ id_product: '101', id_product_attribute: '2', has_discount: '0' })
      ),
      productForm.replace('value="0"', 'value="2"')
    )
  ).toMatchObject({
    productPromotionData: {
      status: 'observed',
      productId: 101,
      variantId: 2,
      fields: { has_discount: { present: true, type: 'string', supported: true, value: '0' } }
    }
  })
  expect(
    observeProduct(
      productDetails(JSON.stringify(productIdentity)),
      '<form id="add-to-cart-or-refresh"><input name="id_product" value="101"></form>'
    )
  ).toMatchObject({ productPromotionData: { status: 'observed', productId: 101, variantId: 0 } })
})

it('binds only successful identity controls owned by the unique product form', () => {
  const details = productDetails(JSON.stringify({ ...productIdentity, has_discount: false }))
  for (const form of [
    productForm.replace('name="id_product"', 'form="other-form" name="id_product"'),
    productForm.replace(
      '<input type="hidden" name="id_product" value="101">',
      '<fieldset disabled><input name="id_product" value="101"></fieldset>'
    ),
    `${productForm}<input form="add-to-cart-or-refresh" name="id_product" value="102">`,
    `${productForm}<select form="add-to-cart-or-refresh" name="id_product"><option value="102" selected>Other</option></select>`,
    `<div id="add-to-cart-or-refresh"></div>${productForm}`,
    '<form id="add-to-cart-or-refresh"><datalist><input name="id_product" value="101"></datalist></form>',
    `${productForm}<select type="checkbox" form="add-to-cart-or-refresh" name="id_product"><option selected value="102">Other</option></select>`
  ]) {
    expect(observeProduct(details, form)?.productPromotionData).toEqual({
      status: 'unobserved',
      reason: 'identity-unverified'
    })
  }
  expect(
    observeProduct(
      details,
      '<form id="add-to-cart-or-refresh"></form><input form="add-to-cart-or-refresh" name="id_product" value="101">'
    )
  ).toMatchObject({ productPromotionData: { status: 'observed', productId: 101, variantId: 0 } })
  expect(
    observeProduct(
      details,
      '<form id="add-to-cart-or-refresh"><fieldset disabled><legend><input name="id_product" value="101"></legend><input name="id_product" value="102"></fieldset></form>'
    )
  ).toMatchObject({ productPromotionData: { status: 'observed', productId: 101, variantId: 0 } })
})

it('does not disclose the source path while binding a product with a long published slug', () => {
  const observed = observeProduct(
    productDetails(JSON.stringify({ ...productIdentity, has_discount: false })),
    productForm,
    '/rayon/101-riz-blanc-long-grain-conditionnement-professionnel.html'
  )?.productPromotionData
  expect(observed).toMatchObject({ status: 'observed', productId: 101, variantId: 0 })
  expect(observed).not.toHaveProperty('sourcePath')
})

it('keeps stripped rendered product data unobserved and never observes product promotion values on a category', () => {
  const rendered = describeConnectorPortalDocument(
    parseHtml('<body id="product"><div id="product-details"></div></body>'),
    new URL('https://supplier.example.com/rayon/101-riz.html')
  ).evidence
  expect(rendered.prestashop).toBeUndefined()
  const category = describeConnectorPortalDocument(
    parseHtml(`<body id="category"><script>var prestashop = {};</script>
      ${productDetails(JSON.stringify({ ...productIdentity, has_discount: false }))}${productForm}</body>`),
    new URL('https://supplier.example.com/2-rayon')
  ).evidence
  expect(category.prestashop?.productPromotionData).toBeUndefined()
})
