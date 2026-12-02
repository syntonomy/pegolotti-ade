import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import type { SupplierOrderCatalogueCases } from '../pegolotti/supplier-order-catalogue-cases'
import type { pegolottiToolReader } from './pegolotti-supplier-mcp-access'

type OrderCatalogueCaseReader = {
  orderCatalogueCases?: Pick<SupplierOrderCatalogueCases, 'read' | 'readEvidence'>
}

const digest = z.string().regex(/^[a-f0-9]{64}$/)

export function registerPegolottiOrderCatalogueCaseTool(
  server: McpServer,
  read: ReturnType<typeof pegolottiToolReader<OrderCatalogueCaseReader>>
): void {
  server.registerTool(
    'consulter_cas_rapprochement_commande',
    {
      description:
        'Lit le dossier exact confié à l’Agent Produits, avec les références attestées et leur disponibilité datée. Écarte les offres signalées indisponibles. Avec preuve_complete, ouvre la preuve conservée correspondant à la révision explicite, sans proposer un nouveau lien.',
      inputSchema: {
        fournisseur: pegolottiLiveSupplierIdSchema,
        cas: digest,
        revision: digest,
        preuve_complete: z.boolean().optional()
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    ({ fournisseur, cas, revision, preuve_complete }) =>
      read(fournisseur, ({ orderCatalogueCases }) => {
        const ref = {
          supplierId: fournisseur,
          caseId: cas,
          evidenceRevision: revision
        }
        if (preuve_complete) {
          const proof = orderCatalogueCases?.readEvidence(ref)
          return proof
            ? { etat: 'preuve_complete', preuve: proof }
            : { etat: 'preuve_indisponible' }
        }
        const result = orderCatalogueCases?.read(ref)
        return result ? { etat: 'a_examiner', preuve: result } : { etat: 'cas_indisponible' }
      })
  )
}
