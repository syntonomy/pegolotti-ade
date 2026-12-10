import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCommercialExtensionId } from '../../shared/pegolotti-commercial-extensions'
import { PEGOLOTTI_PURCHASE_PERIODS } from '../../shared/pegolotti-purchase-statistics'
import { pegolottiStoreProductCard } from '../../shared/pegolotti-store-product-card'
import {
  PEGOLOTTI_PROPOSAL_KINDS,
  PEGOLOTTI_STORE_UNITS,
  storeRelationshipLinkKind,
  type PegolottiStoreOfferInput
} from '../../shared/pegolotti-restaurant-store'
import { pegolottiLiveSupplierIdSchema as fournisseur } from '../../shared/pegolotti-supplier-id-schema'
import type { PegolottiService } from '../pegolotti'
import { compareCurrentStoreOffers } from '../pegolotti/store-offer-comparisons'
import type { PegolottiProductProposalActions } from '../startup/pegolotti-restaurant-proposal-actions'
import { pegolottiToolProductProposalSchema } from './pegolotti-product-proposal-review-tools'
import type { pegolottiToolReader } from './pegolotti-supplier-mcp-access'
import type { PegolottiArticleReviewTools } from './pegolotti-product-review-completion-tool'

export type PegolottiProductManagementReadings = {
  restaurantStore?: Pick<PegolottiService['restaurantStore'], 'product'> &
    Partial<
      Pick<
        PegolottiService['restaurantStore'],
        'purchaseStatistics' | 'createProduct' | 'linkOffer' | 'withdrawLink'
      >
    > & {
      productReview?: Partial<
        Pick<PegolottiService['restaurantStore']['productReview'], 'historicalSuppliers'>
      >
    }
  commerce?: Partial<Pick<PegolottiService['commerce'], 'readDispatchOffers'>>
  supplierDirectory?: PegolottiService['supplierDirectory']
}

type Read = ReturnType<typeof pegolottiToolReader<PegolottiProductManagementReadings>>
export type PegolottiProductToolScope = {
  profileId: string
  allowWrites: () => boolean
  requireExtensionAccess?: (
    extension: PegolottiCommercialExtensionId,
    profileId: string
  ) => Promise<() => void>
  productReview?: PegolottiProductProposalActions
  articleReview?: PegolottiArticleReviewTools
  canReadActive?: (supplierId: PegolottiLiveSupplierId) => boolean
}
const article = z.uuid()
const produit = z.string().trim().min(1).max(240)
const quantite = z.number().positive().max(1_000_000)
const writes = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
}

export function registerPegolottiProductManagementTools(
  server: McpServer,
  read: Read,
  canRead: (supplierId: PegolottiLiveSupplierId) => boolean,
  scope: PegolottiProductToolScope
): void {
  const { profileId, allowWrites, requireExtensionAccess } = scope
  const canReadActive = scope.canReadActive ?? canRead
  server.registerTool(
    'comparer_offres_article_magasin',
    {
      description:
        'Compare le prix, le conditionnement et la disponibilité des références approuvées dans Mon magasin, en consultant les portails autorisés.',
      inputSchema: { article, fournisseur: fournisseur.optional() },
      annotations: { readOnlyHint: true, openWorldHint: true }
    },
    ({ article, fournisseur }) =>
      read(
        fournisseur,
        async ({ restaurantStore, commerce }, isCurrent) => {
          if (fournisseur && !canReadActive(fournisseur)) {
            throw new Error('Ce fournisseur ne propose pas de lecture active.')
          }
          const initial = await restaurantStore?.product(article)
          if (!restaurantStore || !commerce?.readDispatchOffers || !initial) {
            throw new Error('Cet article ou ses offres ne sont pas disponibles.')
          }
          const suppliers = new Set(
            initial.offers
              .map(({ supplierId }) => supplierId)
              .filter((id) => (!fournisseur || id === fournisseur) && canReadActive(id))
          )
          const isAllowed = () => isCurrent() && [...suppliers].every((id) => canReadActive(id))
          const comparison = await compareCurrentStoreOffers(
            article,
            {
              async product(id) {
                const product = await restaurantStore.product(id)
                return product
                  ? {
                      ...product,
                      offers: product.offers.filter(({ supplierId }) => suppliers.has(supplierId))
                    }
                  : null
              }
            },
            { readDispatchOffers: commerce.readDispatchOffers.bind(commerce) },
            isAllowed
          )
          if (!isAllowed()) {
            throw new Error('Les autorisations de ce fournisseur ont changé.')
          }
          return {
            ...comparison,
            fournisseursConsultes: [...suppliers],
            limiteAuxFournisseursAutorises: initial.offers.some(({ supplierId }) =>
              fournisseur
                ? supplierId === fournisseur && !canReadActive(supplierId)
                : !canReadActive(supplierId)
            )
          }
        },
        ({ product }) => pegolottiStoreProductCard(profileId, product)
      )
  )
  server.registerTool(
    'consulter_achats_article_magasin',
    {
      description:
        'Affiche l’historique d’achat d’un article, ou les totaux du restaurant lorsque l’extension Statistiques est active. Limite les résultats aux fournisseurs autorisés.',
      inputSchema: {
        article: article.optional(),
        periode: z.enum(PEGOLOTTI_PURCHASE_PERIODS).default('all')
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    ({ article, periode }) =>
      read(undefined, async ({ restaurantStore, supplierDirectory }, isCurrent) => {
        const assertStatistics = article
          ? undefined
          : await requireExtensionAccess?.('statistics', profileId).catch(() => null)
        if (!article && !assertStatistics) {
          return { etat: 'extension_statistiques_requise' }
        }
        assertStatistics?.()
        if (!isCurrent()) {
          throw new Error('Le profil ou les droits de cet agent ont changé.')
        }
        if (!restaurantStore?.purchaseStatistics || !supplierDirectory) {
          throw new Error('Les données d’achat sont indisponibles.')
        }
        const historical = (await restaurantStore.productReview?.historicalSuppliers?.()) ?? []
        const allSuppliers = [
          ...new Set([...supplierDirectory().map(({ id }) => id), ...historical])
        ]
        const suppliers = new Set(allSuppliers.filter((id) => canRead(id)))
        if (!suppliers.size) {
          return { etat: 'acces_fournisseurs_requis' }
        }
        const stats = await restaurantStore.purchaseStatistics(periode, article, suppliers)
        if (!isCurrent() || ![...suppliers].every((id) => canRead(id))) {
          throw new Error('Les autorisations ont changé.')
        }
        const { products, ...totals } = stats
        return {
          ...(!article && { synthese: totals }),
          articles: products
            .filter(({ product }) => !article || product.id === article)
            .slice(0, 30)
            .map(({ evidence, ...result }) => ({
              ...result,
              pieces: evidence.slice(0, 30),
              historique_tronque: evidence.length > 30
            })),
          limiteAuxFournisseursAutorises: suppliers.size < allSuppliers.length
        }
      })
  )
  if (allowWrites()) {
    registerPegolottiProductWrites(server, read, scope)
  }
}

function registerPegolottiProductWrites(
  server: McpServer,
  read: Read,
  { profileId, allowWrites, productReview }: PegolottiProductToolScope
): void {
  server.registerTool(
    'creer_article_magasin',
    {
      description:
        'Crée l’article nommé par le restaurateur dans Mon magasin avec l’unité confirmée. Réutilise l’article existant s’il a déjà le même nom et la même unité.',
      inputSchema: { nom: z.string().trim().min(1).max(150), unite: z.enum(PEGOLOTTI_STORE_UNITS) },
      annotations: writes
    },
    ({ nom, unite }) =>
      read(
        undefined,
        async ({ restaurantStore }, isCurrent) => {
          if (!isCurrent() || !allowWrites() || !restaurantStore?.createProduct) {
            throw new Error('La création d’article est indisponible.')
          }
          return { article: await restaurantStore.createProduct({ name: nom, unit: unite }) }
        },
        ({ article }) => pegolottiStoreProductCard(profileId, article)
      )
  )
  server.registerTool(
    'lier_reference_article_magasin',
    {
      description:
        'Enregistre la référence et le type de rapprochement explicitement choisis par le restaurateur. Donne la quantité par colis en unité de Mon magasin, ou null si elle reste à vérifier.',
      inputSchema: {
        article,
        fournisseur,
        produit,
        type: z.enum(PEGOLOTTI_PROPOSAL_KINDS),
        quantite_par_colis: quantite.nullable(),
        quantite_catalogue_attendue: quantite.optional(),
        proposition: pegolottiToolProductProposalSchema.optional()
      },
      annotations: writes
    },
    ({
      article,
      fournisseur,
      produit,
      type,
      quantite_par_colis,
      quantite_catalogue_attendue,
      proposition
    }) =>
      read(
        fournisseur,
        async ({ restaurantStore }, isCurrent) => {
          const authorized = () => isCurrent() && allowWrites()
          if (!authorized() || !restaurantStore?.linkOffer || (proposition && !productReview)) {
            throw new Error('Le rapprochement est indisponible.')
          }
          const action: PegolottiStoreOfferInput = {
            productId: article,
            supplierId: fournisseur,
            supplierProductId: produit,
            kind: storeRelationshipLinkKind(type),
            relationship: type,
            quantityPerPack: quantite_par_colis,
            expectedPackQuantity: quantite_catalogue_attendue,
            ...(proposition && { proposal: { profileId, ...proposition } })
          }
          const record = productReview
            ? await productReview.link(action, authorized)
            : await restaurantStore.linkOffer(action)
          const link = record.offers.find(
            ({ supplierId, supplierProductId }) =>
              supplierId === fournisseur && supplierProductId === produit
          )
          return { article: record.product, reference: link?.id, type }
        },
        ({ article }) => pegolottiStoreProductCard(profileId, article)
      )
  )
  server.registerTool(
    'retirer_reference_article_magasin',
    {
      description:
        'Retire une référence de Mon magasin à la demande du restaurateur. Vérifie le fournisseur, l’article et le lien exact. Le lien reste dans l’historique.',
      inputSchema: { article, fournisseur, lien: z.uuid() },
      annotations: { ...writes, destructiveHint: true }
    },
    ({ article, fournisseur, lien }) =>
      read(
        fournisseur,
        async ({ restaurantStore }, isCurrent) => {
          const record = await restaurantStore?.product(article)
          const belongsTo = (link: { id: string; supplierId: PegolottiLiveSupplierId }) =>
            link.id === lien && link.supplierId === fournisseur
          if (!isCurrent() || !allowWrites() || !restaurantStore?.withdrawLink || !record) {
            throw new Error('Le retrait de cette référence est indisponible.')
          }
          if (record.offers.some(belongsTo)) {
            await restaurantStore.withdrawLink(article, lien)
          } else if (!record.history.some(belongsTo)) {
            throw new Error('Cette référence ne correspond pas à l’article et au fournisseur.')
          }
          return { article: record.product, reference_retiree: true }
        },
        ({ article }) => pegolottiStoreProductCard(profileId, article)
      )
  )
}
