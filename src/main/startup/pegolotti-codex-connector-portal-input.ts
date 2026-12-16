import { z } from 'zod'

const observedPath = z.string().min(1).max(2048)
const reponses = z
  .string()
  .trim()
  .min(2)
  .max(120)
  .describe(
    'Text of a host or path (e.g. "cart", "graphql", "/api/orders"): the network exchanges whose address contains it are reported first, with their full bounded bodies.'
  )
  .optional()
export const connectorCartReviewInput = z.strictObject({
  classification: z.enum(['absent', 'envoi-direct']),
  sources: z.array(observedPath).min(1).max(8),
  raison: z.string().trim().min(1).max(1000)
})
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
    connexion: z
      .union([
        z.literal(true),
        z
          .strictObject({ page: observedPath })
          .describe(
            'Opens the owner’s sign-in window on this page of the supplier’s site (loginPage of a needs-login result). Only when the page asks for credentials or a challenge.'
          )
      ])
      .optional(),
    pageRendue: z
      .discriminatedUnion('action', [
        z.strictObject({ action: z.literal('ouvrir'), chemin: observedPath, reponses }),
        z.strictObject({
          action: z.literal('suivre'),
          reference: z.string().min(1).max(128),
          reponses
        }),
        z.strictObject({
          action: z.literal('rechercher'),
          reference: z.string().min(1).max(128),
          texte: z.string().min(1).max(200),
          reponses
        })
      ])
      .optional(),
    chemin: observedPath.optional(),
    script: observedPath.optional(),
    scriptOffset: z
      .number()
      .int()
      .min(0)
      .max(32 * 1024 * 1024)
      .describe('With script or chemin: character offset where the slice starts.')
      .optional(),
    longueur: z
      .number()
      .int()
      .min(1024)
      .max(65536)
      .describe('With script or chemin: slice length in characters (default 24576).')
      .optional(),
    recherche: z
      .string()
      .trim()
      .min(2)
      .max(120)
      .describe(
        'With script or chemin: returns the offsets where this text occurs in the script or data reply, each with a short excerpt.'
      )
      .optional(),
    catalogue: z.enum(['familles', 'sous-familles', 'articles']).optional(),
    commandes: z.enum(['en-attente', 'validées']).optional(),
    factures: z.literal(true).optional(),
    commande: z.union([z.literal(true), connectorCartReviewInput]).optional(),
    documentsPrestaShop: z
      .strictObject({ compte: observedPath, commandes: observedPath })
      .optional(),
    activer: z.literal('easycmd').optional(),
    suivi: z.literal(true).optional(),
    rechercheLocale: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .describe(
        'Only with suivi:true: search the saved ADE catalogue by reference or text. Reads at most 10 products from this task’s activated supplier; never opens or authenticates a portal.'
      )
      .optional(),
    signalerLectureLocale: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .describe(
        'Only with suivi:true and rechercheLocale: report a concrete reader defect after this task’s own import is complete. ADE records fresh local evidence and starts or joins a correction task; an explicitly cancelled correction stays cancelled.'
      )
      .optional(),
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
      longueur,
      recherche,
      catalogue,
      commandes,
      factures,
      commande,
      documentsPrestaShop,
      activer,
      suivi,
      rechercheLocale,
      signalerLectureLocale,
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
        commande,
        documentsPrestaShop,
        activer,
        suivi
      ].filter(Boolean).length <= 1 &&
      Boolean(famille) === Boolean(catalogue && catalogue !== 'familles') &&
      ((scriptOffset === undefined && longueur === undefined && recherche === undefined) ||
        script !== undefined ||
        chemin !== undefined) &&
      (rechercheLocale === undefined || suivi === true) &&
      (signalerLectureLocale === undefined || (suivi === true && rechercheLocale !== undefined)) &&
      (!renouveler || commandes !== undefined || factures === true)
  )

export function connectorPortalCatalogueSelection({
  catalogue,
  famille
}: z.infer<typeof connectorPortalToolInput>) {
  return catalogue === 'familles'
    ? ({ scope: catalogue } as const)
    : catalogue && famille
      ? ({ scope: catalogue, id: famille } as const)
      : undefined
}

export function connectorPortalTextRead({
  scriptOffset,
  longueur,
  recherche
}: z.infer<typeof connectorPortalToolInput>) {
  return scriptOffset === undefined && longueur === undefined && recherche === undefined
    ? undefined
    : { offset: scriptOffset, length: longueur, search: recherche }
}
