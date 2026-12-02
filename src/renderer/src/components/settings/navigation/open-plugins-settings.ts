import { useAppStore } from '@/store/index'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import type { SettingsNavigationTarget } from './settings-navigation-types'

function navigateToPluginsSettings(intent?: SettingsNavigationTarget['intent']): void {
  if (requestPegolottiNavigation({ destination: 'extensions', toggle: intent === 'toggle' })) {
    return
  }
  const state = useAppStore.getState()
  state.openSettingsTarget({ pane: 'plugins', repoId: null, intent })
  state.openSettingsPage()
}

export function openPluginsSettings(): void {
  navigateToPluginsSettings()
}

export function togglePluginsSettings(): void {
  navigateToPluginsSettings('toggle')
}
