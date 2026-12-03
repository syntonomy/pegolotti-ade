import { createHash } from 'node:crypto'
import type {
  PegolottiRecipeArchiveDetail,
  PegolottiRecipeDraftConfirmation,
  PegolottiRecipeDraftPreview,
  PegolottiRecipePreparationRequest
} from '../../shared/pegolotti-recipe-archive'
import { pegolottiBasketCalculation } from './basket-calculation'
import { previewGptRecipeNeeds } from './gpt-recipe-need-preview'
import type { PegolottiService } from './index'
import type { RecipeArchiveAccess } from './recipe-profile-archive'

type Recipe = Extract<PegolottiRecipeArchiveDetail, { status: 'historical' }>
type Source = {
  profileId: string
  archiveBinding: string
  recipe: Recipe
  service: PegolottiService
  isCurrent(): boolean
}

export function recipeDraftSource(
  profileId: string,
  recipe: Recipe,
  archiveBinding: string,
  { service, assertCurrent }: RecipeArchiveAccess
): Source {
  return {
    profileId,
    archiveBinding,
    recipe,
    service,
    isCurrent() {
      assertCurrent()
      return true
    }
  }
}

export async function previewRecipeBasketDraft(
  { profileId, archiveBinding, recipe, service, isCurrent }: Source,
  request: PegolottiRecipePreparationRequest
): Promise<PegolottiRecipeDraftPreview> {
  const calculation = pegolottiBasketCalculation(service)
  const saved = await calculation.readSavedDraft({ isCurrent })
  const bindings = await service.basketDraft.recipeNeedBindings.read(archiveBinding, recipe)
  const projected = previewGptRecipeNeeds({ profileId, recipe, bindings }, request)
  if (projected.status !== 'preview') {
    return projected
  }
  const existing = new Map(
    saved.draft.needs.map(({ productId, quantity }) => [productId, quantity])
  )
  const lines = projected.lines.map((line) => {
    const existingQuantity = existing.get(line.productId)
    return { ...line, alreadyInDraft: existingQuantity !== undefined, existingQuantity }
  })
  const additions = lines.filter(({ alreadyInDraft }) => !alreadyInDraft)
  if (existing.size + additions.length > 40) {
    return { status: 'blocked', issues: [{ ingredientId: null, reason: 'draft-capacity' }] }
  }
  const previewDigest = createHash('sha256')
    .update(
      JSON.stringify([
        archiveBinding,
        saved.revision,
        recipe.editRevision ?? 0,
        projected.recipe,
        lines
      ])
    )
    .digest('hex')
  return {
    ...projected,
    lines,
    requiresRoundingReview: additions.some(({ roundedUp }) => roundedUp),
    draftRevision: saved.revision,
    previewDigest
  }
}

export async function confirmRecipeBasketDraft(
  source: Source,
  {
    expectedDraftRevision,
    previewDigest,
    roundingAccepted,
    ...request
  }: PegolottiRecipeDraftConfirmation
): Promise<{ added: number; revision: string }> {
  const preview = await previewRecipeBasketDraft(source, request)
  if (
    preview.status !== 'preview' ||
    preview.draftRevision !== expectedDraftRevision ||
    preview.previewDigest !== previewDigest
  ) {
    throw new Error('Les besoins ou la préparation ont changé. Relis l’aperçu avant de confirmer.')
  }
  if (preview.requiresRoundingReview && !roundingAccepted) {
    throw new Error('Confirme les quantités arrondies avant de les ajouter.')
  }
  const additions = preview.lines.flatMap(({ alreadyInDraft, productId, draftQuantity }) =>
    alreadyInDraft ? [] : [{ productId, quantity: draftQuantity, maximumQuantity: draftQuantity }]
  )
  const calculation = pegolottiBasketCalculation(source.service)
  const saved = await calculation.readSavedDraft(source)
  const updated = await calculation.saveDraft(
    {
      profileId: source.profileId,
      expectedRevision: expectedDraftRevision,
      needs: [...saved.draft.needs, ...additions]
    },
    source
  )
  return { added: additions.length, revision: updated.revision }
}
