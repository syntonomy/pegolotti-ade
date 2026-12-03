import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import {
  PEGOLOTTI_SEARCH_CATALOGUE_TOOL,
  pegolottiCatalogueSearchInput
} from '../../shared/pegolotti-catalogue-search'
import { pegolottiCartChangeSchema } from '../../shared/pegolotti-cart-schema'
import {
  isPegolottiConnectorId,
  type PegolottiLiveSupplierId,
  type PegolottiSupplierDirectoryEntry
} from '../../shared/pegolotti'
import {
  getPegolottiPortalToolName,
  type PegolottiPortalSupplierId
} from '../../shared/pegolotti-portal-preview'
import { pegolottiLiveSupplierIdSchema as fournisseur } from '../../shared/pegolotti-supplier-id-schema'
import type { PegolottiService } from '../pegolotti'
import type { SupplierPortalCatalogue } from '../pegolotti/supplier-catalogue-preview'
import { pegolottiCatalogueProductEvidence } from './pegolotti-product-tools'
import type { pegolottiToolReader } from './pegolotti-supplier-mcp-access'

export type PegolottiCommerceReadings = Pick<
  PegolottiService['commerce'],
  'list' | 'readCart' | 'prepareCartChange'
>

type ReadCommerce<Commerce> = <T>(
  supplier: PegolottiLiveSupplierId,
  operation: (commerce: Commerce) => T | Promise<T>,
  card?: (result: T) => unknown
) => Promise<CallToolResult>

export function pegolottiCommerceReader(
  read: ReturnType<typeof pegolottiToolReader<{ commerce?: PegolottiCommerceReadings }>>
): ReadCommerce<PegolottiCommerceReadings> {
  return (supplier, operation, card) =>
    read(
      supplier,
      ({ commerce }) => {
        if (!commerce) {
          throw new Error('Le catalogue fournisseur est indisponible.')
        }
        return operation(commerce)
      },
      card
    )
}

export type ConsultSupplierPortal = (
  supplierId: PegolottiPortalSupplierId,
  signal: AbortSignal
) => Promise<SupplierPortalCatalogue>

export function registerSupplierPortalTools(
  server: McpServer,
  suppliers: readonly PegolottiSupplierDirectoryEntry[],
  canRead: (supplierId: PegolottiPortalSupplierId) => boolean,
  consult: (supplierId: PegolottiPortalSupplierId, signal: AbortSignal) => Promise<CallToolResult>
): void {
  for (const { id, name } of suppliers) {
    if (!isPegolottiConnectorId(id) || !canRead(id)) {
      continue
    }
    server.registerTool(
      getPegolottiPortalToolName(id),
      {
        title: `Consulter le portail ${name}`,
        description: `Ouvre le catalogue actuel de ${name} avec la connexion déjà autorisée et affiche le portail dans la vue 3D pendant la lecture. Cet outil consulte le catalogue uniquement.`,
        annotations: { readOnlyHint: true, openWorldHint: true },
        inputSchema: {}
      },
      (_args, { signal }) => consult(id, signal)
    )
  }
}

export function registerPegolottiCatalogueSearchTool(
  server: McpServer,
  read: ReadCommerce<Pick<PegolottiCommerceReadings, 'list'>>,
  view: 'evidence' | 'full' = 'evidence',
  profileId?: string
): void {
  server.registerTool(
    PEGOLOTTI_SEARCH_CATALOGUE_TOOL,
    {
      description:
        'Cherche le catalogue importé par nom ou référence, avec les filtres de catégorie, marque, disponibilité, promotions en cours ou historique. Lit la fiche exacte si produit est fourni.',
      annotations: { readOnlyHint: true, openWorldHint: false },
      inputSchema: pegolottiCatalogueSearchInput
    },
    ({ fournisseur, recherche, decalage, limite, produit, filtres }) =>
      read(
        fournisseur,
        async (commerce) => {
          const page = produit
            ? await commerce.list(fournisseur, '', 0, 1, produit)
            : await commerce.list(
                fournisseur,
                recherche ?? '',
                decalage ?? 0,
                limite ?? 10,
                undefined,
                filtres
              )
          if (view === 'full') {
            return page
          }
          const { state, products, total, facets } = page
          return {
            total,
            state: {
              supplierId: state.supplierId,
              status: state.status,
              updatedAt: state.updatedAt,
              inspectedCount: state.inspectedCount,
              expectedCount: state.expectedCount
            },
            facets,
            products: products.map((item) => ({
              ...pegolottiCatalogueProductEvidence(item),
              promotion: item.promotion,
              promotionEvidence: item.promotionEvidence,
              promotionPeriods: item.promotionPeriods
            }))
          }
        },
        ({ products, total }) => {
          const item = products[0]
          if (
            profileId &&
            produit &&
            total === 1 &&
            products.length === 1 &&
            item?.id === produit &&
            item.supplierId === fournisseur
          ) {
            return {
              kind: 'catalogue-product',
              profileId,
              supplierId: fournisseur,
              productId: produit,
              label: item.name.slice(0, 200)
            }
          }
          return undefined
        }
      )
  )
}

export function registerPegolottiCartReadTool(
  server: McpServer,
  read: ReadCommerce<Pick<PegolottiCommerceReadings, 'readCart'>>
): void {
  server.registerTool(
    'consulter_panier_fournisseur',
    {
      description:
        'Lit les références, variantes et quantités actuellement présentes dans le panier du portail fournisseur.',
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: { fournisseur }
    },
    ({ fournisseur }) => read(fournisseur, (commerce) => commerce.readCart(fournisseur))
  )
}

export function registerPegolottiCommerceTools(
  server: McpServer,
  read: ReadCommerce<PegolottiCommerceReadings>,
  profileId?: string,
  view: 'evidence' | 'full' = 'full'
): void {
  registerPegolottiCatalogueSearchTool(server, read, view, profileId)
  registerPegolottiCartReadTool(server, read)
  server.registerTool(
    'preparer_modification_panier_fournisseur',
    {
      description:
        'Prépare un ajout, un retrait, un changement de quantité ou un remplacement de variante si le fournisseur le permet. La carte attend la confirmation de la personne dans Pegolotti avant d’appliquer la modification.',
      annotations: { readOnlyHint: true, openWorldHint: true },
      inputSchema: { fournisseur, changement: pegolottiCartChangeSchema }
    },
    ({ fournisseur, changement }) =>
      read(
        fournisseur,
        async (commerce) => ({
          ...(await commerce.prepareCartChange(fournisseur, changement)),
          status: 'en attente de confirmation'
        }),
        ({ intentId, label }) => ({ kind: 'cart-change', supplierId: fournisseur, intentId, label })
      )
  )
}
