import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { PluginsSettingsSection } from '@/components/plugins/list/PluginsSettingsSection'
import { useAppStore } from '@/store'
import type { PegolottiBusinessRoute } from '../../../../shared/pegolotti-business-modules'
import type { PegolottiCommercialModuleSnapshot } from '@/app-shell/use-pegolotti-commercial-modules'
import { PegolottiPage, PegolottiPageContent } from './PegolottiPageHeader'
import { useTranslate } from '@/i18n/use-translate'

function openShortcutSettings(): void {
  const store = useAppStore.getState()
  store.openSettingsTarget({ pane: 'shortcuts', repoId: null })
  store.openSettingsPage()
}

export function PegolottiExtensions({
  onOpenShortcuts = openShortcutSettings,
  onOpenModule,
  commercial
}: {
  onOpenShortcuts?: () => void
  onOpenModule: (route: PegolottiBusinessRoute) => void
  commercial?: PegolottiCommercialModuleSnapshot
}): React.JSX.Element {
  const t = useTranslate()
  const settings = useAppStore((state) => state.settings)
  const updateSettings = useAppStore((state) => state.updateSettingsOrThrow)

  return (
    <PegolottiPage>
      <PegolottiPageContent>
        {settings ? (
          <PluginsSettingsSection
            mounted
            forceVisible
            settings={settings}
            updateSettings={updateSettings}
            onOpenShortcuts={onOpenShortcuts}
            onOpenModule={onOpenModule}
            commercialSnapshot={commercial}
          />
        ) : (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <LoadingSpinner className="size-4" />{' '}
            {t('pegolotti.extensions.6a7f66dbcb05', 'Loading extensions…')}
          </p>
        )}
      </PegolottiPageContent>
    </PegolottiPage>
  )
}
