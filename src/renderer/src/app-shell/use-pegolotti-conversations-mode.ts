import { useCallback } from 'react'
import { useAppStore } from '@/store'

export function usePegolottiConversationsMode(): {
  conversations: boolean
  setConversations: (enabled: boolean) => Promise<void>
} {
  const isPegolotti = Boolean(window.api?.pegolotti)
  const stored = useAppStore((state) => state.settings?.pegolottiConversations === true)
  const updateSettings = useAppStore((state) => state.updateSettingsOrThrow)
  const setConversations = useCallback(
    async (enabled: boolean) => {
      if (isPegolotti) {
        await updateSettings({ pegolottiConversations: enabled })
      }
    },
    [isPegolotti, updateSettings]
  )
  return { conversations: isPegolotti && stored, setConversations }
}
