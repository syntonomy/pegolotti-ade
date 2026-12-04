import type { PegolottiAssistantInstructionsReader } from './pegolotti-assistant-instructions'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import * as z from 'zod'
import {
  PEGOLOTTI_COST_RECIPE_TOOL,
  PEGOLOTTI_PREVIEW_RECIPE_NEEDS_TOOL,
  PEGOLOTTI_PREVIEW_RECIPE_IMPORT_TOOL,
  PEGOLOTTI_READ_RECIPE_TOOL,
  PEGOLOTTI_RECIPE_FILE_PICKER_TOOL,
  pegolottiRecipeFilePickerInput,
  pegolottiRecipeImportToolInput,
  pegolottiRecipeNeedsToolInput
} from '../../shared/pegolotti-recipe-chat'
import { pegolottiRecipeScaleInput } from '../../shared/pegolotti-recipe-edits'
import {
  pegolottiRecipeArchiveTargetSchema,
  pegolottiRecipePageInput
} from '../../shared/pegolotti-recipe-archive'
import { PEGOLOTTI_MCP_NAME } from '../../shared/pegolotti-supplier-chat'
import type { PegolottiService } from '../pegolotti'
import { recipeConfirmationIssues } from '../pegolotti/gpt-recipe-need-preview'
import { previewRecipeBasketDraft, recipeDraftSource } from '../pegolotti/recipe-basket-draft'
import { recipeProfilePurchaseCost } from '../pegolotti/recipe-purchase-cost'
import {
  readRecipeProfileDetail,
  readRecipeProfilePage,
  type HistoricalRecipe,
  type RecipeProfileAccess
} from '../pegolotti/recipe-profile-archive'
import { pegolottiToolReader } from './pegolotti-supplier-mcp-access'
import { servePegolottiMcpHttp } from './pegolotti-supplier-mcp-http'
import { registerPegolottiRecipeEditTools } from './pegolotti-recipe-edit-tools'
import { registerPegolottiRestaurantMenuTools } from './pegolotti-restaurant-menu-tools'

export function registerPegolottiRecipeTools(
  server: McpServer,
  getService: () => PegolottiService,
  profileId: string
): void {
  const read = pegolottiToolReader(getService, () => false)
  const annotations = { readOnlyHint: true, openWorldHint: false }
  function recipeProfile(service: PegolottiService, signal?: AbortSignal): RecipeProfileAccess {
    return {
      service,
      matchesProfile: () => getService() === service,
      assertAccess() {
        signal?.throwIfAborted()
        if (getService() !== service) {
          throw new Error('Le profil Pegolotti a changé.')
        }
      }
    }
  }
  function recipeCard({ target, name, editRevision }: HistoricalRecipe) {
    return {
      kind: 'recipe-detail' as const,
      profileId,
      target,
      name,
      editRevision: editRevision ?? 0
    }
  }
  server.registerTool(
    'lister_fiches_recettes',
    {
      description:
        'Liste les fiches et renvoie la cible exacte à transmettre à lire_fiche_recette.',
      inputSchema: pegolottiRecipePageInput,
      annotations
    },
    (page) => read(undefined, (service) => readRecipeProfilePage(recipeProfile(service), page))
  )
  server.registerTool(
    PEGOLOTTI_READ_RECIPE_TOOL,
    {
      description:
        'Lit la fiche exacte, ses portions, unités et preuves. Calcule le coût estimé aux portions déclarées si les données sont confirmées.',
      inputSchema: pegolottiRecipeArchiveTargetSchema,
      annotations
    },
    (target) =>
      read(
        undefined,
        (service) =>
          readRecipeProfileDetail(recipeProfile(service), target, async (recipe, binding) => ({
            status: 'historical' as const,
            recipe,
            storeLinks: await service.basketDraft.recipeNeedBindings.read(binding, recipe),
            confirmationIssues:
              recipe.recipeStatus === 'draft' ? recipeConfirmationIssues(recipe) : [],
            cost:
              recipe.declaredPortions === null || recipe.kind !== 'recipe'
                ? null
                : await recipeProfilePurchaseCost(service, binding, recipe, {
                    profileId,
                    target,
                    portions: recipe.declaredPortions
                  })
          })),
        (result) => (result.status === 'historical' ? recipeCard(result.recipe) : undefined)
      )
  )
  server.registerTool(
    PEGOLOTTI_COST_RECIPE_TOOL,
    {
      description: 'Estime les coûts d’achat documentés pour le nombre de portions demandé.',
      inputSchema: pegolottiRecipeScaleInput,
      annotations
    },
    (input) =>
      read(
        undefined,
        (service) =>
          readRecipeProfileDetail(
            recipeProfile(service),
            input.target,
            async (recipe, binding) => ({
              recipe,
              cost: await recipeProfilePurchaseCost(service, binding, recipe, {
                ...input,
                profileId
              })
            })
          ),
        (result) => ('recipe' in result ? recipeCard(result.recipe) : undefined)
      )
  )
  server.registerTool(
    'rechercher_articles_pour_recette',
    {
      description: 'Recherche par nom les articles de Mon magasin utiles à un ingrédient.',
      inputSchema: z.strictObject({ recherche: z.string().trim().min(1).max(150) }),
      annotations
    },
    ({ recherche }) =>
      read(undefined, async ({ restaurantStore }) =>
        (await restaurantStore.listProducts(recherche))
          .slice(0, 12)
          .map(({ id, name, unit }) => ({ id, name, unit }))
      )
  )
  server.registerTool(
    PEGOLOTTI_RECIPE_FILE_PICKER_TOOL,
    {
      description:
        'Propose le bouton natif de choix d’un PDF ou PNG. Le fichier est choisi par le restaurateur et ouvre une lecture de la fiche dans une conversation de l’Agent Recettes.',
      inputSchema: pegolottiRecipeFilePickerInput,
      annotations
    },
    () =>
      read(
        undefined,
        () => ({ status: 'awaiting-file' }),
        () => ({ kind: 'recipe-file-picker', profileId })
      )
  )
  server.registerTool(
    PEGOLOTTI_PREVIEW_RECIPE_IMPORT_TOOL,
    {
      description:
        'Prépare une fiche à relire depuis les pages jointes. Utilise l’identifiant de pièce transmis et null ou unknown pour les valeurs non lisibles. Ne crée aucune fiche.',
      inputSchema: pegolottiRecipeImportToolInput,
      annotations
    },
    ({ importId, draft }) =>
      read(
        undefined,
        async (service) => {
          const source = await service.basketDraft.recipeEdits.importSource(importId)
          if (!source) {
            throw new Error('La pièce originale est indisponible dans ce profil.')
          }
          return { source, draft }
        },
        ({ source }) => ({ kind: 'recipe-import', profileId, ...source, draft })
      )
  )
  server.registerTool(
    PEGOLOTTI_PREVIEW_RECIPE_NEEDS_TOOL,
    {
      description:
        'Prévisualise les quantités à ajouter à la préparation de Mon magasin pour les portions souhaitées. Ouvre la fiche pour revoir et confirmer les besoins.',
      inputSchema: pegolottiRecipeNeedsToolInput,
      annotations
    },
    ({ target, portions }) =>
      read(
        undefined,
        (service) =>
          readRecipeProfileDetail(
            recipeProfile(service),
            target,
            async (recipe, binding, access) => ({
              status: 'review' as const,
              name: recipe.name,
              editRevision: recipe.editRevision ?? 0,
              preview: await previewRecipeBasketDraft(
                recipeDraftSource(profileId, recipe, binding, access),
                { profileId, target, portions }
              )
            })
          ),
        (result) =>
          result.status === 'review'
            ? {
                kind: 'recipe-detail',
                profileId,
                target,
                name: result.name,
                editRevision: result.editRevision,
                preparation: {
                  portions,
                  ...(result.preview.status === 'preview' && {
                    previewDigest: result.preview.previewDigest
                  })
                }
              }
            : undefined
      )
  )
  registerPegolottiRecipeEditTools(server, getService, profileId, recipeProfile, recipeCard)
  registerPegolottiRestaurantMenuTools(server, getService, profileId)
}

export function servePegolottiRecipeTools(
  req: IncomingMessage,
  res: ServerResponse,
  getService: () => PegolottiService,
  profileId: string,
  readInstructions?: PegolottiAssistantInstructionsReader
): Promise<void> {
  return servePegolottiMcpHttp(
    req,
    res,
    () => {
      const server = new McpServer({ name: PEGOLOTTI_MCP_NAME, version: '1.1.0' })
      registerPegolottiRecipeTools(server, getService, profileId)
      return server
    },
    readInstructions
  )
}
