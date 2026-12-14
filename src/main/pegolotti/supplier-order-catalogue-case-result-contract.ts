import { z } from 'zod'
import type { SupplierOrderCatalogueCaseRef } from './supplier-order-catalogue-cases'
import { PEGOLOTTI_STORE_UNITS } from '../../shared/pegolotti-restaurant-store'

export const supplierOrderStoreProductResultSchema = z.strictObject({
  kind: z.literal('store-product'),
  target: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('existing'), productId: z.string().min(1).max(128) }),
    z.strictObject({
      kind: z.literal('new'),
      name: z.string().trim().min(1).max(240),
      unit: z.enum(PEGOLOTTI_STORE_UNITS)
    })
  ]),
  evidence: z.string().trim().min(10).max(2000)
})

export const supplierOrderCatalogueInsufficientEvidenceSchema = z.strictObject({
  kind: z.literal('insufficient-evidence'),
  reason: z.string().trim().min(10).max(2000)
})

export const supplierOrderCatalogueCaseResultSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('proposal'),
    proposalUid: z.string().regex(/^pegolotti-product-[a-f0-9]{64}$/),
    proposalRevision: z.int().positive(),
    nativeItemVersion: z.int().positive()
  }),
  supplierOrderCatalogueInsufficientEvidenceSchema,
  supplierOrderStoreProductResultSchema
])

export type SupplierOrderCatalogueConclusionIssue = {
  path: string
  code: string
  message: string
  minimum?: number
  maximum?: number
  origin?: string
  length?: number
}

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
