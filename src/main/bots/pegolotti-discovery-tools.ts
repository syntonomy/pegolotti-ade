import type { PegolottiAssistantInstructionsReader } from './pegolotti-assistant-instructions'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import {
  pegolottiDiscoveryEvidenceSchema,
  pegolottiDiscoveryProductSchema
} from '../../shared/pegolotti-supplier-discovery'
import { PEGOLOTTI_MCP_NAME } from '../../shared/pegolotti-supplier-chat'
import type { PegolottiService } from '../pegolotti'
import { foldCatalogueText } from '../pegolotti/supplier-catalogue'
import { pegolottiToolReader } from './pegolotti-supplier-mcp-access'
import { servePegolottiMcpHttp } from './pegolotti-supplier-mcp-http'

export function registerPegolottiDiscoveryTools(
  server: McpServer,
  getService: () => PegolottiService
): void {
  const read = pegolottiToolReader(getService, () => false)
  const readOnly = { readOnlyHint: true, openWorldHint: false }
  server.registerTool(
    'lister_articles_recherche_fournisseurs',
    {
      description:
        'Identifie un article réel de Mon magasin. Pour une automatisation articles suivis, utilise suivis_uniquement et page les résultats.',
      inputSchema: z.strictObject({
        article: z.string().trim().max(150).optional(),
        suivis_uniquement: z.boolean().optional(),
        offset: z.number().int().nonnegative().optional()
      }),
      annotations: readOnly
    },
    ({ article, suivis_uniquement, offset = 0 }) =>
      read(undefined, async (service) => {
        const query = foldCatalogueText(article ?? '')
        const products = suivis_uniquement
          ? (await service.supplierDiscovery.watchedProducts()).filter((product) =>
              foldCatalogueText(product.name).includes(query)
            )
          : await service.supplierDiscovery.listSearchProducts(article ?? '')
        return { articles: products.slice(offset, offset + 30), total: products.length }
      })
  )
  server.registerTool(
    'lire_boite_offres_article',
    {
      description:
        'Lit les préférences et les 20 dernières offres sourcées d’un article sans changer les statuts de lecture du restaurateur.',
      inputSchema: pegolottiDiscoveryProductSchema,
      annotations: readOnly
    },
    ({ productId }) =>
      read(undefined, async (service) => {
        const article = await service.supplierDiscovery.product(productId)
        const details = await service.restaurantStore.product(productId)
        const link = details?.offers.find(({ id }) => id === details.defaultOfferLinkId)
        const reference = link?.offer ?? link?.offerWhenLinked
        return {
          article,
          ...(reference && {
            referencePrincipale: {
              nom: reference.name,
              marque: reference.brand,
              reference: reference.reference,
              gtin: reference.identity?.tradeItemGtin,
              gtinUnitaire: reference.identity?.containedUnitGtin,
              conditionnement: reference.packaging,
              variante: reference.variant
            }
          }),
          offres: (await service.supplierDiscovery.offers(productId)).slice(0, 20)
        }
      })
  )
  server.registerTool(
    'enregistrer_offre_recherche',
    {
      description:
        'Dépose dans Nouvelles offres une offre pertinente lue sur une fiche fournisseur publique. Pour une veille, utilise suivis_uniquement=true pour ne rien déposer si l’article a cessé d’être suivi. Signale uniquement les résultats newOffer ou newTerms.',
      inputSchema: pegolottiDiscoveryProductSchema.extend({
        offre: pegolottiDiscoveryEvidenceSchema,
        suivis_uniquement: z.boolean().optional()
      }),
      annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    ({ productId, offre, suivis_uniquement }) =>
      read(undefined, (service) =>
        service.supplierDiscovery.record(productId, offre, suivis_uniquement)
      )
  )
}

export function servePegolottiDiscoveryTools(
  req: IncomingMessage,
  res: ServerResponse,
  getService: () => PegolottiService,
  readInstructions?: PegolottiAssistantInstructionsReader
): Promise<void> {
  return servePegolottiMcpHttp(
    req,
    res,
    () => {
      const server = new McpServer({ name: PEGOLOTTI_MCP_NAME, version: '1.1.0' })
      registerPegolottiDiscoveryTools(server, getService)
      return server
    },
    readInstructions
  )
}
