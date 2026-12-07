import { z } from 'zod'

const observedPath = z.string().min(1).max(512)
export const connectorPortalToolInput = z
  .strictObject({
    sitePublic: z
      .strictObject({
        siteRef: z
          .string()
          .regex(/^[a-f0-9]{24}$/)
          .optional(),
        adresseObservee: z.string().min(1).max(512).optional(),
        selectionner: z.literal(true).optional()
      })
      .refine(
        (value) =>
          !(value.siteRef && value.adresseObservee) &&
          (!value.selectionner || Boolean(value.siteRef))
      )
      .optional(),
    connexion: z.literal(true).optional(),
    pageRendue: z
      .discriminatedUnion('action', [
        z.strictObject({ action: z.literal('ouvrir'), chemin: observedPath }),
        z.strictObject({ action: z.literal('suivre'), reference: z.string().min(1).max(128) }),
        z.strictObject({
          action: z.literal('rechercher'),
          reference: z.string().min(1).max(128),
          texte: z.string().min(1).max(200)
        })
      ])
      .optional(),
    chemin: observedPath.optional(),
    script: observedPath.optional(),
    scriptOffset: z
      .number()
      .int()
      .min(0)
      .max(1024 * 1024)
      .optional(),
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
      sitePublic,
      connexion,
      pageRendue,
      chemin,
      script,
      scriptOffset,
      catalogue,
      commandes,
      factures,
      documentsPrestaShop,
      activer,
      suivi,
      famille,
      renouveler
    }) =>
      [
        sitePublic,
        connexion,
        pageRendue,
        chemin,
        script,
        catalogue,
        commandes,
        factures,
        documentsPrestaShop,
        activer,
        suivi
      ].filter(Boolean).length <= 1 &&
      Boolean(famille) === Boolean(catalogue && catalogue !== 'familles') &&
      (scriptOffset === undefined || script !== undefined) &&
      (!renouveler || commandes !== undefined || factures === true)
  )
