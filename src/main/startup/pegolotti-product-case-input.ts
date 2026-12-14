import { z } from 'zod'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import { pegolottiProductProposalOffers } from '../bots/pegolotti-product-proposals'
import {
  supplierOrderCatalogueInsufficientEvidenceSchema,
  supplierOrderStoreProductResultSchema,
  type SupplierOrderCatalogueConclusionIssue
} from '../pegolotti/supplier-order-catalogue-case-result-contract'
import type { SupplierOrderCatalogueCaseRef } from '../pegolotti/supplier-order-catalogue-cases'

const digest = z.string().regex(/^[a-f0-9]{64}$/)
const caseReference = z.object({
  supplierId: pegolottiLiveSupplierIdSchema,
  caseId: digest,
  evidenceRevision: digest
})
const MAX_REPORTED_ISSUES = 8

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
  | {
      kind: 'pre-handler-veto'
      ref: SupplierOrderCatalogueCaseRef
      issues: SupplierOrderCatalogueConclusionIssue[]
    }
  | { kind: 'invalid-reference'; issues: SupplierOrderCatalogueConclusionIssue[] }

export function readPegolottiProductCaseInput(input: unknown): PegolottiConclusionInput {
  const conclusion = pegolottiProductCaseConclusionSchema.safeParse(input)
  if (conclusion.success) {
    return { kind: 'valid', conclusion: conclusion.data }
  }
  const issues = conclusion.error.issues
    .slice(0, MAX_REPORTED_ISSUES)
    .map((issue) => conclusionIssue(input, issue))
  const ref = caseReference.safeParse(input)
  return ref.success
    ? { kind: 'pre-handler-veto', ref: ref.data, issues }
    : { kind: 'invalid-reference', issues }
}

export function describePegolottiConclusionIssue({
  path,
  code,
  message,
  minimum,
  maximum,
  length,
  origin
}: SupplierOrderCatalogueConclusionIssue): string {
  const where = path || 'arguments'
  const limit = maximum !== undefined ? `maximum ${maximum}` : `minimum ${minimum}`
  if (maximum === undefined && minimum === undefined) {
    return `${where} : ${message}`
  }
  const actual =
    length === undefined ? code : `${length} ${origin === 'string' ? 'caractères' : 'éléments'}`
  return `${where} : ${actual}, ${limit}`
}

function conclusionIssue(
  input: unknown,
  issue: z.core.$ZodIssue
): SupplierOrderCatalogueConclusionIssue {
  const value = issue.path.reduce<unknown>(
    (parent, key) =>
      parent !== null && typeof parent === 'object'
        ? (parent as Record<PropertyKey, unknown>)[key]
        : undefined,
    input
  )
  const sized = typeof value === 'string' ? value.trim() : value
  const length = typeof sized === 'string' || Array.isArray(sized) ? sized.length : undefined
  const bound = (limit: unknown) => (typeof limit === 'number' ? limit : undefined)
  return {
    path: issuePath(issue.path),
    code: issue.code,
    message: issue.message,
    ...(issue.code === 'too_big' && { maximum: bound(issue.maximum) }),
    ...(issue.code === 'too_small' && { minimum: bound(issue.minimum) }),
    ...((issue.code === 'too_big' || issue.code === 'too_small') &&
      length !== undefined && { origin: issue.origin, length })
  }
}

function issuePath(path: readonly PropertyKey[]): string {
  return path
    .map((key, index) =>
      typeof key === 'number' ? `[${key}]` : `${index === 0 ? '' : '.'}${String(key)}`
    )
    .join('')
}
