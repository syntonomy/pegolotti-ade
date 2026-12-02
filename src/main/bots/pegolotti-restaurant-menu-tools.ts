import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import * as z from 'zod'
import {
  PEGOLOTTI_PREVIEW_RESTAURANT_MENU_TOOL,
  pegolottiMenuReadRequest,
  type pegolottiMenuPublicObservations,
  type PegolottiRestaurantMenu,
  type PegolottiRestaurantMenuImportCard
} from '../../shared/pegolotti-restaurant-menu'
import type { PegolottiService } from '../pegolotti'
import { countRestaurantMenuItems } from '../pegolotti/restaurant-menu-store'
import { parseRestaurantMenuCapture } from '../pegolotti/restaurant-menu-public'
import {
  RestaurantMenuReadError,
  restaurantMenuPreview,
  restaurantMenuSource,
  type RestaurantMenuSource
} from '../pegolotti/restaurant-menu-source'
import { pegolottiToolReader, pegolottiToolResult } from './pegolotti-supplier-mcp-access'

function summary(menu: PegolottiRestaurantMenu) {
  return {
    restaurantName: menu.restaurantName,
    platform: menu.platform,
    url: menu.url,
    coverage: menu.coverage,
    itemCount: countRestaurantMenuItems(menu),
    capturedAt: menu.capturedAt,
    notices: menu.notices,
    categories: menu.categories.map(({ name }) => name)
  }
}

export function observedRestaurantMenu(
  source: RestaurantMenuSource,
  observations: z.infer<typeof pegolottiMenuPublicObservations>
): PegolottiRestaurantMenu {
  if (restaurantMenuSource(observations.sourceUrl).url !== source.url) {
    throw new Error('Les observations doivent venir de la page exacte demandée.')
  }
  const capture = parseRestaurantMenuCapture(source, observations)
  return restaurantMenuPreview(source, capture.restaurantName, capture.categories, [
    'Relevé par l’Agent Recettes depuis la page publique. Les options et détails absents de la page restent à compléter.'
  ])
}

export function restaurantMenuImportCard(
  menu: PegolottiRestaurantMenu,
  profileId: string,
  url: string
): PegolottiRestaurantMenuImportCard {
  return {
    kind: 'restaurant-menu-import',
    profileId,
    url,
    previewId: menu.id,
    restaurantName: menu.restaurantName,
    itemCount: countRestaurantMenuItems(menu),
    coverage: menu.coverage
  }
}

export function registerPegolottiRestaurantMenuTools(
  server: McpServer,
  getService: () => PegolottiService,
  profileId: string
): void {
  const read = pegolottiToolReader(getService, () => false)
  server.registerTool(
    'lire_carte_restaurant',
    {
      description: 'Liste les cartes enregistrées et leur couverture de lecture.',
      inputSchema: z.strictObject({}),
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    () => read(undefined, ({ restaurantMenu }) => restaurantMenu.list().map(summary))
  )
  server.registerTool(
    PEGOLOTTI_PREVIEW_RESTAURANT_MENU_TOOL,
    {
      description:
        'Prépare un aperçu de la carte Uber Eats ou Deliveroo à l’URL publique exacte fournie. Les observations de cette même page permettent une lecture partielle. Les prix, descriptions et images absents restent omis.',
      inputSchema: pegolottiMenuReadRequest,
      annotations: { readOnlyHint: true, openWorldHint: true }
    },
    async ({ url, observations }, { signal }) => {
      let service: PegolottiService
      let source: RestaurantMenuSource
      try {
        service = getService()
        source = restaurantMenuSource(url)
      } catch {
        return {
          ...pegolottiToolResult(
            'Il faut le lien de la carte Uber Eats ou Deliveroo dans le profil actif.'
          ),
          isError: true
        }
      }
      const assertCurrent = () => {
        signal?.throwIfAborted()
        if (getService() !== service) {
          throw new Error('Le profil a changé.')
        }
      }
      try {
        let menu: PegolottiRestaurantMenu
        try {
          menu = await service.restaurantMenu.preview(source.url, assertCurrent)
        } catch (error) {
          assertCurrent()
          if (!(error instanceof RestaurantMenuReadError)) {
            throw error
          }
          if (!observations) {
            return pegolottiToolResult(
              {
                source: source.url,
                reason: error.code,
                message: error.message,
                instruction:
                  'Consulte la page publique exacte avec ton outil web. Si tu lis réellement la carte, propose un relevé partiel avec les observations et la source exacte. Sinon, indique le blocage réel et propose l’ouverture de la page dans le chat.'
              },
              { kind: 'restaurant-menu-source', profileId, url, reason: error.code }
            )
          }
          menu = service.restaurantMenu.stage(observedRestaurantMenu(source, observations))
        }
        assertCurrent()
        return pegolottiToolResult(
          { ...summary(menu), status: 'preview' },
          restaurantMenuImportCard(menu, profileId, url)
        )
      } catch {
        return {
          ...pegolottiToolResult(
            'La carte n’a pas pu être lue dans ce profil. Vérifie le lien du restaurant.'
          ),
          isError: true
        }
      }
    }
  )
}
