export type TreasurySettings = {
  treasury: { availableAmount: number | null; reserveAmount: number; taxBasis: 'TTC' }
}
export class TreasurySettingsValidationError extends Error {
  code: 'invalid_input'
  errors: string[]
  constructor(errors: string[])
}
export class TreasurySettingsConflictError extends Error {
  code: 'conflict'
}
export function defaultTreasurySettings(): TreasurySettings
export function validateTreasurySettings(input?: unknown): {
  settings: {
    treasury: { availableAmount: number | null; reserveAmount: number; taxBasis: unknown }
  }
  valid: boolean
  errors: string[]
  warnings: string[]
}
export function normalizeTreasurySettings(input?: unknown): TreasurySettings
export function mergeTreasurySettings(current: unknown, patch?: unknown): TreasurySettings
export function treasuryResourceFingerprintV36(workspace: unknown): string
export function mergeTreasuryResourceEditsV36(
  current: unknown,
  initial: unknown,
  draft: unknown
): TreasurySettings
export type TreasuryControl = {
  status: 'feasible' | 'incomplete' | 'infeasible'
  feasible: boolean | null
  issues: {
    kind: string
    code: string
    message: string
    remaining?: number
    rawRemaining?: number
    reserveAmount?: number
  }[]
  warnings: unknown[]
  checks: {
    kind: 'treasury'
    status: 'disabled' | 'passed' | 'blocked'
    taxBasis?: 'TTC'
    availableAmount?: number
    reserveAmount?: number
    totalCash?: number
    remaining?: number
    rawRemaining?: number
  }[]
}
export function evaluateTreasuryControlV25(input?: {
  enabled?: boolean
  treasury?: Partial<TreasurySettings['treasury']>
  totalCash?: number | null
}): TreasuryControl
