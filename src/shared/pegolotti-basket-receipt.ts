import * as z from 'zod'
import type { PegolottiBasketInput, PegolottiBasketResult } from './pegolotti-basket'
import type { PegolottiBasketDraftState } from './pegolotti-basket-carts'

export const pegolottiBasketReceiptTargetSchema = z.strictObject({
  profileId: z.string().min(1).max(128),
  receiptId: z.uuid()
})

export const pegolottiBasketReceiptCardSchema = pegolottiBasketReceiptTargetSchema.extend({
  kind: z.literal('basket-receipt'),
  calculatedAt: z.iso.datetime({ offset: true })
})

export type PegolottiBasketReceiptTarget = z.infer<typeof pegolottiBasketReceiptTargetSchema>
export type PegolottiBasketReceiptCard = z.infer<typeof pegolottiBasketReceiptCardSchema>

type SuccessfulBasket = Extract<PegolottiBasketResult, { lines: unknown }>
export type PegolottiBasketReceiptResult =
  | Omit<SuccessfulBasket, 'cartPlanId'>
  | Exclude<PegolottiBasketResult, SuccessfulBasket>

export type PegolottiBasketReceipt = {
  receiptId: string
  calculatedAt: string
  draftRevision: string
  commercialRevision: string
  result: PegolottiBasketReceiptResult
}

export type PegolottiBasketReceiptRead =
  | { status: 'matched'; receipt: PegolottiBasketReceipt }
  | { status: 'draft-changed' | 'unavailable' }

export type PegolottiBasketReceiptView = PegolottiBasketReceiptRead & {
  draft: PegolottiBasketInput
  draftRevision: string
  cartResume?: PegolottiBasketDraftState['cartResume']
}
