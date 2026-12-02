import * as z from 'zod'
import type { PegolottiTreasuryBudget } from './pegolotti-treasury-projection'

export const PEGOLOTTI_PROPOSE_TREASURY_TOOL = 'proposer_montants_tresorerie'
export const pegolottiTreasuryViewVersion = z.string().regex(/^[a-f0-9]{64}$/u)

export type PegolottiTreasuryBudgetView =
  | { status: 'unavailable' }
  | ({ profileId: string; version: string } & (
      | { status: 'unconfigured' }
      | { status: 'recorded'; budget: PegolottiTreasuryBudget }
    ))

export function parsePegolottiTreasuryAmount(text: string): number | null {
  const normalized = text.trim().replace(',', '.')
  if (!/^-?\d+(?:\.\d{1,6})?$/u.test(normalized)) {
    return null
  }
  const amount = Number(normalized)
  return Number.isFinite(amount) ? amount : null
}

const editableAmount = z
  .number()
  .refine((value) => parsePegolottiTreasuryAmount(String(value)) === value)
const proposedAmounts = z
  .strictObject({
    availableAmount: editableAmount.nullable().optional(),
    reserveAmount: editableAmount.refine((value) => value >= 0).optional()
  })
  .refine(
    ({ availableAmount, reserveAmount }) =>
      availableAmount !== undefined || reserveAmount !== undefined
  )

export const pegolottiTreasuryProposalRequest = z.strictObject({
  expectedView: pegolottiTreasuryViewVersion,
  patch: proposedAmounts
})

export const pegolottiTreasuryBudgetProposal = pegolottiTreasuryProposalRequest.extend({
  kind: z.literal('treasury-budget-proposal'),
  profileId: z.string().min(1).max(128)
})

export type PegolottiTreasuryBudgetProposal = z.infer<typeof pegolottiTreasuryBudgetProposal>

export function treasuryBudgetProposalMatchesCall(
  proposal: PegolottiTreasuryBudgetProposal,
  tool: string,
  input: unknown
): boolean {
  if (tool !== PEGOLOTTI_PROPOSE_TREASURY_TOOL) {
    return false
  }
  const args = pegolottiTreasuryProposalRequest.safeParse(input).data
  return (
    args?.expectedView === proposal.expectedView &&
    args.patch.availableAmount === proposal.patch.availableAmount &&
    args.patch.reserveAmount === proposal.patch.reserveAmount
  )
}
