import { expect, it } from 'vitest'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import { readSupplierOrderConditions } from './supplier-order-condition-reader'

const source = 'https://supplier.example.com/panier?action=show'
const cart: PegolottiSupplierCart = {
  supplierId: 'bullays',
  lines: [
    { id: 'a', productId: 'a', name: 'Dessert A', quantity: 10, category: 'accueil' },
    { id: 'b', productId: 'b', name: 'Dessert B', quantity: 10, category: 'accueil' },
    { id: 'c', productId: 'c', name: 'Emballage', quantity: 40, category: 'emballages' }
  ]
}
const minimumWarning =
  '<p class="alert alert-warning">Attention : vous n’avez pas atteint la quantité minimum de 50 pour la composition de votre panier avec la catégorie Accueil (Actuellement vous en êtes à 20). Merci d’ajuster votre panier.</p>'

it('keeps individual product minimums out of order requirements even when a DOM product identity is present', () => {
  const product = readSupplierOrderConditions(
    '<p>La quantité minimale pour pouvoir commander ce produit est 5.</p><p>The minimum quantity for this product is 5 items.</p>',
    'https://supplier.example.com/products/dessert',
    { lines: [] }
  )
  expect(product.requirements).toEqual([])
  expect(product.conditions).toEqual([])
  const identified = readSupplierOrderConditions(
    '<article data-product-id="dessert-a"><p>La quantité minimale pour pouvoir commander ce produit est 5.</p></article>',
    'https://supplier.example.com/products/dessert',
    { lines: [] }
  )
  expect(identified.requirements).toEqual([])
  expect(identified.conditions).toEqual([])
})

it('reads minimums from arbitrary visible banner blocks without treating a containing page as another rule', () => {
  const result = readSupplierOrderConditions(
    `<div>Minimum quantity: 9999 items.
      <section><div id="arbitrary-order-banner">Attention : vous n’avez pas atteint la quantité minimum de 50 pour la composition de votre panier avec la catégorie Accueil (Actuellement vous en êtes à 20).</div></section>
    </div>`,
    source,
    cart
  )
  expect(result.requirements).toHaveLength(1)
  expect(result.conditions).toMatchObject([
    {
      kind: 'minimum-quantity',
      minimum: 50,
      current: 20,
      scope: { kind: 'category', category: 'Accueil' }
    }
  ])
})

it('retains a category minimum and recomputes only the verified category after the warning disappears', () => {
  const initial = readSupplierOrderConditions(minimumWarning, source, cart)
  expect(initial.conditions).toMatchObject([
    {
      kind: 'minimum-quantity',
      minimum: 50,
      current: 20,
      scope: { kind: 'category', category: 'Accueil' },
      blocksCheckout: true
    }
  ])
  const updatedMinimum = readSupplierOrderConditions(
    '<p>La quantité minimum est de 60 pour votre panier avec la catégorie Accueil (Actuellement : 20).</p>',
    source,
    cart,
    initial.requirements
  )
  expect(updatedMinimum.requirements).toHaveLength(1)
  expect(updatedMinimum.conditions).toMatchObject([{ minimum: 60, current: 20 }])
  const thresholdReached = {
    ...cart,
    lines: [{ ...cart.lines[0]!, quantity: 50 }, cart.lines[2]!]
  }
  const refreshed = readSupplierOrderConditions(
    '<p>Panier prêt.</p>',
    source,
    thresholdReached,
    initial.requirements
  )
  expect(refreshed.conditions).toMatchObject([
    { kind: 'minimum-quantity', minimum: 50, current: 50, blocksCheckout: false }
  ])
  expect(refreshed.conditions[0]).not.toHaveProperty('message')
  const unknown = readSupplierOrderConditions(
    '',
    source,
    {
      ...cart,
      lines: [{ ...cart.lines[0]!, quantity: 50, category: null }]
    },
    initial.requirements
  )
  expect(unknown.conditions).toMatchObject([{ current: null, blocksCheckout: false }])
})

it('reads French and English monetary minimums and keeps their tax bases distinct', () => {
  const french = readSupplierOrderConditions(
    '<p>Le montant minimum de commande est de 100,00 € HT. Actuellement : 33,60 € HT.</p>',
    source,
    cart
  )
  expect(french.conditions).toMatchObject([
    {
      kind: 'minimum-amount',
      minimumCents: 10000,
      currentCents: 3360,
      taxBasis: 'HT',
      blocksCheckout: true
    }
  ])
  const english = readSupplierOrderConditions(
    '<p>Minimum order amount EUR 100.00 excl. VAT. Current total: EUR 40.00 excl. VAT.</p>',
    source,
    cart
  )
  expect(english.conditions).toMatchObject([
    {
      kind: 'minimum-amount',
      minimumCents: 10000,
      currentCents: 4000,
      taxBasis: 'HT',
      blocksCheckout: true
    }
  ])
  const differentBasis = readSupplierOrderConditions(
    '',
    source,
    {
      ...cart,
      totalCents: 12000,
      totalTaxBasis: 'TTC'
    },
    french.requirements
  )
  expect(differentBasis.conditions).toMatchObject([{ currentCents: null, blocksCheckout: false }])
  const reached = readSupplierOrderConditions(
    '',
    source,
    {
      ...cart,
      totalCents: 12000,
      totalTaxBasis: 'HT'
    },
    french.requirements
  )
  expect(reached.conditions).toMatchObject([{ currentCents: 12000, blocksCheckout: false }])
})

it('reads a checkout minimum placed after its amount without mistaking free delivery thresholds for order minimums', () => {
  const result = readSupplierOrderConditions(
    `<section>
      <p>Livraison gratuite : minimum de 1300,00 € HT par température.</p>
      <p>Un montant total de 1300,00 € HT minimum est requis pour bénéficier de la livraison gratuite.</p>
      <p>Un montant total de 300,00 € HT minimum est requis pour valider votre commande. Le montant actuel de votre commande est de 18,98 € HT.</p>
    </section>`,
    source,
    { lines: [], totalCents: 1898, totalTaxBasis: 'HT' }
  )
  expect(result.requirements).toMatchObject([
    {
      kind: 'minimum-amount',
      minimumCents: 30000,
      taxBasis: 'HT',
      scope: { kind: 'cart' }
    }
  ])
  expect(result.conditions).toMatchObject([
    {
      kind: 'minimum-amount',
      minimumCents: 30000,
      currentCents: 1898,
      taxBasis: 'HT',
      scope: { kind: 'cart' },
      blocksCheckout: true
    }
  ])
})

it('keeps an order minimum when a separate sentence in the same paragraph advertises free delivery', () => {
  const result = readSupplierOrderConditions(
    '<p>Montant minimum de commande : 300,00 € HT. Livraison gratuite à partir de 1 300,00 € HT.</p>',
    source,
    cart
  )
  expect(result.requirements).toMatchObject([
    {
      kind: 'minimum-amount',
      minimumCents: 30000,
      taxBasis: 'HT',
      scope: { kind: 'cart', fulfillment: undefined }
    }
  ])
})

it('ignores hidden rules and unsafe destinations while discovering a visible GET review link', () => {
  const result = readSupplierOrderConditions(
    `
    <div hidden>${minimumWarning}<a href="/checkout-hidden">Checkout</a></div>
    <script>Minimum order quantity 999 items</script>
    <p style="display:none">Minimum order amount 500 € TTC</p>
    <p>The delivery address must be confirmed. Cannot place an order.</p>
    <a href="https://private.example.com/checkout">Checkout</a>
    <a href="/checkout?token=private">Checkout</a>
    <a href="/confirm-order">Commander</a>
    <a href="/review" data-method="post">Commander</a>
    <a href="/review-inline" onclick="submitOrder()">Commander</a>
    <a href="/commande">Commander</a>`,
    source,
    cart
  )
  expect(result.requirements).toEqual([])
  expect(result.conditions).toMatchObject([{ kind: 'portal-blocker', blocksCheckout: true }])
  expect(result.checkoutPath).toBe('/commande')
})

it('does not assign an unspecified minimum to all cart lines or reuse quantities from another fulfillment mode', () => {
  const observed = readSupplierOrderConditions(
    '<p>Minimum quantity: 50 items. Currently: 20.</p>',
    source,
    cart
  )
  expect(observed.conditions).toMatchObject([{ current: 20, scope: { kind: 'unknown' } }])
  expect(
    readSupplierOrderConditions('', source, cart, observed.requirements).conditions
  ).toMatchObject([{ current: null, blocksCheckout: false }])
  const pickup = readSupplierOrderConditions(
    '<p>Minimum order quantity: 50 items for pickup. Currently: 20.</p>',
    source,
    cart
  )
  expect(
    readSupplierOrderConditions(
      '',
      source,
      { ...cart, fulfillment: 'delivery' },
      pickup.requirements
    ).conditions
  ).toMatchObject([{ current: null, scope: { fulfillment: 'pickup' } }])
  const products = readSupplierOrderConditions(
    '<p data-product-ids="a">Minimum quantity: 50 items.</p>',
    source,
    cart
  )
  expect(
    readSupplierOrderConditions('', source, cart, products.requirements).conditions
  ).toMatchObject([
    { current: 10, scope: { kind: 'products', productIds: ['a'] }, blocksCheckout: true }
  ])
})
