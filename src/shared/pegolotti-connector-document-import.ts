import * as z from 'zod'
import type { ConnectorProjection } from './pegolotti-connector-projection'
import type { PegolottiConnectorRecipeSamples } from './pegolotti-connector-recipe-samples'

export const pegolottiConnectorInvoiceImportSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('portal') }),
  z.strictObject({ mode: z.literal('manual'), reason: z.string().trim().min(1).max(360) })
])

export function validateConnectorDocumentImport(
  manifest: {
    routes: { invoices?: string; invoicePdf?: string }
    invoiceImport?: z.infer<typeof pegolottiConnectorInvoiceImportSchema>
    prestashopDocuments?: true
    queryParameters?: { invoiceId?: string }
    responses?: { invoices?: ConnectorProjection }
    htmlDom?: { invoices?: true }
    htmlJson?: { invoices?: string }
    recipe?: PegolottiConnectorRecipeSamples
  },
  context: z.RefinementCtx
): void {
  const { routes } = manifest
  if (manifest.invoiceImport?.mode === 'manual') {
    if (
      routes.invoices ||
      routes.invoicePdf ||
      manifest.queryParameters?.invoiceId ||
      manifest.responses?.invoices ||
      manifest.htmlDom?.invoices ||
      manifest.htmlJson?.invoices ||
      manifest.recipe?.invoices !== undefined
    ) {
      context.addIssue({
        code: 'custom',
        path: ['invoiceImport'],
        message: 'L’import manuel ne peut déclarer aucune lecture de factures sur le portail.'
      })
    }
  } else if (!manifest.prestashopDocuments) {
    for (const key of ['invoices', 'invoicePdf'] as const) {
      if (!routes[key]) {
        context.addIssue({
          code: 'custom',
          path: ['routes', key],
          message: 'L’import depuis le portail demande la liste et le téléchargement des factures.'
        })
      }
    }
    if (manifest.recipe && manifest.recipe.invoices === undefined) {
      context.addIssue({
        code: 'custom',
        path: ['recipe', 'invoices'],
        message: 'La recette doit inclure une réponse du portail pour les factures.'
      })
    }
  }
}
