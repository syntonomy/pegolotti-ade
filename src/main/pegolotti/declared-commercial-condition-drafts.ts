import * as z from 'zod'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  declaredAnnualRebate,
  declaredCommercialAmendment,
  type PegolottiCommercialContractSource,
  type PegolottiCommercialAmendmentProof,
  type PegolottiCommercialConditionDocument,
  type PegolottiDeclaredAnnualRebate,
  type PegolottiDeclaredCommercialConditions
} from '../../shared/pegolotti-declared-commercial-conditions'
import type Database from '../sqlite/sync-database'
import {
  publicConditionVersion,
  type StoredCommercialConditions
} from './declared-commercial-condition-versions'

export const proposedConditions = z.strictObject({
  revision: z.int().positive(),
  summary: z.string().trim().min(1).max(6_000),
  annualRebate: declaredAnnualRebate.optional(),
  amendment: declaredCommercialAmendment.optional(),
  paymentDays: z.int().min(0).max(3650).optional(),
  program: z.looseObject({
    supplier: z.string(),
    status: z.literal('supported'),
    rules: z.array(z.json()).max(100),
    rebate: z.json(),
    generalCitationIds: z.array(z.string()),
    unsupported: z.tuple([]),
    ambiguities: z.tuple([])
  })
})

export type StoredCommercialDraft = {
  text: string
  revision: number
  updatedAt: string | null
  source?: PegolottiCommercialContractSource
  proposal: {
    id: string
    revision: number
    summary: string
    program: unknown
    annualRebate?: PegolottiDeclaredAnnualRebate
    paymentDays?: number
    example: boolean
    amendment?: PegolottiCommercialAmendmentProof
    documents?: PegolottiCommercialConditionDocument[]
    pricingText?: string
  } | null
  active: StoredCommercialConditions | null
}

export function readDeclaredCommercialDraft(
  db: Database,
  supplierId: PegolottiLiveSupplierId
): StoredCommercialDraft {
  const row = db
    .prepare('SELECT document FROM supplierDeclaredCommercialConditions WHERE supplierId = ?')
    .get(supplierId)
  return typeof row?.document === 'string'
    ? (JSON.parse(row.document) as StoredCommercialDraft)
    : { text: '', revision: 0, updatedAt: null, proposal: null, active: null }
}

export function projectDeclaredCommercialDraft(
  supplierId: PegolottiLiveSupplierId,
  entry: StoredCommercialDraft,
  active: StoredCommercialConditions | null
): PegolottiDeclaredCommercialConditions {
  const { text, revision, updatedAt, source, proposal } = entry
  return {
    supplierId,
    text,
    revision,
    updatedAt,
    ...(source && { source }),
    proposal: proposal && {
      id: proposal.id,
      revision: proposal.revision,
      summary: proposal.summary,
      example: proposal.example,
      ...(proposal.amendment && { amendment: proposal.amendment }),
      ...(proposal.annualRebate && { annualRebate: proposal.annualRebate }),
      ...(proposal.paymentDays !== undefined && { paymentDays: proposal.paymentDays })
    },
    active: active && publicConditionVersion(active)
  }
}
