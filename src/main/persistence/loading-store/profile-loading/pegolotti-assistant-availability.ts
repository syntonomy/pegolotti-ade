import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'
import { usesPegolottiFullAccess } from '../../../../shared/bots/pegolotti-assistant-permissions'

export function restorePegolottiAssistantAvailability(state: PersistedState): boolean {
  let permissionsChanged = false
  state.bots = state.bots?.map((bot) => {
    if (!usesPegolottiFullAccess(bot) || bot.permissionMode === 'full-access') {
      return bot
    }
    permissionsChanged = true
    return { ...bot, permissionMode: 'full-access' }
  })
  const botsWereDisabled = state.settings.botsEnabled === false
  const assistant = state.bots?.find((bot) => bot.pegolottiManagedRole === 'main-assistant')
  if (!botsWereDisabled && !assistant?.paused) {
    return permissionsChanged
  }

  const assistantId = assistant?.id
  if (botsWereDisabled) {
    state.settings = { ...state.settings, botsEnabled: true }
  }
  state.bots = state.bots?.map((bot) => {
    if (bot.id === assistantId) {
      return {
        ...bot,
        paused: false,
        ...(bot.lookAround?.on ? { lookAround: { ...bot.lookAround, on: false } } : {}),
        ...(bot.tidyUp?.on ? { tidyUp: { ...bot.tidyUp, on: false } } : {})
      }
    }
    return botsWereDisabled && !bot.paused ? { ...bot, paused: true } : bot
  })
  if (assistantId) {
    state.automations = state.automations?.map((automation) =>
      automation.executionTargetType === 'local' &&
      automation.bot?.botId === assistantId &&
      automation.enabled
        ? { ...automation, enabled: false }
        : automation
    )
  }
  return true
}
