import * as z from 'zod'
import { isPegolottiLiveSupplierId, type PegolottiLiveSupplierId } from './pegolotti'
import { PEGOLOTTI_STORE_UNITS } from './pegolotti-restaurant-store'

export const PEGOLOTTI_BASKET_DRAFT_CHANGED = 'pegolotti:basketDraftChanged'
export const pegolottiBasketDraftRevisionSchema = z.string().regex(/^[a-f0-9]{64}$/)
const profileId = z.string().min(1).max(128)
const basketQuantity = z
  .number()
  .positive()
  .max(10_000)
  .refine((value) => Math.round(value * 1000) / 1000 === value)

export const pegolottiBasketRequiredReferenceSchema = z.strictObject({
  linkId: z.uuid(),
  supplierId: z.custom<PegolottiLiveSupplierId>(isPegolottiLiveSupplierId),
  supplierProductId: z.string().min(1).max(512),
  offerName: z.string().min(1).max(512),
  unit: z.enum(PEGOLOTTI_STORE_UNITS),
  quantityPerPack: z.number().positive(),
  variant: z.string().max(512).nullable()
})
export type PegolottiBasketRequiredReference = z.infer<
  typeof pegolottiBasketRequiredReferenceSchema
>

export const pegolottiBasketReferenceSelectionSchema = z.strictObject({
  kind: z.literal('basket-draft-reference'),
  profileId,
  productId: z.uuid(),
  reference: pegolottiBasketRequiredReferenceSchema,
  offerRevision: pegolottiBasketDraftRevisionSchema,
  dispatchRevision: pegolottiBasketDraftRevisionSchema.optional()
})
export type PegolottiBasketReferenceSelection = z.infer<
  typeof pegolottiBasketReferenceSelectionSchema
>

export const pegolottiBasketNeedSchema = z.strictObject({
  productId: z.uuid(),
  quantity: basketQuantity,
  maximumQuantity: basketQuantity,
  acceptAlternatives: z.boolean().optional(),
  requiredReference: pegolottiBasketRequiredReferenceSchema.optional(),
  packQuantity: basketQuantity.optional()
})

export const pegolottiBasketDraftScopeSchema = z.strictObject({
  profileId,
  expectedRevision: pegolottiBasketDraftRevisionSchema
})

export const PEGOLOTTI_BASKET_MAX_NEEDS = 40
export const pegolottiBasketDraftSaveSchema = pegolottiBasketDraftScopeSchema.extend({
  needs: z.array(pegolottiBasketNeedSchema).max(PEGOLOTTI_BASKET_MAX_NEEDS),
  referenceSelection: pegolottiBasketReferenceSelectionSchema.optional(),
  releasedReferences: z.array(z.uuid()).max(PEGOLOTTI_BASKET_MAX_NEEDS).optional()
})

export const pegolottiBasketDraftQuantitySchema = z.strictObject({
  revision: pegolottiBasketDraftRevisionSchema,
  ...pegolottiBasketNeedSchema.pick({ productId: true, quantity: true }).shape,
  maximumQuantity: basketQuantity.optional()
})

export const pegolottiBasketDraftChangeSchema = pegolottiBasketDraftQuantitySchema.extend({
  kind: z.literal('basket-draft-change'),
  profileId,
  maximumQuantity: basketQuantity,
  previousQuantity: basketQuantity,
  previousMaximumQuantity: basketQuantity,
  productName: z.string().min(1).max(240),
  unit: z.enum(PEGOLOTTI_STORE_UNITS)
})

export type PegolottiBasketDraftSave = z.infer<typeof pegolottiBasketDraftSaveSchema>
export type PegolottiBasketDraftScope = z.infer<typeof pegolottiBasketDraftScopeSchema>
export type PegolottiBasketDraftQuantity = z.infer<typeof pegolottiBasketDraftQuantitySchema>
export type PegolottiBasketDraftChange = z.infer<typeof pegolottiBasketDraftChangeSchema>
export type PegolottiBasketDraftRequest =
  | PegolottiBasketDraftChange
  | PegolottiBasketReferenceSelection
  | { kind: 'basket-draft-open'; profileId: string; revision: string }

export function pegolottiBasketDraftChangeKey(change: PegolottiBasketDraftRequest): string {
  if (change.kind === 'basket-draft-open') {
    return JSON.stringify([change.profileId, change.kind, change.revision])
  }
  if (change.kind === 'basket-draft-reference') {
    return JSON.stringify([
      change.profileId,
      change.productId,
      change.reference.linkId,
      change.offerRevision,
      change.dispatchRevision
    ])
  }
  return JSON.stringify([
    change.profileId,
    change.revision,
    change.productId,
    change.quantity,
    change.maximumQuantity
  ])
}
