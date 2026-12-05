import * as z from 'zod'
import { route } from './pegolotti-connector-routes'

const source = z.strictObject({ pagePath: route, responsePath: route })
export const connectorRenderedNetworkSchema = z
  .strictObject({
    account: source.optional(),
    catalogue: source.optional()
  })
  .refine(({ account, catalogue }) => Boolean(account || catalogue))

export function validateConnectorRenderedNetwork(
  manifest: {
    routes: { account: string; catalogue: string }
    renderedNetwork?: z.infer<typeof connectorRenderedNetworkSchema>
    htmlDom?: { account?: true; catalogue?: true }
    htmlJson?: { account?: string; catalogue?: string }
    prestashopCatalogue?: unknown
    prestashopDocuments?: true
    prestashopCart?: true
  },
  context: z.RefinementCtx
): void {
  for (const role of ['account', 'catalogue'] as const) {
    const network = manifest.renderedNetwork?.[role]
    if (!network) {
      continue
    }
    if (network.pagePath !== manifest.routes[role]) {
      context.addIssue({
        code: 'custom',
        path: ['renderedNetwork', role, 'pagePath'],
        message: 'La page rendue doit correspondre à la route canonique de ce rôle.'
      })
    }
    if (
      manifest.htmlDom?.[role] ||
      manifest.htmlJson?.[role] ||
      manifest.prestashopCatalogue ||
      manifest.prestashopDocuments ||
      manifest.prestashopCart
    ) {
      context.addIssue({
        code: 'custom',
        path: ['renderedNetwork', role],
        message:
          'La réponse réseau rendue ne peut pas se combiner avec une lecture HTML ou PrestaShop.'
      })
    }
  }
}
