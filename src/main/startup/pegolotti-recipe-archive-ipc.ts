import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import * as z from 'zod'
import {
  pegolottiCreateRecipeSchema,
  pegolottiRecipeArchiveTargetSchema,
  pegolottiRecipePageInput
} from '../../shared/pegolotti-recipe-archive'
import {
  pegolottiRecipeBindInput,
  pegolottiRecipeConfirmInput,
  pegolottiRecipeConfirmNeedsInput,
  pegolottiRecipeIngredientEditInput,
  pegolottiRecipePortionsEditInput,
  pegolottiRecipeScaleInput
} from '../../shared/pegolotti-recipe-edits'
import { pegolottiRecipeImportInput } from '../../shared/pegolotti-recipe-import'
import type {
  PegolottiRecipeArchiveTarget,
  PegolottiRecipeArchiveUnavailable,
  PegolottiRecipeDraftPreview
} from '../../shared/pegolotti-recipe-archive'
import type { PegolottiService } from '../pegolotti'
import {
  confirmRecipeBasketDraft,
  previewRecipeBasketDraft,
  recipeDraftSource
} from '../pegolotti/recipe-basket-draft'
import { recipeProfilePurchaseCost } from '../pegolotti/recipe-purchase-cost'
import {
  readRecipeProfileDetail,
  readRecipeProfilePage,
  recipeArchiveUnavailable as unavailable,
  type HistoricalRecipe,
  type RecipeArchiveAccess,
  type RecipeProfileAccess
} from '../pegolotti/recipe-profile-archive'
import { localRecipeBinding } from '../pegolotti/restaurant-recipe-identity'
import { recipeConfirmationIssues } from '../pegolotti/gpt-recipe-need-preview'
import { requirePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'
import { requirePegolottiActiveProfile, requirePegolottiMainWindow } from './pegolotti-main-window'

const profileId = z.string().min(1).max(128)
const pageRequest = pegolottiRecipePageInput.extend({ profileId })
const detailRequest = pegolottiRecipeArchiveTargetSchema.extend({ profileId })
const bindRequest = pegolottiRecipeBindInput.extend({ profileId })
const previewRequest = pegolottiRecipeScaleInput.extend({ profileId })
const editRequest = z.discriminatedUnion('kind', [
  pegolottiRecipeConfirmInput.extend({ profileId, kind: z.literal('confirm') }),
  pegolottiRecipePortionsEditInput.extend({ profileId, kind: z.literal('portions') }),
  pegolottiRecipeIngredientEditInput.extend({ profileId, kind: z.literal('ingredient') })
])
const confirmRequest = pegolottiRecipeConfirmNeedsInput.extend({ profileId })

async function withStoreLinks(
  recipe: HistoricalRecipe,
  binding: string,
  service: PegolottiService
) {
  return {
    ...recipe,
    storeLinks: await service.basketDraft.recipeNeedBindings.read(binding, recipe),
    ...(recipe.kind === 'recipe' &&
      recipe.recipeStatus === 'draft' && {
        confirmationIssues: recipeConfirmationIssues(recipe)
      })
  }
}

export function registerPegolottiRecipeArchiveIpc(
  readService: (event: IpcMainInvokeEvent, start: false) => PegolottiService
): void {
  async function withProfile<T>(
    event: IpcMainInvokeEvent,
    requestedProfile: string,
    run: (profile: RecipeProfileAccess) => T | Promise<T>
  ): Promise<T | PegolottiRecipeArchiveUnavailable> {
    requirePegolottiMainWindow(event)
    if (requestedProfile !== requirePegolottiActiveProfile()) {
      return unavailable('profile-changed')
    }
    const assertAccess = await requirePegolottiCommercialAccess('recipes', requestedProfile)
    requirePegolottiMainWindow(event)
    if (requestedProfile !== requirePegolottiActiveProfile()) {
      return unavailable('profile-changed')
    }
    assertAccess()
    const service = readService(event, false)
    const matchesProfile = () => {
      requirePegolottiMainWindow(event)
      return (
        requestedProfile === requirePegolottiActiveProfile() &&
        readService(event, false) === service
      )
    }
    return run({ service, matchesProfile, assertAccess })
  }

  function readRecipe<T>(
    event: IpcMainInvokeEvent,
    requestedProfile: string,
    target: PegolottiRecipeArchiveTarget,
    run: (
      recipe: HistoricalRecipe,
      archiveBinding: string,
      access: RecipeArchiveAccess,
      original: HistoricalRecipe
    ) => T | Promise<T>
  ): Promise<T | PegolottiRecipeArchiveUnavailable> {
    return withProfile(event, requestedProfile, (profile) =>
      readRecipeProfileDetail(profile, target, run)
    )
  }

  ipcMain.handle('pegolotti:recipeArchive:recipes', (event, input: unknown) => {
    const { profileId: requestedProfile, ...page } = pageRequest.parse(input)
    return withProfile(event, requestedProfile, (profile) => readRecipeProfilePage(profile, page))
  })
  ipcMain.handle('pegolotti:recipeArchive:create', (event, input: unknown) => {
    const request = pegolottiCreateRecipeSchema.parse(input)
    return withProfile(
      event,
      request.profileId,
      async ({ service, matchesProfile, assertAccess }) =>
        withStoreLinks(
          await service.basketDraft.recipeEdits.create(request, () => {
            assertAccess()
            if (!matchesProfile()) {
              throw new Error('Le profil Pegolotti a changé.')
            }
          }),
          localRecipeBinding,
          service
        )
    )
  })
  ipcMain.handle('pegolotti:recipeArchive:stageImport', (event, input: unknown) => {
    const request = pegolottiRecipeImportInput.parse(input)
    return withProfile(event, request.profileId, ({ service, matchesProfile, assertAccess }) =>
      service.basketDraft.recipeEdits.stageImport(request, () => {
        assertAccess()
        if (!matchesProfile()) {
          throw new Error('Le profil Pegolotti a changé.')
        }
      })
    )
  })
  ipcMain.handle('pegolotti:recipeArchive:detail', (event, input: unknown) => {
    const { profileId: requestedProfile, ...target } = detailRequest.parse(input)
    return readRecipe(event, requestedProfile, target, (recipe, binding, { service }) =>
      withStoreLinks(recipe, binding, service)
    )
  })

  ipcMain.handle('pegolotti:recipeArchive:saveEdit', (event, input: unknown) => {
    const request = editRequest.parse(input)
    return readRecipe(
      event,
      request.profileId,
      request.target,
      async (_recipe, binding, { service, assertCurrent }, original) =>
        withStoreLinks(
          await service.basketDraft.recipeEdits.save(binding, original, request, assertCurrent),
          binding,
          service
        )
    )
  })

  ipcMain.handle('pegolotti:recipeArchive:bindIngredient', async (event, input: unknown) => {
    const request = bindRequest.parse(input)
    const result = await readRecipe(
      event,
      request.profileId,
      request.target,
      (recipe, binding, { service, assertCurrent }) =>
        service.basketDraft.recipeNeedBindings.bind(
          binding,
          recipe,
          request,
          service.restaurantStore,
          assertCurrent
        )
    )
    if (!Array.isArray(result)) {
      throw new Error('Cette fiche a changé. Relis-la avant de choisir un article.')
    }
    return result
  })

  ipcMain.handle(
    'pegolotti:recipeArchive:previewNeeds',
    (event, input: unknown): Promise<PegolottiRecipeDraftPreview> => {
      const request = previewRequest.parse(input)
      return readRecipe(event, request.profileId, request.target, (recipe, binding, access) =>
        previewRecipeBasketDraft(
          recipeDraftSource(request.profileId, recipe, binding, access),
          request
        )
      )
    }
  )

  ipcMain.handle('pegolotti:recipeArchive:estimateCost', (event, input: unknown) => {
    const request = previewRequest.parse(input)
    return readRecipe(event, request.profileId, request.target, (recipe, binding, { service }) =>
      recipeProfilePurchaseCost(service, binding, recipe, request)
    )
  })

  ipcMain.handle('pegolotti:recipeArchive:confirmNeeds', async (event, input: unknown) => {
    const request = confirmRequest.parse(input)
    const result = await readRecipe(
      event,
      request.profileId,
      request.target,
      (recipe, binding, access) =>
        confirmRecipeBasketDraft(
          recipeDraftSource(request.profileId, recipe, binding, access),
          request
        )
    )
    if ('status' in result) {
      throw new Error('Cette fiche a changé. Relis-la avant de confirmer la préparation.')
    }
    return result
  })
}
