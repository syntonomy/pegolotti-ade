import { z } from 'zod'
import { PEGOLOTTI_MAX_INVOICE_INTERVAL_SECONDS } from './pegolotti'

export const pegolottiInvoiceDownloadSettings = z.object({
  intervalSeconds: z.int().min(1).max(PEGOLOTTI_MAX_INVOICE_INTERVAL_SECONDS),
  maxPerHour: z.int().min(1)
})
