import { expect, it } from 'vitest'
import { pegolottiOdooSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type { OdooTransport } from './odoo-portal-read'
import { buildOdooSupplierAdapter, createOdooSupplierAdapter } from './odoo-supplier-adapter'
import { odooTestPortal } from './odoo-portal.test-fixture'
import type { SupplierCheckoutTarget } from './supplier-checkout-browser'

function portalFixture() {
  let quantity = 2
  let uid = 37
  const opened: SupplierCheckoutTarget[] = []
  function response(path: string, html: string) {
    const reply = new Response(html, { headers: { 'content-type': 'text/html' } })
    Object.defineProperty(reply, 'url', { value: new URL(path, odooTestPortal.origin).href })
    return reply
  }
  const warning = () =>
    quantity < 5 ? `<p>Minimum order quantity: 5 items. Currently: ${quantity}.</p>` : ''
  const transport: Omit<OdooTransport, 'odooPortal'> = {
    openLogin: async () => {},
    async read(path) {
      const session = `<script>odoo.__session_info__ = {"uid":${uid},"is_public":false};</script>`
      if (path === '/my/home') {
        return response(path, session)
      }
      if (path !== '/shop/cart') {
        throw new Error('Unexpected fixture route')
      }
      return response(
        path,
        `${session}<div id="cart_products"><div class="o_cart_product">
        <h6>Dessert</h6><input class="js_quantity" data-line-id="837" data-product-id="141" value="${quantity}">
        <a class="js_delete_product" href="#">Retirer</a></div></div>${warning()}<a href="/shop/checkout">Checkout</a>`
      )
    },
    async postJson(path, body) {
      if (
        path !== '/shop/cart/update' ||
        !body ||
        typeof body !== 'object' ||
        !('params' in body) ||
        !body.params ||
        typeof body.params !== 'object' ||
        !('quantity' in body.params) ||
        typeof body.params.quantity !== 'number'
      ) {
        throw new Error('Unexpected fixture mutation')
      }
      quantity = body.params.quantity
      return Response.json({ result: {} })
    },
    async openCheckout(target, assertCurrent) {
      assertCurrent()
      opened.push(target)
      return target.reviewUrl ? 'checkout' : 'cart'
    }
  }
  return {
    transport,
    opened,
    changeAccount: () => {
      uid = 99
    }
  }
}

it('applies declared Odoo order minimums to reads and changes while keeping cart review available', async () => {
  const fixture = portalFixture()
  const manifest = pegolottiOdooSupplierManifestSchema.parse({
    ...odooTestPortal,
    version: 2,
    protocol: 'odoo-website-sale',
    orderSource: 'invoice',
    invoiceIssuer: odooTestPortal.name,
    checkout: { state: 'unavailable', reason: 'Review is not yet verified.' },
    orderRequirements: [
      {
        id: 'minimum-items',
        kind: 'minimum-quantity',
        minimum: 5,
        unit: 'items',
        scope: { kind: 'cart' },
        sourceUrl: `${odooTestPortal.origin}/shop/cart`
      }
    ]
  })
  const adapter = createOdooSupplierAdapter(manifest, 'bullays', {
    ...fixture.transport,
    readRenderedDocument: async () => '<a href="/shop/checkout">Checkout</a>'
  })
  const account = await adapter.verifyAccount!()
  expect((await adapter.cart!.read(account)).orderConditions).toMatchObject([
    { id: 'minimum-items', minimum: 5, current: 2, blocksCheckout: true }
  ])
  expect(await adapter.openCheckout!(account, () => {})).toBe('cart')
  expect(fixture.opened.at(-1)).toEqual({ cartUrl: `${odooTestPortal.origin}/shop/cart` })
  const changed = await adapter.cart!.change(account, {
    kind: 'set-quantity',
    lineId: '837',
    quantity: 5
  })
  expect(changed.orderConditions).toMatchObject([
    { id: 'minimum-items', minimum: 5, current: 5, blocksCheckout: false }
  ])
  expect(await adapter.openCheckout!(account, () => {})).toBe('checkout')
  expect(fixture.opened.at(-1)).toEqual({
    cartUrl: `${odooTestPortal.origin}/shop/cart`,
    reviewUrl: `${odooTestPortal.origin}/shop/checkout`
  })
  fixture.changeAccount()
  await expect(adapter.cart!.read(account)).rejects.toThrow('compte a changé')
})

it('discovers visible order warnings for an existing Odoo portal without a manifest or renderer', async () => {
  const fixture = portalFixture()
  const adapter = buildOdooSupplierAdapter(
    { ...fixture.transport, odooPortal: odooTestPortal },
    'bullays'
  )
  const account = await adapter.verifyAccount!()
  expect((await adapter.cart!.read(account)).orderConditions).toMatchObject([
    { kind: 'minimum-quantity', minimum: 5, current: 2, blocksCheckout: true }
  ])
  expect(await adapter.openCheckout!(account, () => {})).toBe('cart')
  expect(fixture.opened.at(-1)).toEqual({ cartUrl: `${odooTestPortal.origin}/shop/cart` })
})
