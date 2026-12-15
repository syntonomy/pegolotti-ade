import { describe, expect, it } from 'vitest'
import { getDefaultPersistedState } from '../../../../shared/orca-profiles/constants'
import { forgetPegolottiAiAccountPlan } from './pegolotti-ai-account-plan-cleanup'

function profileWithPlan(primaryCodexAccountId: string | null) {
  const state = getDefaultPersistedState('/home/owner')
  Reflect.set(state.settings, 'pegolottiAiAccountPlan', {
    primaryCodexAccountId,
    backupCodexAccountIds: ['backup'],
    destinationKeys: ['key']
  })
  return state
}

describe('forgetPegolottiAiAccountPlan', () => {
  it('drops the retired backup plan and keeps its main account as the chosen one', () => {
    const state = profileWithPlan('main')
    expect(forgetPegolottiAiAccountPlan(state)).toBe(true)
    expect('pegolottiAiAccountPlan' in state.settings).toBe(false)
    expect(state.settings.pegolottiCodexAccountId).toBe('main')
  })

  it("keeps this computer's sign-in when the plan named it", () => {
    const state = profileWithPlan(null)
    expect(forgetPegolottiAiAccountPlan(state)).toBe(true)
    expect(state.settings.pegolottiCodexAccountId).toBeUndefined()
  })
})
