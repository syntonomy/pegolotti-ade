import { expect, it } from 'vitest'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import Database from '../sqlite/sync-database'
import type { SupplierAdapter, SupplierDispatchOffer } from './supplier-adapter'
import { SupplierCatalogueProducts } from './supplier-catalogue-products'
import { SupplierCommerce } from './supplier-commerce'
import { SupplierPortalHttpError } from './supplier-failure-log'
import { initializeSupplierSchema } from './supplier-schema'

it('quotes the exact attached reference without persisting it and rejects a changed read context', async () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec("INSERT INTO suppliers (id) VALUES ('metro');")
    const catalogue = new SupplierCatalogueProducts((work) => work(db))
    const saved: PegolottiCatalogueProduct = {
      id: 'BTY-RECIPE019',
      supplierId: 'metro',
      name: 'Colis de recette',
      sourceUrl: 'https://shop.metro.fr/shop/pv/BTY-RECIPE/0001/0001',
      observedAt: '2020-10-02T10:00:00Z',
      availability: 'unavailable',
      amountCents: 2400,
      taxBasis: 'HT'
    }
    db.prepare('INSERT INTO supplierCatalogueProducts VALUES (?, ?, ?, ?, ?, ?)').run(
      'metro',
      saved.id,
      'recipe',
      '',
      '',
      JSON.stringify(saved)
    )
    const fresh: SupplierDispatchOffer = {
      product: {
        ...saved,
        availability: 'available',
        observedAt: '2020-10-03T10:00:00Z',
        amountCents: 2100,
        attributes: [{ name: 'Poids publié', value: '130g' }]
      },
      stockPacks: 3,
      vatRate: null,
      fulfillment: 'pickup',
      availableOn: null,
      deliveryOn: '2020-10-03',
      validThrough: null
    }
    let read = async () => fresh
    let attached = 'bound-recipe-account'
    let active = true
    const provider: SupplierAdapter = {
      id: 'metro',
      name: 'METRO',
      description: 'Recette',
      async readDispatchOffer(account, product) {
        expect(account).toBe('bound-recipe-account')
        expect(product).toMatchObject({ id: 'BTY-RECIPE019', availability: 'unavailable' })
        return read()
      }
    }
    let current = provider
    const commerce = new SupplierCommerce(
      catalogue,
      () => current,
      async () => attached,
      undefined,
      undefined,
      undefined,
      undefined,
      () => attached
    )
    const check = () => commerce.checkLiveOffer('metro', saved.id, () => active)
    const previous = catalogue.product('metro', saved.id)
    await expect(commerce.readDispatchOffers('metro', [saved], async () => false)).resolves.toEqual(
      []
    )
    await expect(check()).resolves.toMatchObject({
      status: 'verified',
      availability: 'available',
      amountCents: 2100,
      taxBasis: 'HT',
      observedAt: '2020-10-03T10:00:00Z',
      stockPacks: 3,
      measurements: [{ key: 'publishedWeight', unit: 'g', value: 130, status: 'observed' }],
      fulfillment: 'pickup',
      deliveryOn: '2020-10-03'
    })
    expect(catalogue.product('metro', saved.id)).toEqual(previous)

    read = async () => ({
      ...fresh,
      stockPacks: null,
      product: {
        ...fresh.product,
        availability: 'unknown',
        stockEvidence: {
          reportedQuantity: -1386,
          orderAllowed: true,
          outOfStockOrderAllowed: true
        }
      }
    })
    await expect(check()).resolves.toMatchObject({
      status: 'verified',
      availability: 'unknown',
      stockPacks: null,
      stockEvidence: { reportedQuantity: -1386, orderAllowed: true, outOfStockOrderAllowed: true }
    })

    read = async () => ({ ...fresh, product: { ...fresh.product, id: 'other-variant' } })
    await expect(check()).resolves.toEqual({ status: 'not-verified' })
    read = async () => {
      throw new SupplierPortalHttpError('Réponse du portail', 429)
    }
    await expect(check()).resolves.toEqual({ status: 'rate-limited' })

    for (const change of [
      () => {
        active = false
      },
      () => {
        attached = 'other-account'
      },
      () => {
        current = { ...provider }
      },
      () =>
        db
          .prepare('UPDATE supplierCatalogueProducts SET document=? WHERE supplierId=? AND id=?')
          .run(JSON.stringify({ ...saved, observedAt: '2020-10-04T10:00:00Z' }), 'metro', saved.id)
    ]) {
      active = true
      attached = 'bound-recipe-account'
      current = provider
      const started = Promise.withResolvers<void>()
      const response = Promise.withResolvers<SupplierDispatchOffer>()
      read = () => {
        started.resolve()
        return response.promise
      }
      const checking = check()
      await started.promise
      change()
      response.resolve(fresh)
      await expect(checking).resolves.toEqual({ status: 'changed' })
    }
    expect(catalogue.product('metro', saved.id)).toMatchObject({
      observedAt: '2020-10-04T10:00:00Z',
      amountCents: 2400,
      availability: 'unavailable'
    })
  } finally {
    db.close()
  }
})
