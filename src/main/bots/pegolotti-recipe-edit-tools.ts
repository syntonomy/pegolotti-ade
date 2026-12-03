import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  PEGOLOTTI_BIND_RECIPE_INGREDIENT_TOOL,
  PEGOLOTTI_CONFIRM_RECIPE_TOOL,
  PEGOLOTTI_CREATE_RECIPE_TOOL,
  PEGOLOTTI_UPDATE_RECIPE_INGREDIENT_TOOL,
  PEGOLOTTI_UPDATE_RECIPE_PORTIONS_TOOL,
  pegolottiRecipeCreateToolInput
} from '../../shared/pegolotti-recipe-chat'
import type { PegolottiRecipeEdit } from '../../shared/pegolotti-recipe-archive'
import {
  pegolottiRecipeBindInput,
  pegolottiRecipeConfirmInput,
  pegolottiRecipeConfirmNeedsInput,
  pegolottiRecipeIngredientEditInput,
  pegolottiRecipePortionsEditInput
} from '../../shared/pegolotti-recipe-edits'
import type { PegolottiService } from '../pegolotti'
import { confirmRecipeBasketDraft, recipeDraftSource } from '../pegolotti/recipe-basket-draft'
import {
  readRecipeProfileDetail,
  type HistoricalRecipe,
  type RecipeProfileAccess
} from '../pegolotti/recipe-profile-archive'
import { pegolottiToolReader } from './pegolotti-supplier-mcp-access'

export function registerPegolottiRecipeEditTools(
  server: McpServer,
  getService: () => PegolottiService,
  profileId: string,
  recipeProfile: (service: PegolottiService, signal?: AbortSignal) => RecipeProfileAccess,
  recipeCard: (recipe: HistoricalRecipe) => unknown
): void {
  const read = pegolottiToolReader(getService, () => false)
  const write = { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
  function saveEdit(input: PegolottiRecipeEdit, signal: AbortSignal) {
    return read(
      undefined,
      (service) =>
        readRecipeProfileDetail(
          recipeProfile(service, signal),
          input.target,
          (_recipe, binding, { assertCurrent }, original) =>
            service.basketDraft.recipeEdits.save(binding, original, input, assertCurrent)
        ),
      (result) => (result.status === 'historical' ? recipeCard(result) : undefined)
    )
  }
  server.registerTool(
    PEGOLOTTI_CREATE_RECIPE_TOOL,
    {
      description:
        'Crée une fiche brouillon avec les données explicitement fournies ou relues par le restaurateur. Conserve les quantités et unités inconnues. Réutilise le même commandId si la demande est répétée.',
      inputSchema: pegolottiRecipeCreateToolInput,
      annotations: { ...write, idempotentHint: true }
    },
    (input, { signal }) =>
      read(
        undefined,
        (service) =>
          service.basketDraft.recipeEdits.create(
            { ...input, profileId },
            recipeProfile(service, signal).assertAccess
          ),
        recipeCard
      )
  )
  server.registerTool(
    PEGOLOTTI_UPDATE_RECIPE_PORTIONS_TOOL,
    {
      description:
        'Enregistre le nombre de portions déclaré pour cette fiche, à la révision de saisie relue.',
      inputSchema: pegolottiRecipePortionsEditInput,
      annotations: write
    },
    (input, { signal }) => saveEdit({ ...input, profileId, kind: 'portions' }, signal)
  )
  server.registerTool(
    PEGOLOTTI_UPDATE_RECIPE_INGREDIENT_TOOL,
    {
      description:
        'Enregistre la quantité et l’unité confirmées pour un ingrédient exact à la révision relue.',
      inputSchema: pegolottiRecipeIngredientEditInput,
      annotations: write
    },
    (input, { signal }) => saveEdit({ ...input, profileId, kind: 'ingredient' }, signal)
  )
  server.registerTool(
    PEGOLOTTI_CONFIRM_RECIPE_TOOL,
    {
      description:
        'Confirme une fiche brouillon à la demande explicite du restaurateur si toutes les quantités, portions et unités nécessaires sont connues.',
      inputSchema: pegolottiRecipeConfirmInput,
      annotations: write
    },
    (input, { signal }) => saveEdit({ ...input, profileId, kind: 'confirm' }, signal)
  )
  server.registerTool(
    PEGOLOTTI_BIND_RECIPE_INGREDIENT_TOOL,
    {
      description:
        'Associe l’ingrédient confirmé à l’article explicitement choisi, de même unité. Utilise la preuve de liaison actuelle lue dans storeLinks, ou null s’il n’existe aucun lien.',
      inputSchema: pegolottiRecipeBindInput,
      annotations: write
    },
    (input, { signal }) =>
      read(
        undefined,
        (service) =>
          readRecipeProfileDetail(
            recipeProfile(service, signal),
            input.target,
            async (recipe, binding, access) => ({
              recipe,
              storeLinks: await service.basketDraft.recipeNeedBindings.bind(
                binding,
                recipe,
                { ...input, profileId },
                service.restaurantStore,
                access.assertCurrent
              )
            })
          ),
        (result) => ('recipe' in result ? recipeCard(result.recipe) : undefined)
      )
  )
  server.registerTool(
    'enregistrer_besoins_recette',
    {
      description:
        'Ajoute à la préparation de Mon magasin les besoins prévisualisés que le restaurateur vient de valider. Utilise la révision et la preuve de l’aperçu exact. Ne valide pas à sa place les arrondis. Aucun panier fournisseur n’est rempli.',
      inputSchema: pegolottiRecipeConfirmNeedsInput,
      annotations: write
    },
    (input, { signal }) =>
      read(undefined, (service) =>
        readRecipeProfileDetail(
          recipeProfile(service, signal),
          input.target,
          (recipe, binding, access) =>
            confirmRecipeBasketDraft(recipeDraftSource(profileId, recipe, binding, access), {
              ...input,
              profileId
            })
        )
      )
  )
}
