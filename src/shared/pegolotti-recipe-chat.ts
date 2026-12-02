import * as z from 'zod'
import { pegolottiBasketDraftRevisionSchema } from './pegolotti-basket-draft-edit'
import {
  pegolottiRecipeArchiveTargetSchema,
  pegolottiCreateRecipeSchema,
  pegolottiRecipeDraftSchema,
  pegolottiRecipePortionsSchema,
  type PegolottiRecipeArchiveTarget
} from './pegolotti-recipe-archive'
import {
  pegolottiRecipeImportId,
  PEGOLOTTI_RECIPE_IMPORT_MAX_PAGES
} from './pegolotti-recipe-import'
import {
  pegolottiRecipeBindInput,
  pegolottiRecipeConfirmInput,
  pegolottiRecipeIngredientEditInput,
  pegolottiRecipePortionsEditInput,
  pegolottiRecipeScaleInput
} from './pegolotti-recipe-edits'

export const PEGOLOTTI_READ_RECIPE_TOOL = 'lire_fiche_recette'
export const PEGOLOTTI_PREVIEW_RECIPE_NEEDS_TOOL = 'preparer_besoins_recette'
export const PEGOLOTTI_PREVIEW_RECIPE_IMPORT_TOOL = 'preparer_import_fiche_recette'
export const PEGOLOTTI_RECIPE_FILE_PICKER_TOOL = 'joindre_fiche_recette'
export const PEGOLOTTI_CREATE_RECIPE_TOOL = 'creer_fiche_recette'
export const PEGOLOTTI_COST_RECIPE_TOOL = 'estimer_cout_recette'
export const PEGOLOTTI_CONFIRM_RECIPE_TOOL = 'confirmer_fiche_recette'
export const PEGOLOTTI_UPDATE_RECIPE_PORTIONS_TOOL = 'modifier_portions_recette'
export const PEGOLOTTI_UPDATE_RECIPE_INGREDIENT_TOOL = 'modifier_ingredient_recette'
export const PEGOLOTTI_BIND_RECIPE_INGREDIENT_TOOL = 'associer_ingredient_recette'

export const pegolottiRecipeCreateToolInput = pegolottiCreateRecipeSchema.omit({ profileId: true })

export const pegolottiRecipeFilePickerInput = z.strictObject({})
export const pegolottiRecipeFilePickerCard = z.strictObject({
  kind: z.literal('recipe-file-picker'),
  profileId: z.string().min(1).max(128)
})

export const pegolottiRecipeImportToolInput = z.strictObject({
  importId: pegolottiRecipeImportId,
  draft: pegolottiRecipeDraftSchema
})

export const pegolottiRecipeImportCard = pegolottiRecipeImportToolInput.extend({
  kind: z.literal('recipe-import'),
  profileId: z.string().min(1).max(128),
  name: z.string().min(1).max(240),
  format: z.enum(['pdf', 'png']),
  pages: z.int().min(1).max(PEGOLOTTI_RECIPE_IMPORT_MAX_PAGES)
})

export function recipeImportCardMatchesCall(
  card: z.infer<typeof pegolottiRecipeImportCard>,
  tool: string,
  input: unknown
): boolean {
  const parsed = pegolottiRecipeImportToolInput.safeParse(input)
  return (
    tool === PEGOLOTTI_PREVIEW_RECIPE_IMPORT_TOOL &&
    parsed.success &&
    parsed.data.importId === card.importId &&
    JSON.stringify(parsed.data.draft) === JSON.stringify(card.draft)
  )
}

export const pegolottiRecipeNeedsToolInput = z.strictObject({
  target: pegolottiRecipeArchiveTargetSchema,
  portions: pegolottiRecipePortionsSchema
})

const recipePreparationFocus = z.strictObject({
  portions: pegolottiRecipePortionsSchema,
  previewDigest: pegolottiBasketDraftRevisionSchema.optional()
})

export const pegolottiRecipeFocus = z.strictObject({
  profileId: z.string().min(1).max(128),
  target: pegolottiRecipeArchiveTargetSchema,
  preparation: recipePreparationFocus.optional()
})

export const pegolottiRecipeCard = pegolottiRecipeFocus.extend({
  kind: z.literal('recipe-detail'),
  name: z.string().trim().min(1).max(240),
  editRevision: z.int().nonnegative()
})

export type PegolottiRecipeFocus = z.infer<typeof pegolottiRecipeFocus>
export type PegolottiRecipePreparationFocus = z.infer<typeof recipePreparationFocus>

export function sameRecipeArchiveTarget(
  left: PegolottiRecipeArchiveTarget | null | undefined,
  right: PegolottiRecipeArchiveTarget
): boolean {
  return (
    left?.recipeId === right.recipeId &&
    left.revision === right.revision &&
    left.manifestDigest === right.manifestDigest
  )
}

export function recipeCardMatchesCall(
  card: z.infer<typeof pegolottiRecipeCard>,
  tool: string,
  input: unknown
): boolean {
  if (card.preparation) {
    const request = pegolottiRecipeNeedsToolInput.safeParse(input).data
    return (
      tool === PEGOLOTTI_PREVIEW_RECIPE_NEEDS_TOOL &&
      request?.portions === card.preparation.portions &&
      sameRecipeArchiveTarget(request.target, card.target)
    )
  }
  if (tool === PEGOLOTTI_CREATE_RECIPE_TOOL) {
    const request = pegolottiRecipeCreateToolInput.safeParse(input).data
    return request?.commandId === card.target.recipeId && request.name === card.name
  }
  const schemas = {
    [PEGOLOTTI_COST_RECIPE_TOOL]: pegolottiRecipeScaleInput,
    [PEGOLOTTI_CONFIRM_RECIPE_TOOL]: pegolottiRecipeConfirmInput,
    [PEGOLOTTI_UPDATE_RECIPE_PORTIONS_TOOL]: pegolottiRecipePortionsEditInput,
    [PEGOLOTTI_UPDATE_RECIPE_INGREDIENT_TOOL]: pegolottiRecipeIngredientEditInput,
    [PEGOLOTTI_BIND_RECIPE_INGREDIENT_TOOL]: pegolottiRecipeBindInput
  }
  if (Object.hasOwn(schemas, tool)) {
    const request = schemas[tool as keyof typeof schemas].safeParse(input).data
    return sameRecipeArchiveTarget(request?.target, card.target)
  }
  return (
    tool === PEGOLOTTI_READ_RECIPE_TOOL &&
    sameRecipeArchiveTarget(pegolottiRecipeArchiveTargetSchema.safeParse(input).data, card.target)
  )
}
