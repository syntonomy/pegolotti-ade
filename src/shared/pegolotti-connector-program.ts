import * as z from 'zod'
import { parameter } from './pegolotti-connector-routes'
import { pegolottiConnectorIdentity } from './pegolotti-connector-identity'
import { validateConnectorLinkedOrigins } from './pegolotti-connector-linked-site'

export const PEGOLOTTI_CONNECTOR_MANIFEST_MAX_BYTES = 512 * 1024
export const connectorProgramReadManyPathsSchema = z.array(z.string().min(1).max(2000)).max(12)
export const connectorProgramRoles = [
  'account',
  'catalogue',
  'offer',
  'orders',
  'invoices',
  'cart',
  'cartChange',
  'orderConditions'
] as const
const readPath = z
  .string()
  .max(240)
  .regex(
    /^\/(?:[A-Za-z0-9._~-]+|:[A-Za-z][A-Za-z0-9_]*)(?:\/(?:[A-Za-z0-9._~-]+|:[A-Za-z][A-Za-z0-9_]*))*\/?$|^\/$/
  )
  .refine(
    (path) =>
      !path.split('/').some((segment) => segment === '.' || segment === '..') &&
      path.split('/').filter((segment) => segment.startsWith(':')).length <= 2
  )

export const connectorProgramSchema = z.strictObject({
  source: z
    .string()
    .trim()
    .min(1)
    .max(64 * 1024),
  reads: z
    .array(
      z.strictObject({
        path: readPath,
        // A declared linked shop of the manifest; the primary origin when absent.
        origin: pegolottiConnectorIdentity.origin.optional(),
        queryParameters: z.record(parameter, z.string().max(240).nullable()).optional()
      })
    )
    .max(128)
    .optional()
})
export const connectorProgramsSchema = z.strictObject({
  account: connectorProgramSchema.optional(),
  catalogue: connectorProgramSchema.optional(),
  offer: connectorProgramSchema.optional(),
  orders: connectorProgramSchema.optional(),
  invoices: connectorProgramSchema.optional(),
  cart: connectorProgramSchema.optional(),
  cartChange: connectorProgramSchema.optional(),
  orderConditions: connectorProgramSchema.optional()
})
export type ConnectorProgram = z.infer<typeof connectorProgramSchema>
export type ConnectorProgramRole = (typeof connectorProgramRoles)[number]

export function validateConnectorProgramProtocols(
  manifest: Parameters<typeof validateConnectorLinkedOrigins>[0] & {
    prestashopDocuments?: true
    prestashopCart?: true
    programs?: z.infer<typeof connectorProgramsSchema>
  },
  context: z.RefinementCtx
): void {
  validateConnectorLinkedOrigins(manifest, context)
  const origins = [manifest.origin, ...(manifest.linkedOrigins ?? [])]
  for (const [role, program] of Object.entries(manifest.programs ?? {})) {
    program?.reads?.forEach((read, index) => {
      if (read.origin !== undefined && !origins.includes(read.origin)) {
        context.addIssue({
          code: 'custom',
          path: ['programs', role, 'reads', index, 'origin'],
          message:
            'Une lecture vise l’origine du connecteur ou une boutique déclarée dans linkedOrigins.'
        })
      }
    })
  }
  if (manifest.prestashopDocuments && (manifest.programs?.orders || manifest.programs?.invoices)) {
    context.addIssue({
      code: 'custom',
      path: ['programs'],
      message:
        'Les programmes de documents utilisent les routes génériques, sans le lecteur natif PrestaShop.'
    })
  }
  if (manifest.prestashopCart && manifest.programs?.cart && !manifest.programs.cartChange) {
    context.addIssue({
      code: 'custom',
      path: ['programs', 'cartChange'],
      message: 'Le remplacement du panier PrestaShop demande aussi son programme de modification.'
    })
  }
}
