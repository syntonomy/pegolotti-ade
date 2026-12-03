import { createHash } from 'node:crypto'
import type {
  PegolottiRecipeArchiveDetail,
  PegolottiRecipeArchivePage,
  PegolottiRecipeArchivePageRequest,
  PegolottiRecipeArchiveSummary,
  PegolottiRecipeArchiveTarget,
  PegolottiRecipeArchiveUnavailable
} from '../../shared/pegolotti-recipe-archive'
import type { PegolottiService } from './index'
import { localRecipeBinding } from './restaurant-recipe-identity'

export type RecipeArchiveAccess = {
  service: PegolottiService
  assertCurrent(): void
}

export type RecipeProfileAccess = {
  service: PegolottiService
  matchesProfile(): boolean
  assertAccess(): void
}

export type HistoricalRecipe = Extract<PegolottiRecipeArchiveDetail, { status: 'historical' }>

export function recipeArchiveUnavailable(
  reason: PegolottiRecipeArchiveUnavailable['reason']
): PegolottiRecipeArchiveUnavailable {
  return { status: 'unavailable', reason }
}

export async function readRecipeProfileDetail<T>(
  context: RecipeProfileAccess,
  target: PegolottiRecipeArchiveTarget,
  read: (
    recipe: HistoricalRecipe,
    binding: string,
    access: RecipeArchiveAccess,
    original: HistoricalRecipe
  ) => T | Promise<T>
): Promise<T | PegolottiRecipeArchiveUnavailable> {
  const { service, assertAccess, matchesProfile } = context
  const assertCurrent = () => {
    assertAccess()
    if (!matchesProfile()) {
      throw new Error('Le profil a changé. Relis la fiche technique.')
    }
  }
  assertCurrent()
  const local = await service.basketDraft.recipeEdits.local(target)
  if (!local) {
    return recipeArchiveUnavailable('target-unavailable')
  }
  const result = await read(
    local.recipe,
    localRecipeBinding,
    { service, assertCurrent },
    local.original
  )
  assertCurrent()
  return result
}

export async function readRecipeProfilePage(
  { service, matchesProfile, assertAccess }: RecipeProfileAccess,
  { cursor, limit }: Omit<PegolottiRecipeArchivePageRequest, 'profileId'>
): Promise<PegolottiRecipeArchivePage<PegolottiRecipeArchiveSummary>> {
  if (!matchesProfile()) {
    return recipeArchiveUnavailable('profile-changed')
  }
  assertAccess()
  const local = await service.basketDraft.recipeEdits.localRecipes()
  const version = {
    manifestDigest: createHash('sha256')
      .update(JSON.stringify(local.map((recipe) => [recipe.target.recipeId, recipe.editRevision])))
      .digest('hex'),
    revision: 0
  }
  const items: PegolottiRecipeArchiveSummary[] = local.map((recipe) => ({
    origin: 'local' as const,
    target: recipe.target,
    name: recipe.name,
    kind: recipe.kind,
    status: recipe.recipeStatus,
    declaredPortions: recipe.declaredPortions,
    outputQuantity: recipe.outputQuantity,
    outputUnit: recipe.outputUnit,
    updatedAt: recipe.updatedAt
  }))
  const offset = cursor?.offset ?? 0
  if (
    cursor &&
    (cursor.section !== 'recipes' ||
      cursor.manifestDigest !== version.manifestDigest ||
      cursor.revision !== version.revision ||
      offset >= items.length)
  ) {
    return recipeArchiveUnavailable('target-unavailable')
  }
  const nextOffset = offset + limit
  return {
    status: 'historical',
    capturedAt: local[0]?.capturedAt ?? '',
    total: items.length,
    items: items.slice(offset, nextOffset),
    next: nextOffset < items.length ? { ...version, offset: nextOffset, section: 'recipes' } : null
  }
}
