import { z } from 'zod'
import { pegolottiSupplierOrderRequirementsSchema } from './pegolotti-supplier-order-requirements'

const request = z.strictObject({
  route: z.string().max(2048),
  queryKeys: z.array(z.string().max(160)).max(48),
  responseKeys: z.array(z.string().max(160)).max(48).optional(),
  role: z.string().max(96).optional(),
  failureCode: z.string().max(96).optional(),
  sourcePosition: z
    .strictObject({
      line: z.number().int().positive(),
      column: z.number().int().nonnegative().optional()
    })
    .optional()
})

export const pegolottiSupplierTransportDiagnosticSchema = z.strictObject({
  reason: z.enum(['timeout', 'network', 'interrupted']),
  networkCode: z
    .string()
    .regex(/^ERR_[A-Z0-9_]{1,64}$/)
    .optional(),
  attempts: z.number().int().min(1).max(3).optional(),
  elapsedMs: z.number().finite().nonnegative().optional(),
  retryable: z.literal(false).optional()
})
export type PegolottiSupplierTransportDiagnostic = z.infer<
  typeof pegolottiSupplierTransportDiagnosticSchema
>

export const pegolottiConnectorRecipeDiagnosticSchema = z
  .strictObject({
    stage: z.enum([
      'protocol',
      'account',
      'documents',
      'orders',
      'invoices',
      'catalogue',
      'cart',
      'checkout',
      'promotions',
      'offer',
      'requests',
      'program',
      'portal'
    ]),
    code: z.string().regex(/^[a-z][a-z0-9._-]{0,95}$/),
    message: z.string().max(2000),
    operator: z.string().max(96).optional(),
    expected: z.json().optional(),
    actual: z.json().optional(),
    request: request.optional(),
    lastRequest: request.optional(),
    elapsedMs: z.number().finite().nonnegative().optional(),
    substep: z.enum(['http-read', 'rendered-read']).optional(),
    transport: pegolottiSupplierTransportDiagnosticSchema.optional(),
    issues: z
      .array(
        z.strictObject({
          path: z.array(z.union([z.string().max(160), z.number().int().nonnegative()])).max(24),
          code: z.string().regex(/^[a-z][a-z0-9._-]{0,95}$/),
          message: z.string().max(600)
        })
      )
      .max(64)
      .optional(),
    requirements: pegolottiSupplierOrderRequirementsSchema.optional()
  })
  .refine((value) => new TextEncoder().encode(JSON.stringify(value)).byteLength <= 32 * 1024)

export type PegolottiConnectorRecipeDiagnostic = z.infer<
  typeof pegolottiConnectorRecipeDiagnosticSchema
>
