import { expect, it } from 'vitest'
import type { PegolottiPurchaseEvidence } from '../../../../shared/pegolotti-purchase-statistics'
import { purchaseHistorySeries } from './pegolotti-purchase-history-series'

function purchase(date: string, amountHtCents: number | null): PegolottiPurchaseEvidence {
  return {
    id: date,
    orderId: date,
    orderReference: date,
    orderProvenance: 'portal',
    supplierId: 'metro',
    labels: [],
    date,
    quantity: 1,
    amountHtCents
  }
}

it('keeps missing documented amounts separate from periods without orders', () => {
  const now = new Date('2026-11-26T12:00:00.000Z')
  const orders = [
    purchase('2026-08-01', 700),
    purchase('2026-09-01', null),
    purchase('2026-11-01', null),
    purchase('2026-11-02', 1_100)
  ]
  expect(
    purchaseHistorySeries(orders, 'all', now).buckets.map(
      ({ key, orderCount, amountHtCents, amountCoverage }) => [
        key,
        orderCount,
        amountHtCents,
        amountCoverage.known,
        amountCoverage.total
      ]
    )
  ).toEqual([
    ['2026-08-01', 1, 700, 1, 1],
    ['2026-09-01', 1, null, 0, 1],
    ['2026-10-01', 0, 0, 0, 0],
    ['2026-11-01', 2, 1_100, 1, 2]
  ])
})

it('clips the intervals selected on the chart to a custom inclusive date range', () => {
  const orders = [
    purchase('2026-04-01', 350),
    purchase('2026-04-02', 700),
    purchase('2026-04-20', 900),
    purchase('2026-04-21', 450)
  ]
  const { buckets } = purchaseHistorySeries(orders, 'all', new Date('2026-11-26T12:00:00Z'), {
    from: '2026-04-02',
    through: '2026-04-20'
  })
  expect(buckets.map(({ from, through, orderCount }) => [from, through, orderCount])).toEqual([
    ['2026-04-02', '2026-04-05', 1],
    ['2026-04-06', '2026-04-12', 0],
    ['2026-04-13', '2026-04-19', 0],
    ['2026-04-20', '2026-04-20', 1]
  ])
})
