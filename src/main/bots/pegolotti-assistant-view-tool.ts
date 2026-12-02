import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  PEGOLOTTI_OPEN_ASSISTANT_VIEW_TOOL,
  pegolottiAssistantViewReceipt,
  pegolottiAssistantViewToolInput,
  type PegolottiAssistantViewToolInput
} from '../../shared/pegolotti-assistant-view'
import { getPegolottiBusinessPage } from '../../shared/pegolotti-business-modules'
import { pegolottiToolResult } from './pegolotti-supplier-mcp-access'

export function registerPegolottiAssistantViewTool(
  server: McpServer,
  profileId: string,
  assertViewAccess: (input: PegolottiAssistantViewToolInput) => Promise<void>
): void {
  server.registerTool(
    PEGOLOTTI_OPEN_ASSISTANT_VIEW_TOOL,
    {
      description:
        'Affiche un écran Pegolotti à côté du chat. Donne le motif demande-explicite si la personne demande cet écran. Pour un résultat métier, appelle en priorité l’outil qui peut produire le widget et attends sa réponse. Utilise le motif widget-indisponible si aucun widget ne couvre la demande. Choisis la destination (suppliers = Fournisseurs, catalogue = Catalogue, store = Mon magasin, preparation = Préparation, orders = Commandes, invoices = Factures, prices = Suivi des prix, stocks = Stocks, treasury = Trésorerie, recipes = Recettes). Transmets les filtres pertinents de la demande pris en charge par cet écran. Utilise les outils métier pour lire, modifier ou soumettre une confirmation.',
      inputSchema: pegolottiAssistantViewToolInput,
      annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false }
    },
    async (input) => {
      const card = pegolottiAssistantViewReceipt(input, profileId)
      if (!card) {
        return {
          ...pegolottiToolResult('Certains filtres sont indisponibles sur cet écran.'),
          isError: true
        }
      }
      try {
        await assertViewAccess(input)
        return pegolottiToolResult(
          { ecran: getPegolottiBusinessPage(card.destination).title, affichage: 'préparé' },
          card
        )
      } catch {
        return {
          ...pegolottiToolResult('Cet écran est indisponible dans le profil actif.'),
          isError: true
        }
      }
    }
  )
}
