import { z } from 'zod'
import type { SupplierOrderCatalogueCaseRef } from './supplier-order-catalogue-cases'

export const supplierOrderCatalogueInsufficientEvidenceSchema = z.strictObject({
  kind: z.literal('insufficient-evidence'),
  reason: z.string().trim().min(10).max(500)
})

export const supplierOrderCatalogueCaseResultSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('proposal'),
    proposalUid: z.string().regex(/^pegolotti-product-[a-f0-9]{64}$/),
    proposalRevision: z.int().positive(),
    nativeItemVersion: z.int().positive()
  }),
  supplierOrderCatalogueInsufficientEvidenceSchema
])

export type SupplierOrderCatalogueCaseResult = z.infer<
  typeof supplierOrderCatalogueCaseResultSchema
>

export type SupplierOrderCatalogueCaseReceipt = SupplierOrderCatalogueCaseRef & {
  botId: string
  result: SupplierOrderCatalogueCaseResult
  recordedAt: string
}

export type RecordSupplierOrderCatalogueCaseResult =
  | { status: 'recorded' | 'replayed'; receipt: SupplierOrderCatalogueCaseReceipt }
  | { status: 'case-unavailable' | 'result-conflict' | 'proposal-unconfirmed' }
