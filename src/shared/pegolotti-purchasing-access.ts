import * as z from 'zod'
import { pegolottiBasketDraftRevisionSchema } from './pegolotti-basket-draft-edit'
import type { PegolottiBasketReceiptCard } from './pegolotti-basket-receipt'
import { pegolottiLiveSupplierIdSchema } from './pegolotti-supplier-id-schema'

export const PEGOLOTTI_CALCULATE_PURCHASING_TOOL = 'calculer_preparation_commande'
export const pegolottiPurchasingCalculationSchema = z.strictObject({
  revision: pegolottiBasketDraftRevisionSchema
})

export const pegolottiPurchasingAccessApprovalSchema = z.strictObject({
  profileId: z.string().min(1).max(128),
  proposalId: z.uuid()
})

export const pegolottiPurchasingAccessCardSchema = pegolottiPurchasingAccessApprovalSchema.extend({
  kind: z.literal('basket-supplier-access'),
  draftRevision: pegolottiBasketDraftRevisionSchema,
  expiresAt: z.int().positive(),
  suppliers: z
    .array(
      z.object({
        supplierId: pegolottiLiveSupplierIdSchema,
        supplierName: z.string().trim().min(1).max(150)
      })
    )
    .min(1)
})

export type PegolottiPurchasingAccessApproval = z.infer<
  typeof pegolottiPurchasingAccessApprovalSchema
>
export type PegolottiPurchasingAccessCard = z.infer<typeof pegolottiPurchasingAccessCardSchema>
export type PegolottiPurchasingAccessResult =
  | { status: 'calculated'; receipt: PegolottiBasketReceiptCard }
  | { status: 'granted'; issue: string }

export function purchasingAccessMatchesCall(
  result: PegolottiPurchasingAccessCard,
  tool: string,
  input: unknown
): boolean {
  return (
    tool === PEGOLOTTI_CALCULATE_PURCHASING_TOOL &&
    pegolottiPurchasingCalculationSchema.safeParse(input).data?.revision === result.draftRevision
  )
}

export function readPegolottiPurchasingAccessCard(
  text: string
): PegolottiPurchasingAccessCard | undefined {
  if (text.length > 4_096) {
    return undefined
  }
  try {
    return pegolottiPurchasingAccessCardSchema.safeParse(JSON.parse(text)).data
  } catch {
    return undefined
  }
}
