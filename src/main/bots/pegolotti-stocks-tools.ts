import type { PegolottiAssistantInstructionsReader } from './pegolotti-assistant-instructions'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import type { PegolottiRecordInventory } from '../../shared/pegolotti-commercial-modules'
import {
  PEGOLOTTI_PROPOSE_STOCK_CORRECTION_TOOL,
  findPegolottiStockCorrectionEvent,
  pegolottiStockCorrectionRequest
} from '../../shared/pegolotti-stock-chat'
import { PEGOLOTTI_MCP_NAME } from '../../shared/pegolotti-supplier-chat'
import type { PegolottiService } from '../pegolotti'
import { storageZonesInput } from '../pegolotti/commercial-module-input'
import { assertPegolottiCommercialModuleWritable } from '../pegolotti/commercial-module-write'
import { restaurantInventoryInput } from '../pegolotti/restaurant-stock-input'
import { pegolottiToolReader } from './pegolotti-supplier-mcp-access'
import { servePegolottiMcpHttp } from './pegolotti-supplier-mcp-http'

type StockReadings = {
  restaurantStore: Pick<PegolottiService['restaurantStore'], 'listProducts'>
  commercialModules: Pick<
    PegolottiService['commercialModules'],
    'read' | 'readInventory' | 'recordInventory' | 'saveStorageZones'
  >
}

const stockSummary = ({
  status,
  capturedAt,
  stock,
  physicalStock
}: Awaited<ReturnType<StockReadings['commercialModules']['read']>>) => ({
  status,
  capturedAt,
  revision: stock?.revision ?? 0,
  zones: stock?.settings.zones ?? [],
  physicalStock
})

export function registerPegolottiStocksTools(
  server: McpServer,
  getService: () => StockReadings,
  profileId: string,
  allowWrite: () => void
): void {
  const read = pegolottiToolReader(getService, () => false)
  const annotations = { readOnlyHint: true, openWorldHint: false }
  const assertWrite = (service: StockReadings, signal: AbortSignal) => () => {
    signal.throwIfAborted()
    if (getService() !== service) {
      throw new Error('Le profil Pegolotti a changé.')
    }
    allowWrite()
  }
  function recordMovement(
    input: Omit<PegolottiRecordInventory, 'confirmedByUser'>,
    signal: AbortSignal
  ) {
    return read(undefined, (service) =>
      service.commercialModules.recordInventory(
        { ...input, confirmedByUser: true },
        assertWrite(service, signal)
      )
    )
  }

  server.registerTool(
    'rechercher_articles_stock',
    {
      description:
        'Recherche les articles de Mon magasin par nom. Renvoie leurs identifiants et unités.',
      inputSchema: { recherche: z.string().trim().min(1).max(150) },
      annotations
    },
    ({ recherche }) =>
      read(undefined, async ({ restaurantStore }) => {
        const products = await restaurantStore.listProducts(recherche)
        return {
          total: products.length,
          articles: products.slice(0, 12).map(({ id, name, unit }) => ({ id, name, unit }))
        }
      })
  )

  server.registerTool(
    'consulter_capacites_stock',
    {
      description:
        'Consulte les zones, l’espace occupé et le stock physique. La révision sert à une modification de zones.',
      inputSchema: z.strictObject({}),
      annotations
    },
    () =>
      read(undefined, async ({ commercialModules }) => stockSummary(await commercialModules.read()))
  )
  server.registerTool(
    'enregistrer_zones_stock',
    {
      description:
        'Enregistre la liste complète des zones de stockage avec la révision effectivement lue. Applique seulement les changements explicitement demandés, garde les autres zones et les valeurs inconnues. La confirmation native porte sur cette liste complète.',
      inputSchema: storageZonesInput.strict(),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    (input, { signal }) =>
      read(undefined, async (service) =>
        stockSummary(
          await service.commercialModules.saveStorageZones(input, assertWrite(service, signal))
        )
      )
  )
  server.registerTool(
    'enregistrer_mouvement_stock',
    {
      description:
        'Enregistre un inventaire, une réception, une consommation ou une perte physiquement déclarés par le restaurateur. Relis d’abord l’article pour obtenir son identité et sa révision. Demande la quantité, l’unité, la date et le motif s’ils manquent. Pour corriger un mouvement, utilise proposer_correction_stock.',
      inputSchema: restaurantInventoryInput
        .omit({ confirmedByUser: true, correctsEventId: true })
        .extend({
          kind: z.enum(['inventory', 'receipt', 'consumption', 'loss'])
        }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    (input, { signal }) => recordMovement(input, signal)
  )
  server.registerTool(
    'enregistrer_correction_stock',
    {
      description:
        'Enregistre l’ajustement de solde (+ ou −) explicitement confirmé par le restaurateur pour une réception, une consommation ou une perte. Relis l’article et le mouvement, reprend sa date d’origine exacte et son identifiant. La confirmation native vérifie le motif et la quantité.',
      inputSchema: restaurantInventoryInput.omit({ confirmedByUser: true, kind: true }).extend({
        correctsEventId: z.uuid()
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: true,
        openWorldHint: false
      }
    },
    (input, { signal }) => recordMovement({ ...input, kind: 'correction' }, signal)
  )

  server.registerTool(
    'consulter_stock_article',
    {
      description:
        'Lit le solde et l’historique du registre du magasin pour un identifiant d’article exact.',
      inputSchema: {
        productId: z.string().min(1).max(240),
        before: z.int().positive().optional()
      },
      annotations
    },
    ({ productId, before }) =>
      read(
        undefined,
        ({ commercialModules }) => commercialModules.readInventory(productId, before),
        (stock) => ({
          kind: 'stock-item',
          source: 'local-observation',
          profileId,
          productId: stock.productId,
          name: stock.name,
          unit: stock.unit,
          revision: stock.revision,
          balance: stock.balance,
          observedAt: stock.observation?.occurredAt ?? null
        })
      )
  )
  server.registerTool(
    PEGOLOTTI_PROPOSE_STOCK_CORRECTION_TOOL,
    {
      description:
        'Prépare l’ajustement de solde (+ ou −) demandé par la personne pour une réception, une consommation ou une perte du registre. Relis d’abord le stock et le mouvement exact. Le formulaire Stocks laisse la personne vérifier et confirmer la correction.',
      inputSchema: pegolottiStockCorrectionRequest,
      annotations
    },
    (input) =>
      read(
        undefined,
        async ({ commercialModules }) => {
          const stock = await commercialModules.readInventory(
            input.productId,
            input.eventRevision + 1
          )
          if (!findPegolottiStockCorrectionEvent(stock, input)) {
            return { status: 'unavailable' as const }
          }
          return {
            status: 'proposed' as const,
            proposal: {
              ...input,
              kind: 'stock-correction-proposal' as const,
              profileId,
              name: stock.name,
              identity: stock.identity,
              unit: stock.unit
            }
          }
        },
        (result) => result.proposal
      )
  )
}

export function servePegolottiStocksTools(
  req: IncomingMessage,
  res: ServerResponse,
  getService: () => PegolottiService,
  profileId: string,
  readInstructions?: PegolottiAssistantInstructionsReader
): Promise<void> {
  return servePegolottiMcpHttp(
    req,
    res,
    () => {
      const server = new McpServer({ name: PEGOLOTTI_MCP_NAME, version: '1.1.0' })
      registerPegolottiStocksTools(server, getService, profileId, () =>
        assertPegolottiCommercialModuleWritable(getService())
      )
      return server
    },
    readInstructions
  )
}
