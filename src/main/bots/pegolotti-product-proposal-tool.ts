import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { pegolottiProductProposalSchema } from './pegolotti-product-proposal-schema'
import { pegolottiToolResult } from './pegolotti-supplier-mcp-access'
import { productProposalFailure } from './pegolotti-product-proposal-failure'
import type { SavePegolottiProductProposal } from './pegolotti-product-proposals'

export function registerPegolottiProductProposals(
  server: McpServer,
  save: SavePegolottiProductProposal
): void {
  server.registerTool(
    'proposer_rapprochement_produit',
    {
      description:
        'Enregistre les preuves puis applique les rapprochements documentés dans Mon magasin. Classe identique (même produit et format), autre_conditionnement (même produit sous un autre format) ou alternative (produit distinct qui convient au même usage). Une ambiguïté sur l’identité doit figurer dans points_a_verifier et empêche son application. Une unité vendue ou conversion inconnue se signale séparément dans conversion_a_verifier : l’identité peut être rapprochée avec quantité null. Pour un premier lien sans référence active, recopie achat depuis achatsSources de consulter_article_magasin ; crée d’abord la référence exacte retrouvée chez le fournisseur de cet achat. Peut réattester une référence devenue obsolète. Les alternatives déjà enregistrées pour cet article sont conservées jusqu’à 12 offres : un nouvel appel peut en ajouter d’autres. Ne passe aucune commande.',
      inputSchema: pegolottiProductProposalSchema.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    async (input) => {
      try {
        return pegolottiToolResult(await save(input))
      } catch (error) {
        return productProposalFailure(error)
      }
    }
  )
}
