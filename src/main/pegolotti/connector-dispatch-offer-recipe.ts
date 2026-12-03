import assert from 'node:assert/strict'
import type { PegolottiConnectorId } from '../../shared/pegolotti'
import type { SupplierCommerce } from './supplier-commerce'

export async function verifyConnectorDispatchOffers(
  commerce: Pick<SupplierCommerce, 'list' | 'readDispatchOffers'>,
  id: PegolottiConnectorId,
  firstProduct = 'rice-5',
  secondProduct = 'rice-10'
): Promise<void> {
  const products = (await commerce.list(id, '', 0, 10)).products
  const quotes = await commerce.readDispatchOffers(id, products, () => true)
  const full = quotes.find(({ product }) => product.id === firstProduct)
  assert(full)
  assert.equal(full.product.amountCents, 2300)
  assert.equal(full.product.taxBasis, 'HT')
  assert.equal(full.product.availability, 'available')
  assert.equal(full.vatRate, 5.5)
  assert.equal(full.stockPacks, 6)
  assert.equal(full.availableOn, '2026-10-21')
  assert.equal(full.deliveryOn, '2026-10-22')
  assert.equal(full.validThrough, '2026-10-23')
  const unknown = quotes.find(({ product }) => product.id === secondProduct)
  assert(unknown)
  assert.equal(unknown.product.amountCents, null)
  assert.equal(unknown.product.taxBasis, null)
  assert.equal(unknown.product.availability, 'unknown')
  assert.equal(unknown.vatRate, null)
  assert.equal(unknown.stockPacks, null)
  assert.equal(unknown.availableOn, null)
  assert.equal(unknown.deliveryOn, null)
  assert.equal(unknown.validThrough, null)
  const after = (await commerce.list(id, '', 0, 10)).products
  assert.equal(after.find(({ id: productId }) => productId === firstProduct)?.amountCents, 2300)
  assert.equal(after.find(({ id: productId }) => productId === secondProduct)?.amountCents, 3900)
}
