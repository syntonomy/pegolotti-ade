import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import type * as NodeTimers from 'node:timers/promises'
import { expect, it, vi } from 'vitest'
import { createBullaysAdapter } from './odoo-supplier.test-fixture'
import { SupplierLoginRequired } from './supplier-adapter'
import { portalResponse } from './supplier-portal-response'
import { SupplierStorage } from './supplier-storage'

vi.mock('./supplier-portal-session', () => ({ SupplierPortalSession: class {} }))
vi.mock('node:timers/promises', async (original) => ({
  ...(await original<typeof NodeTimers>()),
  setTimeout: async () => undefined
}))

const supplierId = 'bullays'
const origin = 'https://bullays.odoo.com'
const firstPath = '/shop/sauce-carton-442'
const otherPath = '/shop/riz-sachet-443'
const account = (uid: number) =>
  `<script>odoo.__session_info__ = {"uid":${uid},"is_public":false};</script>`
const session = account(37)
const listing = [firstPath, otherPath]
  .map(
    (path) => `<form class="oe_product_cart">
      <h2 class="o_wsale_products_item_title"><a href="${path}">Article</a></h2></form>`
  )
  .join('')

function response(path: string, statusCode: number, content: string, redirected = false): Response {
  const buffer = Buffer.from(content)
  return portalResponse(
    { statusCode, headers: { 'content-type': 'text/html' } },
    new URL(path, origin),
    [buffer],
    buffer.byteLength,
    redirected
  )
}

function product(path: string, template: number, variant: number, redirected = false): Response {
  return response(
    path,
    200,
    `${session}<div id="product_details"><h1>Article ${template}</h1>
      <input type="hidden" name="product_id" value="${variant}" />
      <input type="hidden" name="product_template_id" value="${template}" />
      <div class="product_price"><span class="oe_currency_value">15,80</span> € HT</div>
      <a id="add_to_cart" href="#">Ajouter au panier</a></div>`,
    redirected
  )
}

it('retains exact authenticated Odoo absences across scans and restores the matching product after expiry', async () => {
  const tmp = await realpath(tmpdir())
  const directory = await realpath(await mkdtemp(join(tmp, 'pegolotti-odoo-absence-')))
  expect(dirname(directory)).toBe(tmp)
  const firstDay = Date.UTC(2026, 10, 1)
  let time = firstDay
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => time)
  let list = () => response('/shop', 200, session + listing)
  let first = () => product(firstPath, 442, 141)
  const adapter = createBullaysAdapter({
    openLogin: async () => {},
    read: async (path) => {
      switch (path) {
        case '/my/home':
          return response(path, 200, session)
        case '/shop':
          return list()
        case firstPath:
          return first()
        case otherPath:
          return product(path, 443, 142)
        default:
          throw new Error('Route inattendue.')
      }
    }
  })
  const openStorage = () => new SupplierStorage(directory, [adapter])
  try {
    const accountKey = await adapter.verifyAccount!()
    const sourceUrl = origin + firstPath
    const record = async ({ catalogueProducts }: SupplierStorage) => {
      const page = await adapter.catalogue!(
        accountKey,
        null,
        catalogueProducts.sourceStatus(supplierId, accountKey)
      )
      const { scanId } = catalogueProducts.begin(supplierId)
      catalogueProducts.commitPage(supplierId, scanId, page)
      return page
    }
    const initial = openStorage()
    initial.bindAccount(supplierId, accountKey)
    await record(initial)
    const sources = initial.catalogueProducts.sourceStatus(supplierId, accountKey)

    first = () => response(firstPath, 410, account(38))
    await expect(record(initial)).rejects.toBeInstanceOf(SupplierLoginRequired)
    first = () => response(firstPath, 410, session, true)
    await expect(record(initial)).rejects.toMatchObject({ status: 410 })
    list = () => response('/shop', 404, session)
    await expect(record(initial)).rejects.toMatchObject({ status: 404 })
    expect(sources.check(`${origin}/shop`)).toBe('first')
    expect(sources.check(sourceUrl)).toBe('first')
    expect(initial.catalogueProducts.product(supplierId, '141')?.availability).toBe('available')

    list = () => response('/shop', 200, session + listing)
    first = () => response(firstPath, 410, session)
    expect(await record(initial)).toMatchObject({
      products: [{ id: '142' }],
      incomplete: true,
      missingProducts: 1
    })

    const reopened = openStorage()
    const catalogue = reopened.catalogueProducts
    const saved = catalogue.sourceStatus(supplierId, accountKey)
    expect(catalogue.product(supplierId, '141')?.availability).toBe('unavailable')
    expect(catalogue.sourceStatus(supplierId, 'another-account').check(sourceUrl)).toBe('first')
    time += 2 * 86_400_000
    first = () => response(firstPath, 503, '')
    expect(await record(reopened)).toMatchObject({ products: [{ id: '142' }], incomplete: true })
    expect(saved.check(sourceUrl)).toBe('wait')

    time = firstDay + 7 * 86_400_000
    first = () => product(firstPath, 443, 142)
    expect(await record(reopened)).toMatchObject({ products: [{ id: '142' }], incomplete: true })
    first = () => product(firstPath, 442, 141, true)
    expect(await record(reopened)).toMatchObject({ products: [{ id: '142' }], incomplete: true })
    expect(saved.check(sourceUrl)).toBe('retry')
    expect(catalogue.product(supplierId, '141')?.availability).toBe('unavailable')

    first = () => product(firstPath, 442, 141)
    expect(await record(reopened)).toMatchObject({ products: [{ id: '141' }, { id: '142' }] })
    expect(saved.check(sourceUrl)).toBe('first')
    expect(catalogue.product(supplierId, '141')?.availability).toBe('available')
  } finally {
    clock.mockRestore()
    if (dirname(directory) === tmp) {
      await rm(directory, { recursive: true, force: true })
    }
  }
})
