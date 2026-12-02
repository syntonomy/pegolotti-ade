import * as z from 'zod'
import type { PegolottiInventoryView } from './pegolotti-commercial-modules'
import { PEGOLOTTI_STORE_UNITS } from './pegolotti-restaurant-store'

export const PEGOLOTTI_PROPOSE_STOCK_CORRECTION_TOOL = 'proposer_correction_stock'

const profileId = z.string().min(1).max(128)
const productId = z.string().min(1).max(240)
const stockName = z.string().min(1).max(150)
const unit = z.enum(PEGOLOTTI_STORE_UNITS)

export const pegolottiStockItem = z.object({
  kind: z.literal('stock-item'),
  source: z.literal('local-observation'),
  profileId,
  productId,
  name: stockName,
  unit,
  revision: z.int().nonnegative(),
  balance: z.discriminatedUnion('status', [
    z.object({ status: z.literal('known'), quantity: z.number().nonnegative() }),
    z.object({ status: z.enum(['no_inventory', 'invalid_balance']), quantity: z.null() })
  ]),
  observedAt: z.iso.datetime({ offset: true }).nullable()
})

export const pegolottiStockCorrectionRequest = z.strictObject({
  productId,
  expectedRevision: z.int().positive(),
  correctsEventId: z.uuid(),
  eventRevision: z
    .int()
    .positive()
    .max(Number.MAX_SAFE_INTEGER - 1),
  quantity: z
    .number()
    .min(-1_000_000)
    .max(1_000_000)
    .refine((value) => value !== 0 && Math.round(value * 1_000_000) / 1_000_000 === value),
  reason: z.string().trim().min(2).max(500)
})

export const pegolottiStockCorrectionProposal = pegolottiStockCorrectionRequest.extend({
  kind: z.literal('stock-correction-proposal'),
  profileId,
  name: stockName,
  identity: z.hash('sha256'),
  unit
})

export type PegolottiStockCorrectionProposal = z.infer<typeof pegolottiStockCorrectionProposal>

export function findPegolottiStockCorrectionEvent(
  inventory: PegolottiInventoryView,
  request: z.infer<typeof pegolottiStockCorrectionRequest>
) {
  if (
    inventory.productId !== request.productId ||
    inventory.revision !== request.expectedRevision ||
    (inventory.unit === 'piece' && !Number.isInteger(request.quantity))
  ) {
    return undefined
  }
  return inventory.events.find(
    (event) =>
      event.commandId === request.correctsEventId &&
      event.revision === request.eventRevision &&
      event.kind !== 'inventory' &&
      event.kind !== 'correction'
  )
}

export function stockCorrectionProposalMatchesCall(
  proposal: PegolottiStockCorrectionProposal,
  tool: string,
  input: unknown
): boolean {
  if (tool !== PEGOLOTTI_PROPOSE_STOCK_CORRECTION_TOOL) {
    return false
  }
  const args = pegolottiStockCorrectionRequest.safeParse(input).data
  return (
    args?.productId === proposal.productId &&
    args.expectedRevision === proposal.expectedRevision &&
    args.correctsEventId === proposal.correctsEventId &&
    args.eventRevision === proposal.eventRevision &&
    args.quantity === proposal.quantity &&
    args.reason === proposal.reason
  )
}
