import { useCallback } from 'react'
import { useAppStore } from '@/store'

export function isPegolottiGuided(settings: { pegolottiExpertMode?: boolean } | null): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.api?.pegolotti) &&
    settings?.pegolottiExpertMode !== true
  )
}

export function readPegolottiWorkspaceToolsEnabled(): boolean {
  return !isPegolottiGuided(useAppStore.getState().settings)
}

export function usePegolottiExpertMode(): {
  isPegolotti: boolean
  expertMode: boolean
  setExpertMode: (enabled: boolean) => Promise<void>
} {
  const isPegolotti = Boolean(window.api?.pegolotti)
  const storedExpertMode = useAppStore((state) => state.settings?.pegolottiExpertMode === true)
  const updateSettings = useAppStore((state) => state.updateSettingsOrThrow)
  const setExpertMode = useCallback(
    async (enabled: boolean) => {
      if (isPegolotti) {
        await updateSettings({ pegolottiExpertMode: enabled })
      }
    },
    [isPegolotti, updateSettings]
  )
  return { isPegolotti, expertMode: isPegolotti && storedExpertMode, setExpertMode }
}
