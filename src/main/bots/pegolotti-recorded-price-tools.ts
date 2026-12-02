import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { PegolottiLiveSupplierId as Supplier } from '../../shared/pegolotti'
import { pegolottiLiveSupplierIdSchema as supplierSchema } from '../../shared/pegolotti-supplier-id-schema'
import type { PegolottiService } from '../pegolotti'
import type { SupplierCollectionToolReadings } from './pegolotti-supplier-collection-tools'
import { portalPriceComparison } from './pegolotti-price-variation'
import type { pegolottiToolReader } from './pegolotti-supplier-mcp-access'

export type PegolottiRecordedPriceReadings = Pick<
  PegolottiService,
  'priceHistory' | 'searchCatalogue'
> &
  Pick<SupplierCollectionToolReadings, 'supplierDirectory'>

const limit = z.number().int().min(1).max(30).optional()
const search = z.string().trim().min(1).max(120)
const priceInput = z.object({ recherche: search.optional(), limite: limit })
const historyInput = z.object({
  reference: search,
  observe_le: z.iso.datetime({ offset: true }).optional(),
  revision: z.int().nonnegative().optional(),
  limite: limit
})

export function registerPegolottiRecordedPriceTools(
  server: McpServer,
  read: ReturnType<typeof pegolottiToolReader<PegolottiRecordedPriceReadings>>,
  watch: boolean
): void {
  const annotations = { readOnlyHint: true, openWorldHint: false }
  const prices = (supplier: Supplier, { recherche, limite }: z.infer<typeof priceInput>) =>
    read(
      supplier,
      async (service) => {
        const { total, prices } = await service.searchCatalogue(
          supplier,
          recherche ?? '',
          limite ?? 10
        )
        const supplierName = service.supplierDirectory?.().find(({ id }) => id === supplier)?.name
        return { total, prix: prices, supplierName }
      },
      ({ total, prix, supplierName }) => ({
        kind: 'prices',
        supplierId: supplier,
        total,
        prices: prix,
        ...(recherche && { filters: { query: recherche } }),
        ...(supplierName && { supplierName })
      })
    )
  const history = (
    supplier: Supplier,
    { reference, observe_le, revision, limite }: z.infer<typeof historyInput>
  ) =>
    read(
      supplier,
      async (service) => {
        const history = await service.priceHistory(supplier, reference)
        const comparison = portalPriceComparison(history, observe_le, revision)
        const rows =
          revision !== undefined || watch
            ? (comparison?.observations ?? [])
            : observe_le
              ? (comparison?.observations ?? history.filter((row) => row.observedAt <= observe_le))
              : history
        return {
          reference,
          total: rows.length,
          observations: rows.slice(-(limite ?? 10)),
          evidence: comparison && {
            kind: 'price-history',
            supplierId: supplier,
            supplierName:
              service.supplierDirectory?.().find(({ id }) => id === supplier)?.name ??
              'Fournisseur',
            current: comparison.current,
            previous: comparison.previous ?? null,
            incompatible: comparison.incompatible
          }
        }
      },
      ({ evidence }) => evidence
    )
  const priceDescription =
    'Affiche dans le chat les prix relevés du fournisseur. Filtre par référence ou nom.'
  const historyDescription =
    'Observations récentes par référence exacte. Une date de relevé ISO permet de retrouver les prix comparables.'
  server.registerTool(
    'rechercher_prix_fournisseur',
    {
      description: priceDescription,
      inputSchema: { ...priceInput.shape, fournisseur: supplierSchema },
      annotations
    },
    ({ fournisseur, ...args }) => prices(fournisseur, args)
  )
  server.registerTool(
    'historique_prix_fournisseur',
    {
      description: historyDescription,
      inputSchema: { ...historyInput.shape, fournisseur: supplierSchema },
      annotations
    },
    ({ fournisseur, ...args }) => history(fournisseur, args)
  )
}
