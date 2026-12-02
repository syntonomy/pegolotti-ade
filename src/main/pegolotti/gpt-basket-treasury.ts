import * as z from 'zod'
import type { PegolottiBasketLine } from '../../shared/pegolotti-basket'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import type {
  PegolottiBasketTreasuryProjection,
  PegolottiTreasuryBudget,
  PegolottiTreasuryBudgetReading
} from '../../shared/pegolotti-treasury-projection'
import type { GptDispatchCandidate } from './gpt-dispatch/result'

const checkedTreasury = z.object({
  kind: z.literal('treasury'),
  status: z.literal('passed'),
  taxBasis: z.literal('TTC'),
  availableAmount: z.number(),
  reserveAmount: z.number().nonnegative(),
  totalCash: z.number().nonnegative(),
  rawRemaining: z.number()
})

const cashFlows = z.array(
  z.object({
    supplier: pegolottiLiveSupplierIdSchema,
    kind: z.enum(['payment', 'deferred_credit', 'incremental_rebate']),
    date: z.iso.date().nullable(),
    amountEur: z.number(),
    certain: z.boolean(),
    includedInEconomic: z.boolean()
  })
)

export function readPegolottiTreasuryBudget(
  record: Omit<PegolottiTreasuryBudget, 'origin' | 'currency'> | null,
  origin: PegolottiTreasuryBudget['origin'] | undefined,
  unavailable: boolean
): PegolottiTreasuryBudgetReading {
  if (record && origin) {
    return { status: 'recorded', budget: { ...record, origin, currency: 'EUR' } }
  }
  return { status: record || unavailable ? 'unavailable' : 'unconfigured' }
}

export function projectPegolottiBasketTreasury(
  reading: PegolottiTreasuryBudgetReading,
  candidate?: GptDispatchCandidate | null,
  lines: readonly PegolottiBasketLine[] = []
): PegolottiBasketTreasuryProjection {
  if (reading.status === 'unconfigured') {
    return { status: 'not-applied' }
  }
  if (reading.status !== 'recorded') {
    return { status: 'not-calculated', budget: null }
  }
  const { budget } = reading
  if (budget.settings.availableAmount === null) {
    return { status: 'available-unknown', budget }
  }
  const check = candidate?.controls.checks
    .map((row) => checkedTreasury.safeParse(row).data)
    .find((row) => row !== undefined)
  if (
    !candidate?.coverage.complete ||
    !check ||
    check.availableAmount !== budget.settings.availableAmount ||
    check.reserveAmount !== budget.settings.reserveAmount
  ) {
    return { status: 'not-calculated', budget }
  }
  const flows = cashFlows.safeParse(candidate.cashFlows)
  const unknownPaymentDates = new Set(
    lines.filter((line) => line.currentPriceOnly).map(({ supplierId }) => supplierId)
  )
  return {
    status: 'checked',
    budget,
    directCashTtcEur: check.totalCash,
    remainingTtcEur: check.rawRemaining,
    cashFlowsHt: flows.success
      ? flows.data.map(({ supplier, ...flow }) => ({
          ...flow,
          supplierId: supplier,
          ...(flow.kind === 'payment' &&
            unknownPaymentDates.has(supplier) && { date: null, certain: false })
        }))
      : null
  }
}
