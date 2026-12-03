import { z } from 'zod'

const observedPath = z.string().min(1).max(512)
export const connectorPortalToolInput = z
  .strictObject({
    chemin: observedPath.optional(),
    script: observedPath.optional(),
    catalogue: z.enum(['familles', 'sous-familles', 'articles']).optional(),
    commandes: z.enum(['en-attente', 'validées']).optional(),
    factures: z.literal(true).optional(),
    documentsPrestaShop: z
      .strictObject({ compte: observedPath, commandes: observedPath })
      .optional(),
    activer: z.literal('easycmd').optional(),
    suivi: z.literal(true).optional(),
    renouveler: z.literal(true).optional(),
    famille: z
      .string()
      .regex(/^\d{1,12}$/)
      .optional()
  })
  .refine(
    ({
      chemin,
      script,
      catalogue,
      commandes,
      factures,
      documentsPrestaShop,
      activer,
      suivi,
      famille,
      renouveler
    }) =>
      [chemin, script, catalogue, commandes, factures, documentsPrestaShop, activer, suivi].filter(
        Boolean
      ).length <= 1 &&
      Boolean(famille) === Boolean(catalogue && catalogue !== 'familles') &&
      (!renouveler || commandes !== undefined || factures === true)
  )
