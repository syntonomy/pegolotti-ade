import * as z from 'zod'

export const restaurantStockEventKind = z.enum([
  'inventory',
  'receipt',
  'consumption',
  'loss',
  'correction'
])

export const restaurantInventoryInput = z.strictObject({
  productId: z.string().min(1).max(240),
  identity: z.hash('sha256'),
  expectedRevision: z.int().nonnegative(),
  commandId: z.uuid(),
  kind: restaurantStockEventKind.default('inventory'),
  quantity: z.number().min(-1_000_000).max(1_000_000),
  unit: z.enum(['kg', 'g', 'l', 'ml', 'piece']),
  correctsEventId: z.uuid().nullable().optional(),
  occurredAt: z.iso.datetime({ offset: true }),
  confirmedByUser: z.literal(true),
  attestation: z.string().trim().min(2).max(500)
})

export type RestaurantInventoryInput = z.input<typeof restaurantInventoryInput>
