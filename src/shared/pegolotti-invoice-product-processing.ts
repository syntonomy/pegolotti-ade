import { z } from 'zod'
import { pegolottiLiveSupplierIdSchema } from './pegolotti-supplier-id-schema'

const digest = z.string().regex(/^[a-f0-9]{64}$/u)
const scope = {
  profileId: z.string().min(1).max(128),
  supplierId: pegolottiLiveSupplierIdSchema,
  document: z.strictObject({
    kind: z.enum(['invoice', 'order']),
    id: z.string().min(1).max(240)
  })
}

export const invoiceProductProcessingRequest = z.strictObject({
  ...scope,
  afterLine: z.int().nonnegative().optional()
})
export type InvoiceProductProcessingRequest = z.infer<typeof invoiceProductProcessingRequest>

export const invoiceProductProcessingOpenRequest = z.strictObject({
  ...scope,
  sourceHash: digest,
  analysisHash: digest,
  caseId: digest,
  evidenceRevision: digest
})
export type InvoiceProductProcessingOpenRequest = z.infer<
  typeof invoiceProductProcessingOpenRequest
>

export type InvoiceProductProcessingEntry = {
  caseId: string
  evidenceRevision: string
  lineNumber: number
  name: string
  page: number
  status:
    | 'pending'
    | 'assigned'
    | 'incomplete'
    | 'insufficient-evidence'
    | 'proposal'
    | 'store-product'
  hasDelivery: boolean
  recordedAt?: string
}

export type InvoiceProductProcessingReceipt = {
  invoiceId: string
  orderId: string
  source: 'manual' | 'portal'
  sourceHash: string
  analysisHash: string
  status: 'waiting-for-catalogue' | 'waiting-for-review' | 'examined'
  entries: InvoiceProductProcessingEntry[]
  afterLine: number | null
}
