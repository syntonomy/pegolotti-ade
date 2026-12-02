import { z } from 'zod'
import type { PegolottiLiveSupplierId } from './pegolotti'
import { pegolottiLiveSupplierIdSchema } from './pegolotti-supplier-id-schema'

const digest = z.string().regex(/^[a-f0-9]{64}$/u)
const scope = { profileId: z.string().min(1).max(128) }
const orderScope = z.strictObject({
  supplierId: pegolottiLiveSupplierIdSchema,
  orderId: z.string().min(1).max(240)
})

export const productOrderCaseListRequest = z.strictObject({
  ...scope,
  after: digest.optional(),
  order: orderScope.optional()
})

export const productOrderCaseOpenRequest = z.strictObject({
  ...scope,
  botId: z.string().min(1).max(128),
  supplierId: pegolottiLiveSupplierIdSchema,
  caseId: digest,
  evidenceRevision: digest,
  orderId: orderScope.shape.orderId.optional()
})

export type ProductOrderCaseListRequest = z.infer<typeof productOrderCaseListRequest>
export type ProductOrderCaseOrderScope = z.infer<typeof orderScope>
export type ProductOrderCaseOpenRequest = z.infer<typeof productOrderCaseOpenRequest>

export type ProductOrderCaseMatchReason =
  | 'reference-or-gtin-conflict'
  | 'multiple-candidates'
  | 'label-candidates-to-review'

export type ProductOrderCaseListEntry = {
  supplierId: PegolottiLiveSupplierId
  supplierName?: string
  caseId: string
  evidenceRevision: string
  orderId: string
  orderReference: string
  lineNumber: number
  name: string
  reason: 'native-rejected' | 'turn-without-result'
  matchReason?: ProductOrderCaseMatchReason
  reference?: string
  articleId?: string
  invoice?: { id: string; page: number }
  candidates?: { productId: string; name: string | null; reference: string | null }[]
}

export type ProductOrderCaseListPage = {
  botId: string | null
  entries: ProductOrderCaseListEntry[]
  nextCursor: string | null
}

export type PegolottiProductOrderCaseApi = {
  listIncompleteProductOrderCases(
    input: ProductOrderCaseListRequest
  ): Promise<ProductOrderCaseListPage | null>
  openProductOrderCase(input: ProductOrderCaseOpenRequest): Promise<{
    sessionId: string
    worktreeId: string
    itemId: string
  } | null>
}
