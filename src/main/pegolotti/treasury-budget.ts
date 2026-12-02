import { createHash } from 'node:crypto'
import type { PegolottiCommercialSettings } from '../../shared/pegolotti-commercial-modules'
import type { PegolottiTreasuryBudgetView } from '../../shared/pegolotti-treasury-budget'
import { readPegolottiTreasuryBudget } from './gpt-basket-treasury'

export type TreasuryBudgetGuard = { profileId: string; expectedView: string }

export function projectPegolottiTreasuryBudget(
  profileId: string,
  settings: PegolottiCommercialSettings
): PegolottiTreasuryBudgetView {
  const { treasury, treasuryOrigin, binding, capturedAt, status } = settings
  const reading = readPegolottiTreasuryBudget(treasury, treasuryOrigin, status === 'unavailable')
  if (reading.status === 'unavailable') {
    return { status: 'unavailable' }
  }
  const version = createHash('sha256')
    .update(
      JSON.stringify([
        'pegolotti:treasury-budget-view:v1',
        profileId,
        binding ?? 'restaurant-local',
        capturedAt,
        treasuryOrigin ?? null,
        treasury?.revision ?? 0,
        treasury?.updatedAt ?? null,
        treasury?.settings.availableAmount ?? null,
        treasury?.settings.reserveAmount ?? null,
        'EUR',
        'TTC'
      ])
    )
    .digest('hex')
  return reading.status === 'recorded'
    ? { ...reading, profileId, version }
    : { status: 'unconfigured', profileId, version }
}

export function assertPegolottiTreasuryView(
  guard: TreasuryBudgetGuard,
  settings: PegolottiCommercialSettings
): void {
  const current = projectPegolottiTreasuryBudget(guard.profileId, settings)
  if (current.status === 'unavailable' || current.version !== guard.expectedView) {
    throw new Error(
      'Le budget ou sa source a changé. Actualise les montants avant de les enregistrer.'
    )
  }
}
