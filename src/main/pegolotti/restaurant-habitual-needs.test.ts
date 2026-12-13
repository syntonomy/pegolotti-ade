import { expect, it } from 'vitest'
import { proposeHabitualNeeds } from './restaurant-habitual-needs'

const product = (id: string, unit: 'kg' | 'piece') => ({
  id,
  name: id,
  unit,
  createdAt: '2026-01-01'
})
const orders = (...rows: [string, number | null][]) =>
  rows.map(([date, quantity]) => ({
    id: date,
    orderId: date,
    orderReference: null,
    orderProvenance: 'portal' as const,
    supplierId: 'bullays' as const,
    labels: [],
    date,
    quantity,
    amountHtCents: null
  }))

it('proposes articles due again at their usual quantity, rounded to the reference packs', () => {
  const needs = proposeHabitualNeeds(
    [
      // Every 7 days, last on 12-07: due on 12-14, within the lead days on 12-13.
      {
        product: product('beurre', 'kg'),
        evidence: orders(['2026-12-07', 5], ['2026-11-30', 4], ['2026-11-23', 6])
      },
      // Bought twice the same day counts as one order of 30 pieces.
      {
        product: product('pain', 'piece'),
        evidence: orders(
          ['2026-12-01', 10],
          ['2026-12-01', 20],
          ['2026-11-21', 30],
          ['2026-11-11', 30]
        )
      },
      // Every 7 days but ordered yesterday: not due yet.
      {
        product: product('creme', 'kg'),
        evidence: orders(['2026-12-12', 2], ['2026-12-05', 2], ['2026-11-28', 2])
      },
      // Every 7 days, last order 40 days ago: no longer bought.
      {
        product: product('sucre', 'kg'),
        evidence: orders(['2026-11-03', 1], ['2026-10-27', 1], ['2026-10-20', 1])
      },
      // Only two orders: no rhythm yet.
      {
        product: product('farine', 'kg'),
        evidence: orders(['2026-12-01', 1], ['2026-11-01', 1])
      }
    ],
    new Map([
      ['beurre', { quantityPerPack: 2, minQuantity: 2, quantityStep: 2 }],
      ['pain', { quantityPerPack: 12, minQuantity: null, quantityStep: null }]
    ]),
    '2026-12-13'
  )

  expect(needs).toEqual([
    {
      product: product('pain', 'piece'),
      quantity: 36,
      usualQuantity: 30,
      cadenceDays: 10,
      lastOrderedOn: '2026-12-01',
      dueOn: '2026-12-11',
      orders: 3
    },
    {
      product: product('beurre', 'kg'),
      quantity: 8,
      usualQuantity: 5,
      cadenceDays: 7,
      lastOrderedOn: '2026-12-07',
      dueOn: '2026-12-14',
      orders: 3
    }
  ])
})
