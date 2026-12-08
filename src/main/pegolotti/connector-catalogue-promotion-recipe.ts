import assert from 'node:assert/strict'
import type { PegolottiConnectorId } from '../../shared/pegolotti'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiPromotionPeriod } from '../../shared/pegolotti-catalogue'
import type { connectorRecipeFixture } from './connector-recipe-fixture'
import type { PegolottiService } from './index'

export async function verifyConnectorCataloguePromotions(
  service: PegolottiService,
  supplierId: PegolottiConnectorId,
  fixture: ReturnType<typeof connectorRecipeFixture>,
  declared: PegolottiDeclarativeSupplierManifest['promotions'],
  firstProduct = 'rice-5',
  secondProduct = 'rice-10'
): Promise<void> {
  if (!declared) {
    return
  }
  const { commerce } = service
  const promotions = commerce.promotions
  assert(promotions)
  if (declared.mode === 'unavailable') {
    assert.equal((await commerce.state(supplierId)).promotionCoverage, 'unavailable')
    await assert.rejects(promotions.run(supplierId, 'recipe-promotion-unavailable'))
    return
  }

  const initial = await commerce.list(supplierId, '', 0, 10)
  assert.equal(initial.products.length, 2)
  assert(
    initial.products.every(
      ({ promotion, promotionEvidence }) =>
        promotion === 'active' && promotionEvidence?.kind === 'supplier-listing'
    )
  )
  const periods = async (id: string): Promise<PegolottiPromotionPeriod[] | undefined> =>
    (
      await commerce.list(supplierId, '', 0, 10, undefined, { promotionHistory: true })
    ).products.find((product) => product.id === id)?.promotionPeriods

  const first = await promotions.run(supplierId, 'recipe-promotion-opened')
  assert(first)
  assert.equal(first.status, 'done')
  assert.equal(first.coverage, declared.coverage)
  assert.equal(first.count, 2)
  const initialCheck = initial.state.promotionCheck
  const opened = {
    firstSeenAt: initialCheck?.status === 'done' ? initialCheck.checkedAt : first.checkedAt,
    lastSeenAt: first.checkedAt,
    endedAt: null
  }
  assert.deepEqual(await periods(firstProduct), [opened])
  assert.deepEqual(await periods(secondProduct), [opened])

  fixture.setPromotionCheck('partial')
  const partial = await promotions.run(supplierId, 'recipe-promotion-partial')
  assert(partial)
  assert.equal(partial.status, 'done')
  assert.equal(partial.coverage, 'partial')
  assert.equal(partial.count, 0)
  const regular = { ...opened, endedAt: partial.checkedAt }
  assert.deepEqual(await periods(firstProduct), [regular])
  assert.deepEqual(await periods(secondProduct), [opened])

  fixture.setPromotionCheck('settled')
  const settled = await promotions.run(supplierId, 'recipe-promotion-settled')
  assert(settled)
  assert.equal(settled.status, 'done')
  assert.equal(settled.coverage, declared.coverage)
  assert.equal(settled.count, 0)
  assert.deepEqual(await periods(firstProduct), [regular])
  assert.deepEqual(await periods(secondProduct), [{ ...opened, endedAt: settled.checkedAt }])
}
