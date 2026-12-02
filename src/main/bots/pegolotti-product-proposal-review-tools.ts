import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import type { PegolottiProductProposalActions } from '../startup/pegolotti-restaurant-proposal-actions'
import type { pegolottiToolReader } from './pegolotti-supplier-mcp-access'

export const pegolottiToolProductProposalSchema = z.strictObject({
  uid: z.string().regex(/^pegolotti-product-[a-f0-9]{64}$/u),
  revision: z.int().positive()
})

export function registerPegolottiProductProposalReviewTools<Service>(
  server: McpServer,
  read: ReturnType<typeof pegolottiToolReader<Service>>,
  review: PegolottiProductProposalActions,
  allowWrites: () => boolean
): void {
  server.registerTool(
    'examiner_proposition_rapprochement',
    {
      description:
        'Lit la proposition exacte du magasin et les preuves des références autorisées. Présente les références, leur conditionnement et la décision actuelle.',
      inputSchema: { proposition: pegolottiToolProductProposalSchema.shape.uid },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    ({ proposition }) =>
      read(undefined, async () => {
        const proposal = await review.read(proposition)
        if (!proposal) {
          return null
        }
        return {
          ...proposal,
          candidates: proposal.candidates.map(({ offer, ...candidate }) => ({
            ...candidate,
            libelle: offer?.name,
            reference: offer?.reference,
            conditionnement: offer?.packaging,
            disponibilite: offer?.availability
          }))
        }
      })
  )
  if (!allowWrites()) {
    return
  }
  server.registerTool(
    'decider_proposition_rapprochement',
    {
      description:
        'Rejette ou reporte la référence de la proposition précise choisie par le restaurateur. Pour retenir une référence, utilise le rattachement à l’article avec cette proposition.',
      inputSchema: {
        proposition: pegolottiToolProductProposalSchema,
        fournisseur: pegolottiLiveSupplierIdSchema,
        produit: z.string().min(1).max(240),
        decision: z.enum(['rejected', 'deferred'])
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
    },
    ({ proposition, fournisseur, produit, decision }) =>
      read(fournisseur, async (_service, isCurrent) => {
        const authorized = () => isCurrent() && allowWrites()
        if (!authorized()) {
          throw new Error('La décision est indisponible.')
        }
        await review.decide(
          { ...proposition, supplierId: fournisseur, supplierProductId: produit, decision },
          authorized
        )
        return { decision }
      })
  )
}
