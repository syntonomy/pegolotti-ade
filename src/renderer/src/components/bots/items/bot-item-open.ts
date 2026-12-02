// Opening an item from outside the panel (a chat's item chip): that bot's Items tab shows it. The ask
// names its bot and is taken once, by that bot's panel, however often panels remount.
import { useEffect, useSyncExternalStore } from 'react'
import { botRefKey, type BotRef } from '@/lib/bot-hosts'
import { useAppStore } from '@/store'

type Request = { bot: string; uid: string; profileId: string | null }

let request: Request | null = null
let stopWatchingProfile: (() => void) | null = null
const listeners = new Set<() => void>()

function announce(): void {
  listeners.forEach((listener) => listener())
}

export function openBotItem(bot: BotRef, uid: string): void {
  const state = useAppStore.getState()
  stopWatchingProfile?.()
  request = { bot: botRefKey(bot), uid, profileId: state.activeOrcaProfileId }
  stopWatchingProfile = useAppStore.subscribe((next, previous) => {
    if (next.activeOrcaProfileId !== previous.activeOrcaProfileId) {
      clearRequest()
    }
  })
  state.setRightSidebarTab('bot-activity')
  state.setRightSidebarOpen(true)
  announce()
}

function clearRequest(): void {
  request = null
  stopWatchingProfile?.()
  stopWatchingProfile = null
  announce()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function usePendingBotItem(bot: BotRef): Request | null {
  const key = botRefKey(bot)
  return useSyncExternalStore(subscribe, () =>
    request?.bot === key && request.profileId === useAppStore.getState().activeOrcaProfileId
      ? request
      : null
  )
}

export function useHasBotItemOpenRequest(bot: BotRef): boolean {
  return usePendingBotItem(bot) !== null
}

/** Takes the ask for an item of `bot`, once, and hands its uid to `open`. */
export function useBotItemOpenRequest(bot: BotRef, open: (uid: string) => void): void {
  const pending = usePendingBotItem(bot)
  useEffect(() => {
    if (pending && request === pending) {
      clearRequest()
      open(pending.uid)
    }
  }, [pending, open])
}
