import * as z from 'zod'
import { pegolottiBasketDraftRevisionSchema } from './pegolotti-basket-draft-edit'
import {
  pegolottiRecipeArchiveTargetSchema,
  pegolottiRecipePortionsSchema
} from './pegolotti-recipe-archive'

const target = { target: pegolottiRecipeArchiveTargetSchema }
const ingredientId = pegolottiRecipeArchiveTargetSchema.shape.recipeId

export const pegolottiRecipeBindInput = z.strictObject({
  ...target,
  ingredientId,
  productId: z.uuid(),
  expectedLinkProof: pegolottiBasketDraftRevisionSchema.nullable()
})

export const pegolottiRecipeScaleInput = z.strictObject({
  ...target,
  portions: pegolottiRecipePortionsSchema
})

const revision = { ...target, expectedRevision: z.int().nonnegative() }
export const pegolottiRecipeConfirmInput = z.strictObject(revision)
export const pegolottiRecipePortionsEditInput = pegolottiRecipeConfirmInput.extend({
  portions: pegolottiRecipePortionsSchema
})
export const pegolottiRecipeIngredientEditInput = pegolottiRecipeConfirmInput.extend({
  ingredientId,
  quantity: z.number().positive().max(1_000_000),
  unit: z.enum(['kg', 'g', 'l', 'ml', 'piece'])
})

export const pegolottiRecipeConfirmNeedsInput = pegolottiRecipeScaleInput.extend({
  expectedDraftRevision: pegolottiBasketDraftRevisionSchema,
  previewDigest: pegolottiBasketDraftRevisionSchema,
  roundingAccepted: z.boolean()
})
