import * as z from 'zod'

export const aiContentReportResultSchema = z.discriminatedUnion('ok', [
  z.strictObject({ ok: z.literal(true), receiptId: z.uuid() }),
  z.strictObject({
    ok: z.literal(false),
    reason: z.enum(['invalid', 'rate_limited', 'unavailable', 'unconfirmed'])
  })
])

export type AiContentReportResult = z.infer<typeof aiContentReportResultSchema>
