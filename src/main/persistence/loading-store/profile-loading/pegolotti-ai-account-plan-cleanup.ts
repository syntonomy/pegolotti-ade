import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'

const LEGACY_PLAN_KEY = 'pegolottiAiAccountPlan'

/** Drops the retired backup AI account plan, keeping its main account as the owner's choice. */
export function forgetPegolottiAiAccountPlan(state: PersistedState): boolean {
  const plan: unknown = Reflect.get(state.settings, LEGACY_PLAN_KEY)
  if (plan === undefined) {
    return false
  }
  const settings = { ...state.settings }
  Reflect.deleteProperty(settings, LEGACY_PLAN_KEY)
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
