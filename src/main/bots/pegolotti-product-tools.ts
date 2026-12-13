import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import { pegolottiStoreProductCard } from '../../shared/pegolotti-store-product-card'
import { pegolottiLiveSupplierIdSchema as fournisseur } from '../../shared/pegolotti-supplier-id-schema'
import type { PegolottiService } from '../pegolotti'
import { catalogueProductGtins } from '../pegolotti/supplier-product-gtins'
import {
  registerPegolottiProductManagementTools,
  type PegolottiProductManagementReadings,
  type PegolottiProductToolScope
} from './pegolotti-product-management-tools'
import type { pegolottiToolReader } from './pegolotti-supplier-mcp-access'
import { registerPegolottiProductProposalReviewTools } from './pegolotti-product-proposal-review-tools'
import { PegolottiToolRefusal } from './pegolotti-tool-failure'

export type PegolottiProductReadings = PegolottiProductManagementReadings & {
  restaurantStore?: Pick<PegolottiService['restaurantStore'], 'listProducts' | 'product'> & {
    productReview: Pick<PegolottiService['restaurantStore']['productReview'], 'articles'> &
      Partial<Pick<PegolottiService['restaurantStore']['productReview'], 'historicalSuppliers'>>
  } & Partial<Pick<PegolottiService['restaurantStore'], 'catalogueProductTarget'>>
  commerce?: Pick<PegolottiService['commerce'], 'list'>
  supplierDirectory?: PegolottiService['supplierDirectory']
}

export function pegolottiCatalogueProductEvidence(product: PegolottiCatalogueProduct) {
  return {
    id: product.id,
    supplierId: product.supplierId,
    observedAt: product.observedAt,
    name: product.name.slice(0, 200),
    reference: product.reference?.slice(0, 120) ?? null,
    description: product.description?.slice(0, 1600) ?? null,
    brand: product.brand?.slice(0, 96) ?? null,
    variant: product.variant?.slice(0, 96) ?? null,
    variantGroupId: product.variantGroupId?.slice(0, 120) ?? null,
    category: product.category?.slice(0, 96) ?? null,
    packaging: product.packaging?.slice(0, 120) ?? null,
    format: product.format?.slice(0, 120) ?? null,
    unit: product.unit?.slice(0, 48) ?? null,
    identity: product.identity ?? null,
    measurements: product.measurements ?? [],
    qualityIssues: product.qualityIssues ?? [],
    availability: product.availability ?? 'unknown',
    amountCents: product.amountCents ?? null,
    taxBasis: product.taxBasis ?? null,
    priceBasis: product.priceBasis ?? null,
    fulfillment: product.fulfillment ?? null,
    prices: (product.prices ?? []).map(({ sourceUrl: _sourceUrl, ...price }) => price),
    minQuantity: product.minQuantity ?? null,
    quantityStep: product.quantityStep ?? null,
    gtins: catalogueProductGtins(product),
    attributes: product.attributes ?? []
  }
}

const closed = (what: string) =>
  new PegolottiToolRefusal('data_missing', `${what} n’est pas ouvert dans ce profil.`)
const changed = (what: string) =>
  new PegolottiToolRefusal('access_changed', `Les autorisations ${what} ont changé.`)
const catalogueGap = {
  failed: 'Le dernier relevé de ce catalogue a échoué.',
  idle: 'Ce catalogue n’a jamais été relevé.',
  paused: 'Le relevé de ce catalogue est en pause.'
}

export function registerPegolottiProductTools(
  server: McpServer,
  read: ReturnType<typeof pegolottiToolReader<PegolottiProductReadings>>,
  canRead: (supplier: PegolottiLiveSupplierId) => boolean,
  scope?: PegolottiProductToolScope
): void {
  if (scope) {
    registerPegolottiProductManagementTools(server, read, canRead, scope)
    if (scope.productReview) {
      registerPegolottiProductProposalReviewTools(
        server,
        read,
        scope.productReview,
        scope.allowWrites
      )
    }
  }
  const annotations = { readOnlyHint: true, openWorldHint: false }
  const recherche = z.string().trim().min(1).max(120)
  const limite = z.number().int().min(1).max(20).optional()
  const revision = z.string().regex(/^[a-f0-9]{64}$/)
  const decalage = z.number().int().min(0).max(100_000).optional()
  server.registerTool(
    'lister_articles_achetes',
    {
      description:
        'Liste les articles achetés d’après les commandes et factures des fournisseurs autorisés. Utilise le décalage pour parcourir les résultats.',
      annotations,
      inputSchema: { limite, decalage }
    },
    ({ limite: limit = 10, decalage: offset = 0 }) =>
      read(undefined, async (service) => {
        const { restaurantStore } = service
        if (!restaurantStore) {
          throw closed('Mon magasin')
        }
        const historical = (await restaurantStore.productReview.historicalSuppliers?.()) ?? []
        const suppliers = [
          ...new Set([...(service.supplierDirectory?.() ?? []).map(({ id }) => id), ...historical])
        ].filter((id) => canRead(id))
        const products = await restaurantStore.productReview.articles(suppliers, offset, limit + 1)
        if (suppliers.some((id) => !canRead(id))) {
          throw changed('des articles achetés')
        }
        return {
          fournisseursAutorises: suppliers,
          articles: products.slice(0, limit).map(({ id, name, unit }) => ({ id, name, unit })),
          prochainDecalage: products.length > limit ? offset + limit : null
        }
      })
  )
  server.registerTool(
    'lister_articles_magasin',
    {
      description:
        'Recherche des articles du restaurant par nom. Affiche uniquement leur identifiant, nom et unité.',
      annotations,
      inputSchema: { recherche: recherche.optional(), limite }
    },
    ({ recherche: query, limite: limit = 10 }) =>
      read(undefined, async ({ restaurantStore }) => {
        if (!restaurantStore) {
          throw closed('Mon magasin')
        }
        const products = await restaurantStore.listProducts(query)
        return {
          articles: products.slice(0, limit).map(({ id, name, unit }) => ({ id, name, unit })),
          listeTronquee: products.length > limit
        }
      })
  )
  server.registerTool(
    'consulter_article_magasin',
    {
      description:
        'Lit un article et ses références des fournisseurs autorisés. fournisseur limite la lecture à un fournisseur. En comparaison automatique, recopie le contexte revue confié pour le sujet et ses voisins.',
      annotations,
      inputSchema: {
        article: z.uuid(),
        fournisseur: fournisseur.optional(),
        revue: z
          .object({
            articleId: z.uuid(),
            revision,
            localRevision: revision.optional()
          })
          .optional()
      }
    },
    ({ article, fournisseur: supplier, revue: context }) =>
      read(
        supplier,
        async ({ restaurantStore }) => {
          if (!restaurantStore) {
            throw closed('Mon magasin')
          }
          const details = await restaurantStore.product(article)
          if (!details) {
            return { article: null }
          }
          const review = await scope?.articleReview?.readArticle(article, context)
          const offers = details.offers.filter(
            (link) => (!supplier || link.supplierId === supplier) && canRead(link.supplierId)
          )
          const purchaseSuppliers = new Set(
            (details.purchasedFrom ?? []).filter(
              (id) => (!supplier || id === supplier) && canRead(id)
            )
          )
          const purchases = purchaseSuppliers.size
            ? await restaurantStore.purchaseStatistics?.(
                'all',
                details.product.id,
                purchaseSuppliers
              )
            : undefined
          if (
            ![...purchaseSuppliers].every((id) => canRead(id)) ||
            offers.some((link) => !canRead(link.supplierId))
          ) {
            throw changed('des justificatifs d’achat')
          }
          const purchaseSources = (purchases?.products ?? [])
            .filter(({ product }) => product.id === details.product.id)
            .flatMap(({ evidence }) => evidence)
            .filter(({ supplierId }) => purchaseSuppliers.has(supplierId) && canRead(supplierId))
            .flatMap((purchase) =>
              (purchase.lines ?? [])
                .filter(
                  (line) =>
                    line.supplierId === purchase.supplierId && line.originalLine && line.fingerprint
                )
                .map((line) => ({
                  achat: {
                    sourceId: purchase.id,
                    lineId: line.lineNumber,
                    fingerprint: line.fingerprint
                  },
                  supplierId: line.supplierId,
                  source: line.source,
                  documentId: line.documentId,
                  documentDate: line.documentDate,
                  originalLine: line.originalLine
                }))
            )
          return {
            article: {
              id: details.product.id,
              name: details.product.name,
              unit: details.product.unit
            },
            fournisseursAchetes: details.purchasedFrom?.filter((id) => canRead(id)) ?? [],
            achatsSources: purchaseSources.slice(0, 30),
            achatsSourcesTronques: purchaseSources.length > 30,
            ...(review && { revueAutomatique: review }),
            ...(scope?.productReview && {
              propositions: await scope.productReview.pending(article)
            }),
            references: offers.slice(0, 12).map((link) => ({
              id: link.id,
              kind: link.kind,
              relationship: link.relationship ?? null,
              referenceParDefaut: link.id === details.defaultOfferLinkId,
              quantityPerPack: link.quantityPerPack,
              packagingChanged: link.packagingChanged,
              absentDuCatalogueActuel: link.offer === null,
              preuve: pegolottiCatalogueProductEvidence(link.offer ?? link.offerWhenLinked),
              preuveLorsDuRattachement: pegolottiCatalogueProductEvidence(link.offerWhenLinked)
            })),
            listeTronquee: offers.length > 12
          }
        },
        ({ article }) =>
          scope && article ? pegolottiStoreProductCard(scope.profileId, article) : undefined
      )
  )
  server.registerTool(
    'rechercher_candidats_catalogue',
    {
      description:
        'Recherche des références dans le dernier catalogue importé du fournisseur autorisé. Renvoie leurs preuves et la couverture du catalogue, pour proposer une comparaison dans le chat.',
      annotations,
      inputSchema: { fournisseur, recherche, limite, decalage }
    },
    ({ fournisseur: supplier, recherche: query, limite: limit = 10, decalage: offset = 0 }) =>
      read(supplier, async ({ commerce, restaurantStore }) => {
        // A held or archived supplier's last imported catalogue still serves comparisons.
        if (!canRead(supplier)) {
          throw new PegolottiToolRefusal(
            'access_missing',
            'La lecture de ce catalogue n’est pas autorisée pour cet agent.'
          )
        }
        if (!commerce) {
          throw closed('Le catalogue')
        }
        const { state, products, total } = await commerce.list(supplier, query, offset, limit)
        if (!canRead(supplier)) {
          throw changed('du catalogue')
        }
        await scope?.articleReview?.searchSupplier({
          supplierId: supplier,
          query,
          offset,
          limit,
          returned: products.length,
          total,
          status: state.status
        })
        if (state.status === 'running') {
          throw new PegolottiToolRefusal('retry_later', 'Ce catalogue est en cours de relevé.')
        }
        if (state.status !== 'complete' && state.status !== 'partial') {
          throw new PegolottiToolRefusal('data_missing', catalogueGap[state.status])
        }
        return {
          fournisseur: supplier,
          couvertureCatalogue: state.status,
          dernierReleve: state.updatedAt,
          total,
          prochainDecalage: offset + products.length < total ? offset + products.length : null,
          candidats: await Promise.all(
            products.map(async (product) => ({
              ...pegolottiCatalogueProductEvidence(product),
              articleLie:
                (await restaurantStore?.catalogueProductTarget?.(supplier, product.id)) ?? null
            }))
          )
        }
      })
  )
}
