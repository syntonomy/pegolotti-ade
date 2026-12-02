import type { PersistedState } from '../../../../shared/orca-profiles/persisted-state-types'

export function restorePegolottiAssistantAvailability(state: PersistedState): boolean {
  const botsWereDisabled = state.settings.botsEnabled === false
  const assistant = state.bots?.find((bot) => bot.pegolottiManagedRole === 'main-assistant')
  if (!botsWereDisabled && !assistant?.paused) {
    return false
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
