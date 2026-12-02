import { z } from 'zod'

const count = z.number().int().nonnegative()
const interval = z.literal([18, 12, 8, 6])

export type MetroBackfillInterval = z.infer<typeof interval>

export const pegolottiMetroInvoiceBackfillSchema = z.object({
  jobId: z.string().uuid(),
  status: z.enum(['running', 'complete', 'blocked', 'unavailable', 'cancelled']),
  startedAt: z.string(),
  updatedAt: z.iso.datetime({ offset: true }).optional(),
  finishedAt: z.string().nullable(),
  nextRunAt: z.string().nullable(),
  expected: count.nullable(),
  saved: count.nullable(),
  remaining: count.nullable(),
  unavailable: count.nullable(),
  downloaded: count,
  reason: z
    .enum([
      'portal-restricted',
      'temporary-unavailable',
      'login-required',
      'incompatible-response',
      'no-progress',
      'internal-error',
      'only-unavailable'
    ])
    .nullable(),
  httpStatus: z.number().int().min(100).max(599).nullable(),
  consecutiveFailures: count,
  consecutiveSuccesses: count.optional(),
  intervalSeconds: interval.optional()
})

export type PegolottiMetroInvoiceBackfill = z.infer<typeof pegolottiMetroInvoiceBackfillSchema>

export const pegolottiMetroInvoiceProgressSchema = pegolottiMetroInvoiceBackfillSchema
  .pick({
    status: true,
    expected: true,
    saved: true,
    remaining: true,
    unavailable: true,
    downloaded: true,
    nextRunAt: true,
    reason: true,
    updatedAt: true,
    finishedAt: true
  })
  .partial()
  .required({ status: true, expected: true, saved: true })

export type PegolottiMetroInvoiceProgressSnapshot = z.infer<
  typeof pegolottiMetroInvoiceProgressSchema
>
