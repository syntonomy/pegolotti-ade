import * as z from 'zod'
import { pegolottiLiveSupplierIdSchema } from './pegolotti-supplier-id-schema'
import type { PegolottiLiveSupplierId } from './pegolotti'

export const declaredCommercialScope = z.strictObject({
  profileId: z.string().min(1).max(128),
  supplierId: pegolottiLiveSupplierIdSchema
})
export type PegolottiDeclaredCommercialScope = z.infer<typeof declaredCommercialScope>
export const MAX_DECLARED_COMMERCIAL_TEXT_LENGTH = 30_000
export const declaredCommercialEdit = declaredCommercialScope.extend({
  expectedRevision: z.int().nonnegative()
})
export const declaredCommercialText = declaredCommercialEdit.extend({
  text: z.string().trim().min(1).max(MAX_DECLARED_COMMERCIAL_TEXT_LENGTH),
  retainContract: z.boolean().optional()
})
export const declaredCommercialRevision = declaredCommercialScope.extend({
  revision: z.int().positive()
})
export const declaredCommercialPreparation = declaredCommercialRevision.extend({
  amendment: z.boolean().optional()
})
export const declaredCommercialConfirmation = declaredCommercialRevision.extend({
  proposalId: z.uuid(),
  effectiveFrom: z.iso.date().optional(),
  replacesVersionId: z.uuid().optional()
})

export const PEGOLOTTI_PREPARE_COMMERCIAL_CONTRACT_IMPORT_TOOL = 'importer_contrat_fournisseur'

export const commercialContractImportToolInput = z.strictObject({
  fournisseur: declaredCommercialScope.shape.supplierId,
  expectedRevision: declaredCommercialEdit.shape.expectedRevision
})

export const commercialContractImportCard = declaredCommercialEdit.extend({
  kind: z.literal('commercial-contract-import'),
  supplierName: z.string().trim().min(1).max(150)
})

export type PegolottiCommercialContractImportCard = z.infer<typeof commercialContractImportCard>

export function commercialContractImportMatchesCall(
  card: PegolottiCommercialContractImportCard,
  tool: string,
  input: unknown
): boolean {
  const request = commercialContractImportToolInput.safeParse(input).data
  return (
    tool === PEGOLOTTI_PREPARE_COMMERCIAL_CONTRACT_IMPORT_TOOL &&
    request?.fournisseur === card.supplierId &&
    request.expectedRevision === card.expectedRevision
  )
}

const amendmentQuote = z.string().trim().min(3).max(2_000)
export const declaredCommercialAmendment = z.strictObject({
  effectiveFrom: z.iso.date(),
  baseFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  edits: z
    .array(
      z.strictObject({
        ruleId: z.string().trim().min(1).max(240),
        action: z.enum(['replace', 'remove']),
        quote: amendmentQuote
      })
    )
    .max(100),
  annualRebateQuote: amendmentQuote.optional(),
  paymentDaysQuote: amendmentQuote.optional()
})
export type PegolottiDeclaredCommercialAmendment = z.infer<typeof declaredCommercialAmendment>

export const declaredAnnualRebate = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('none') }),
  z.strictObject({
    status: z.literal('declared'),
    mode: z.enum(['retroactive', 'progressive']),
    tiers: z
      .array(
        z.strictObject({
          thresholdHt: z.number().nonnegative(),
          ratePercent: z.number().min(0).max(100)
        })
      )
      .min(1)
      .max(30),
    period: z.strictObject({ start: z.iso.date(), end: z.iso.date() }).optional(),
    eligibleTurnoverHt: z.number().nonnegative().optional()
  })
])

export type PegolottiDeclaredAnnualRebate = z.infer<typeof declaredAnnualRebate>
export type PegolottiCommercialContractSource = {
  kind: 'contract'
  fileName: string
  sha256: string
  importedAt: string
  edited: boolean
  pages?: number
  textPageCount?: number
}

export type PegolottiCommercialConditionDocument = {
  kind: 'agreement' | 'amendment'
  versionId?: string
  effectiveFrom?: string
  text: string
  source?: PegolottiCommercialContractSource
}

export type PegolottiCommercialAmendmentProof = {
  baseFingerprint: string
  baseVersionId?: string
  effectiveFrom: string
  clauses: string[]
  retainedRuleIds: string[]
}

export type PegolottiCommercialContractImportFailure =
  | 'unreadable'
  | 'text-missing'
  | 'too-large'
  | 'password-required'

export type PegolottiCommercialContractImportResult =
  | { status: 'cancelled' }
  | { status: PegolottiCommercialContractImportFailure }
  | { status: 'imported'; view: PegolottiDeclaredCommercialConditions }

export type PegolottiConfirmedCommercialConditions = {
  revision: number
  summary: string
  text: string
  activatedAt: string
  effectiveFrom?: string
  versionId?: string
  replacesVersionId?: string
  amendment?: PegolottiCommercialAmendmentProof
  documents?: PegolottiCommercialConditionDocument[]
  example: boolean
  annualRebate?: PegolottiDeclaredAnnualRebate
  paymentDays?: number
  source?: PegolottiCommercialContractSource
}

export type PegolottiArchivedCommercialConditions = PegolottiConfirmedCommercialConditions & {
  sequence: number
  supersededAt: string
}

export type PegolottiDeclaredCommercialConditions = {
  supplierId: PegolottiLiveSupplierId
  text: string
  revision: number
  updatedAt: string | null
  source?: PegolottiCommercialContractSource
  active: PegolottiConfirmedCommercialConditions | null
  history?: PegolottiArchivedCommercialConditions[]
  scheduled?: PegolottiConfirmedCommercialConditions[]
  civilDate?: string
  nextEffectiveAt?: number
  proposal: {
    id: string
    summary: string
    revision: number
    example: boolean
    amendment?: PegolottiCommercialAmendmentProof
    annualRebate?: PegolottiDeclaredAnnualRebate
    paymentDays?: number
  } | null
}
