import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'

type LegacySettings = { pegolottiAiAccountPlan?: unknown }

/** Drops the retired backup AI account plan, keeping its main account as the owner's choice. */
export function forgetPegolottiAiAccountPlan(state: PersistedState): boolean {
  const legacy: LegacySettings = state.settings
  const plan = legacy.pegolottiAiAccountPlan
  if (plan === undefined) {
    return false
  }
  const settings = { ...state.settings }
  const retired: LegacySettings = settings
  delete retired.pegolottiAiAccountPlan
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
