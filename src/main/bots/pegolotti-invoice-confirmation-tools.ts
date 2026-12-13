import { randomUUID } from 'node:crypto'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { pegolottiInvoiceCorrectionSchema } from '../../shared/pegolotti-invoice-correction'
import { pegolottiInvoiceRelationCommandSchema } from '../../shared/pegolotti-invoice-relations'
import type { PegolottiService } from '../pegolotti'
import type { pegolottiToolReader } from './pegolotti-supplier-mcp-access'
import { PegolottiToolRefusal, pegolottiToolUnsupported } from './pegolotti-tool-failure'

export type PegolottiInvoiceConfirmationReadings = {
  invoiceWorkflow?: Partial<
    Pick<PegolottiService['invoiceWorkflow'], 'confirm' | 'confirmRelation'>
  >
}

export function registerPegolottiInvoiceConfirmationTools(
  server: McpServer,
  read: ReturnType<typeof pegolottiToolReader<PegolottiInvoiceConfirmationReadings>>,
  allowWrites: () => boolean
): void {
  const annotations = { readOnlyHint: false, destructiveHint: true, openWorldHint: false }
  server.registerTool(
    'enregistrer_correction_facture',
    {
      description:
        'Enregistre les lignes que le restaurateur a explicitement validées après relecture du PDF. Reprends les preuves et les numéros des lignes de la relecture exacte. Demande une décision pour chaque ligne remplacée ou ajoutée.',
      inputSchema: pegolottiInvoiceCorrectionSchema.omit({ commandId: true, confirmed: true })
        .shape,
      annotations
    },
    (input) =>
      read(input.supplierId, ({ invoiceWorkflow }, isCurrent) => {
        const assertCurrent = () => {
          if (!isCurrent() || !allowWrites()) {
            throw new PegolottiToolRefusal(
              'access_changed',
              'La facture ou les droits ont changé. Relance la relecture.'
            )
          }
        }
        if (!invoiceWorkflow?.confirm) {
          throw pegolottiToolUnsupported('la correction de facture')
        }
        assertCurrent()
        return invoiceWorkflow.confirm(
          { ...input, commandId: randomUUID(), confirmed: true },
          assertCurrent
        )
      })
  )
  const relation = pegolottiInvoiceRelationCommandSchema.shape
  server.registerTool(
    'enregistrer_rattachement_factures',
    {
      description:
        'Enregistre le rattachement ou le retrait que le restaurateur a explicitement validé pour les deux PDF relus. Utilise les deux preuves, la révision et l’événement attendus dans le dernier aperçu.',
      inputSchema: {
        supplierId: relation.supplierId,
        kind: relation.kind,
        action: relation.action,
        source: relation.source,
        target: relation.target,
        expectedEvent: relation.expectedEvent,
        expectedRevision: relation.expectedRevision,
        evidence: relation.evidence
      },
      annotations
    },
    (input) =>
      read(input.supplierId, ({ invoiceWorkflow }, isCurrent) => {
        const assertCurrent = () => {
          if (!isCurrent() || !allowWrites()) {
            throw new PegolottiToolRefusal(
              'access_changed',
              'Les pièces ou les droits ont changé. Relance la vérification.'
            )
          }
        }
        if (!invoiceWorkflow?.confirmRelation) {
          throw pegolottiToolUnsupported('le rattachement des pièces')
        }
        assertCurrent()
        return invoiceWorkflow.confirmRelation({ ...input, commandId: randomUUID() }, assertCurrent)
      })
  )
}
