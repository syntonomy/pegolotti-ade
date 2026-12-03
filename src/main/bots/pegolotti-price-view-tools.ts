import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import {
  isPegolottiLiveSupplierId,
  PEGOLOTTI_PRICE_PERIODS,
  PEGOLOTTI_PRICE_SOURCES,
  type PegolottiSupplierDirectoryEntry
} from '../../shared/pegolotti'
import { selectPegolottiPriceRows } from '../../shared/pegolotti-price-record-filters'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import type { PegolottiService } from '../pegolotti'
import type { pegolottiToolReader } from './pegolotti-supplier-mcp-access'

export type PegolottiPriceViewReadings = {
  prices?: Partial<Pick<PegolottiService['prices'], 'movements' | 'series'>>
  supplierDirectory?: () => readonly PegolottiSupplierDirectoryEntry[]
}

const annotations = { readOnlyHint: true, openWorldHint: false }
const priceSeriesRequest = z.union([
  z.strictObject({
    fournisseur: pegolottiLiveSupplierIdSchema,
    source: z.literal('portal'),
    reference: z.string().trim().min(1).max(512),
    revision: z.int().nonnegative()
  }),
  z.strictObject({
    fournisseur: pegolottiLiveSupplierIdSchema,
    source: z.enum(['order', 'invoice']),
    documentId: z.string().trim().min(1).max(512),
    line: z.int().nonnegative()
  })
])

export function registerPegolottiPriceViewTools(
  server: McpServer,
  read: ReturnType<typeof pegolottiToolReader<PegolottiPriceViewReadings>>,
  canRead: (id: z.infer<typeof pegolottiLiveSupplierIdSchema>) => boolean
): void {
  server.registerTool(
    'consulter_variations_prix',
    {
      description:
        'Liste les hausses et baisses dans Suivi des prix, avec les mêmes filtres de dates, de fournisseur et de source.',
      annotations,
      inputSchema: z.strictObject({
        fournisseur: pegolottiLiveSupplierIdSchema.optional(),
        periode: z.literal(PEGOLOTTI_PRICE_PERIODS).default(90),
        source: z.enum(PEGOLOTTI_PRICE_SOURCES).default('all'),
        mouvement: z.enum(['all', 'increase', 'decrease']).default('all'),
        recherche: z.string().trim().max(200).default(''),
        tri: z.enum(['recent', 'name', 'variation']).default('recent'),
        decalage: z.int().min(0).max(100_000).default(0),
        limite: z.int().min(1).max(30).default(10)
      })
    },
    ({ fournisseur, periode, source, mouvement, recherche, tri, decalage, limite }) =>
      read(fournisseur, async (service) => {
        const names = new Map(service.supplierDirectory?.().map(({ id, name }) => [id, name]))
        const selected = selectPegolottiPriceRows(
          (await service.prices?.movements?.(periode, source)) ?? [],
          (id) =>
            isPegolottiLiveSupplierId(id) && (!fournisseur || id === fournisseur) && canRead(id),
          names,
          { movement: mouvement, query: recherche, sort: tri }
        )
        return {
          total: selected.length,
          variations: selected
            .slice(decalage, decalage + limite)
            .map(({ sourceUrl: _url, ...row }) => row)
        }
      })
  )
  server.registerTool(
    'consulter_courbe_prix',
    {
      description:
        'Consulte les points de la courbe de prix d’une variation exacte. Utilise la référence et l’observation pour le catalogue, ou la ligne du document pour une facture ou commande.',
      annotations,
      inputSchema: priceSeriesRequest
    },
    ({ fournisseur, ...query }) =>
      read(
        fournisseur,
        async (service) =>
          (await service.prices?.series?.({ supplierId: fournisseur, ...query })) ?? []
      )
  )
}
