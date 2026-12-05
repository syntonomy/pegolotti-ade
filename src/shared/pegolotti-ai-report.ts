import * as z from 'zod'

export const pegolottiAiReportSchema = z.strictObject({
  description: z.string().trim().min(1).max(1000),
  excerpt: z.string().trim().max(1000).optional()
})
