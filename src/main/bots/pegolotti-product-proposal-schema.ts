import { z } from 'zod'
import { PEGOLOTTI_PROPOSAL_KINDS } from '../../shared/pegolotti-restaurant-store'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'

export const pegolottiProductProposalOffers = z
  .array(
    z.object({
      fournisseur: pegolottiLiveSupplierIdSchema,
      produit: z.string().trim().min(1).max(240),
      type: z.enum(PEGOLOTTI_PROPOSAL_KINDS),
      preuves: z.string().trim().min(12).max(2000),
      achat: z
        .object({
          sourceId: z.string().min(1).max(800),
          lineId: z.number().int().positive(),
          fingerprint: z.string().regex(/^[a-f0-9]{64}$/)
        })
        .optional(),
      points_a_verifier: z.string().trim().max(500).optional(),
      conversion_a_verifier: z.string().trim().max(500).optional()
    })
  )
  .min(1)
  .max(6)
export const pegolottiProductProposalSchema = z.object({
  article: z.uuid(),
  offres: pegolottiProductProposalOffers
})

export type PegolottiProductProposal = z.infer<typeof pegolottiProductProposalSchema>
