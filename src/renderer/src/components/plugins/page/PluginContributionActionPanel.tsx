import type { PluginHostPanel } from '../../../../../shared/plugins/plugin-list-entry'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import { Button } from '../../ui/button'
import { pluginPanelUnavailableReason } from './plugin-contribution-action-availability'

export function openPluginPanelFromSettings(panel: Pick<PluginHostPanel, 'tabKey'>): string | null {
  const state = useAppStore.getState()
  // Why re-check: the store may have moved on since this rendered.
  const unavailableReason = pluginPanelUnavailableReason(state)
  if (unavailableReason) {
    return unavailableReason
  }
  state.closeSettingsPage()
  state.setRightSidebarTab(panel.tabKey)
  state.setRightSidebarOpen(true)
  return null
}

export function PluginContributionActionPanel({
  panel
}: {
  panel: PluginHostPanel
}): React.JSX.Element {
  const t = useTranslate()
  const unavailableReason = useAppStore(pluginPanelUnavailableReason)
  return (
    <span className="flex items-center gap-2">
      {unavailableReason ? (
        <span className="text-xs text-muted-foreground">{unavailableReason}</span>
      ) : null}
      <Button
        variant="outline"
        size="xs"
        disabled={unavailableReason !== null}
        aria-label={t(
          'auto.components.settings.PluginContributionActionPanel.openName',
          'Open panel: {{value0}}',
          { value0: panel.title }
        )}
        onClick={() => openPluginPanelFromSettings(panel)}
      >
        {t('auto.components.settings.PluginContributionActionPanel.open', 'Open panel')}
      </Button>
    </span>
  )
}
