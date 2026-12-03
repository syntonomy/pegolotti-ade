import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import {
  PEGOLOTTI_DOCUMENT_PRICE_HISTORY_TOOL,
  pegolottiDocumentPriceAnchorSchema
} from '../../shared/pegolotti-document-price-proof'
import { pegolottiLiveSupplierIdSchema as supplierSchema } from '../../shared/pegolotti-supplier-id-schema'
import type { PegolottiService } from '../pegolotti'
import type { pegolottiToolReader } from './pegolotti-supplier-mcp-access'

export type PegolottiDocumentPriceReadings = Partial<
  Pick<PegolottiService, 'supplierDirectory'>
> & {
  prices?: Pick<PegolottiService['prices'], 'documentMovement'>
}

export function registerPegolottiDocumentPriceTool(
  server: McpServer,
  read: ReturnType<typeof pegolottiToolReader<PegolottiDocumentPriceReadings>>
): void {
  server.registerTool(
    PEGOLOTTI_DOCUMENT_PRICE_HISTORY_TOOL,
    {
      description:
        'Compare les prix unitaires issus de deux factures ou de deux commandes, à partir de la source documentaire, de son ID et de la ligne exacte.',
      inputSchema: { ...pegolottiDocumentPriceAnchorSchema.shape, fournisseur: supplierSchema },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    ({ fournisseur, ...anchor }) =>
      read(
        fournisseur,
        async (service) => {
          const movement = await service.prices?.documentMovement({
            ...anchor,
            supplierId: fournisseur
          })
          if (!movement) {
            return 'Aucune variation comparable établie pour cette ligne.'
          }
          return {
            kind: 'document-price-history',
            supplierId: movement.supplierId,
            supplierName:
              service.supplierDirectory?.().find(({ id }) => id === fournisseur)?.name ??
              'Fournisseur',
            source: movement.source,
            reference: movement.reference,
            name: movement.name,
            unit: movement.unit,
            packaging: movement.packaging ?? null,
            taxBasis: movement.taxBasis ?? null,
            amountMicros: movement.amountMicros,
            previousAmountMicros: movement.previousAmountMicros,
            document: movement.document,
            previousDocument: movement.previousDocument
          }
        },
        (result) => (typeof result === 'string' ? undefined : result)
      )
  )
}
