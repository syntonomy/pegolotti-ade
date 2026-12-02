import { expect, it } from 'vitest'
import {
  summarizePurchaseHistory,
  summarizePurchaseReferencePrices
} from './pegolotti-purchase-history-analysis'
import type {
  PegolottiPurchaseEvidence,
  PegolottiPurchaseEvidenceLine
} from './pegolotti-purchase-statistics'

function line(
  amountHtCents: number | null,
  storeQuantity: number | null,
  details: Partial<PegolottiPurchaseEvidenceLine> = {}
): PegolottiPurchaseEvidenceLine {
  return {
    source: 'order',
    supplierId: 'metro',
    documentId: 'order',
    documentLabel: 'Commande 1',
    documentDate: null,
    lineNumber: 1,
    name: 'Yaourt fraise',
    reference: 'SKU',
    taxBasis: 'HT',
    orderedQuantity: 1,
    storeQuantity,
    unitPriceMicros: null,
    amountHtCents,
    ...details
  }
}

function order(
  orderId: string,
  date: string | null,
  lines: PegolottiPurchaseEvidenceLine[],
  supplierId: PegolottiPurchaseEvidence['supplierId'] = 'metro'
): PegolottiPurchaseEvidence {
  return {
    id: `${supplierId}:${orderId}`,
    orderId,
    orderReference: orderId,
    orderProvenance: 'portal',
    supplierId,
    labels: [],
    date,
    quantity: null,
    amountHtCents: null,
    lines: lines.map((entry, index) => ({
      ...entry,
      supplierId,
      documentId: orderId,
      documentDate: date,
      lineNumber: index + 1
    }))
  }
}

it('keeps coverage separate from comparable prices and counts each supplier order once', () => {
  const metro = order('B', '2026-02-07', [line(100, 1), line(null, 6), line(300, null)])
  const result = summarizePurchaseHistory([
    order('A', '2026-02-03', [line(200, 4)]),
    metro,
    { ...metro, id: 'repeated-evidence' },
    order('A', '2026-02-15', [line(300, 3)], 'bullays'),
    { ...order('C', null, [line(null, null)]), orderProvenance: 'reconstructed' }
  ])

  expect(result).toMatchObject({
    orderCount: 4,
    reconstructedOrders: 1,
    undatedOrders: 1,
    amountHtCents: 900,
    amountCoverage: { known: 4, total: 6 },
    quantity: 14,
    quantityCoverage: { known: 4, total: 6 },
    completeOrderAmountAverageHtCents: 250,
    cadence: {
      firstDate: '2026-02-03',
      lastDate: '2026-02-15',
      purchaseDays: 3,
      medianGapDays: 6,
      lastGapDays: 8
    },
    unitPrice: {
      weightedHtCents: 75,
      minHtCents: 50,
      maxHtCents: 100,
      knownLines: 3,
      totalLines: 6
    },
    suppliers: [
      {
        supplierId: 'metro',
        orderCount: 3,
        amountHtCents: 600,
        unitPrice: {
          weightedHtCents: 60,
          latest: { date: '2026-02-07', supplierId: 'metro', rateHtCents: 100 },
          previousSameSupplier: { date: '2026-02-03', supplierId: 'metro', rateHtCents: 50 }
        }
      },
      { supplierId: 'bullays', orderCount: 1, amountHtCents: 300 }
    ]
  })
})

it('compares documented price tiers only for a stable supplier reference and packaging', () => {
  const printed = (
    unitPriceMicros: number,
    printedPackQuantity = '1',
    taxBasis: 'HT' | 'TTC' = 'HT',
    paid?: { amountHtCents: number; orderedQuantity: number }
  ) => line(null, null, { unitPriceMicros, printedPackQuantity, taxBasis, ...paid })
  const result = summarizePurchaseReferencePrices([
    order('A', '2026-07-04', [
      printed(2_380_000, '1', 'HT', { amountHtCents: 238, orderedQuantity: 1 })
    ]),
    order('B', '2026-08-10', [
      printed(2_550_000, '1,00', 'HT', { amountHtCents: 510, orderedQuantity: 2 })
    ]),
    order('C', '2026-09-10', [printed(2_740_000)]),
    order('D', '2026-10-05', [printed(2_740_000)]),
    order('E', '2026-10-18', [printed(4_500_000, '2')]),
    order('F', '2026-10-20', [printed(7_500_000, '1', 'TTC')])
  ])

  expect(result).toEqual([
    {
      supplierId: 'metro',
      reference: 'SKU',
      name: 'Yaourt fraise',
      billingUnit: null,
      printedPackQuantity: '1',
      orderCount: 4,
      minHtMicros: 2_380_000,
      maxHtMicros: 2_740_000,
      weightedHtMicros: 2_493_333,
      knownQuantity: 3,
      latest: { date: '2026-10-05', htMicros: 2_740_000 },
      previous: { date: '2026-08-10', htMicros: 2_550_000 }
    },
    {
      supplierId: 'metro',
      reference: 'SKU',
      name: 'Yaourt fraise',
      billingUnit: null,
      printedPackQuantity: '2',
      orderCount: 1,
      minHtMicros: 4_500_000,
      maxHtMicros: 4_500_000,
      weightedHtMicros: null,
      knownQuantity: null,
      latest: { date: '2026-10-18', htMicros: 4_500_000 },
      previous: null
    }
  ])
})

it('withholds the latest price when the same day has conflicting observations', () => {
  const printed = (unitPriceMicros: number) =>
    line(null, null, { unitPriceMicros, printedPackQuantity: '1' })
  const [price] = summarizePurchaseReferencePrices([
    order('A', '2026-11-03', [printed(2_100_000)]),
    order('B', '2026-11-15', [printed(2_200_000)]),
    order('C', '2026-11-15', [printed(2_300_000)])
  ])
  expect(price).toMatchObject({
    minHtMicros: 2_100_000,
    maxHtMicros: 2_300_000,
    latest: null,
    previous: null
  })
})
