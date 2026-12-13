import { z } from 'zod'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import { pegolottiProductProposalOffers } from '../bots/pegolotti-product-proposals'
import {
  supplierOrderCatalogueInsufficientEvidenceSchema,
  supplierOrderStoreProductResultSchema
} from '../pegolotti/supplier-order-catalogue-case-result-contract'
import type { SupplierOrderCatalogueCaseRef } from '../pegolotti/supplier-order-catalogue-cases'

const digest = z.string().regex(/^[a-f0-9]{64}$/)
const caseReference = z.object({
  supplierId: pegolottiLiveSupplierIdSchema,
  caseId: digest,
  evidenceRevision: digest
})

export const pegolottiProductCaseConclusionSchema = z.strictObject({
  ...caseReference.shape,
  outcome: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('proposal'), offers: pegolottiProductProposalOffers }),
    supplierOrderCatalogueInsufficientEvidenceSchema,
    supplierOrderStoreProductResultSchema
  ])
})

export type PegolottiProductCaseConclusion = z.infer<typeof pegolottiProductCaseConclusionSchema>

type PegolottiConclusionInput =
  | { kind: 'valid'; conclusion: PegolottiProductCaseConclusion }
  | { kind: 'pre-handler-veto'; ref: SupplierOrderCatalogueCaseRef }
  | { kind: 'invalid-reference' }

export function readPegolottiProductCaseInput(input: unknown): PegolottiConclusionInput {
  const conclusion = pegolottiProductCaseConclusionSchema.safeParse(input)
  if (conclusion.success) {
    return { kind: 'valid', conclusion: conclusion.data }
  }
  const ref = caseReference.safeParse(input)
  return ref.success ? { kind: 'pre-handler-veto', ref: ref.data } : { kind: 'invalid-reference' }
}
