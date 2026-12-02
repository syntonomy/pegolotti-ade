import type { ComponentProps } from 'react'
import type { usePluginMarketplaceLifecycle } from '../state/use-plugin-marketplace-lifecycle'
import { PluginDevelopmentDialog } from '../dialogs/PluginDevelopmentDialog'
import { PluginInstallDialog } from '../dialogs/PluginInstallDialog'
import { PluginRollbackDialog } from '../dialogs/PluginRollbackDialog'

type InstallProps = ComponentProps<typeof PluginInstallDialog>
type DevelopmentProps = ComponentProps<typeof PluginDevelopmentDialog>

export function PluginSettingsDialogs({
  installKind,
  onInstall,
  closeInstall,
  development,
  marketplace,
  busyPluginKeys
}: {
  installKind: InstallProps['initialKind'] | null
  onInstall: InstallProps['onInstall']
  closeInstall: () => void
  development: DevelopmentProps
  marketplace: ReturnType<typeof usePluginMarketplaceLifecycle>
  busyPluginKeys: ReadonlySet<string>
}): React.JSX.Element {
  const { rollbackPlugin } = marketplace
  return (
    <>
      <PluginInstallDialog
        key={installKind ?? 'closed'}
        open={installKind !== null}
        initialKind={installKind ?? 'local-path'}
        onOpenChange={(open) => {
          if (!open) {
            closeInstall()
          }
        }}
        onInstall={onInstall}
      />
      <PluginDevelopmentDialog {...development} />
      <PluginRollbackDialog
        plugin={rollbackPlugin}
        busy={Boolean(rollbackPlugin && busyPluginKeys.has(rollbackPlugin.pluginKey))}
        error={marketplace.rollbackError}
        onCancel={marketplace.cancelRollback}
        onConfirm={(pluginKey) => void marketplace.confirmRollback(pluginKey)}
      />
    </>
  )
}
