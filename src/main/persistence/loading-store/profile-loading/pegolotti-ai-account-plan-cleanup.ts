import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'

type SettingsWithRetiredPlan = PersistedState['settings'] & { pegolottiAiAccountPlan?: unknown }

/** Drops the retired backup AI account plan, keeping its main account as the owner's choice. */
export function forgetPegolottiAiAccountPlan(state: PersistedState): boolean {
  const stored: SettingsWithRetiredPlan = state.settings
  const { pegolottiAiAccountPlan: plan, ...settings } = stored
  if (plan === undefined) {
    return false
  }
  if (
    settings.pegolottiCodexAccountId === undefined &&
    !settings.pegolottiCodexComputerSignInChosen &&
    typeof plan === 'object' &&
    plan !== null &&
    'primaryCodexAccountId' in plan &&
    typeof plan.primaryCodexAccountId === 'string'
  ) {
    settings.pegolottiCodexAccountId = plan.primaryCodexAccountId
  }
  state.settings = settings
  return true
}
