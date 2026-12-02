import type { Dispatch, RefObject, SetStateAction } from 'react'
import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'
import type { PluginHostListEntry } from '../../../../../shared/plugins/plugin-list-entry'
import { isPluginEnabled } from '../presentation/plugin-status-presentation'
import { applyPluginThemesNow } from './plugin-theme-apply'
import type { usePluginReviewQueue } from './use-plugin-review-queue'

export function pluginInstalledActions({
  plugins,
  mountedRef,
  setBusyPluginKeys,
  clearBusy,
  applyCompletedMutation,
  setPluginListError,
  reloadPluginList,
  review,
  onRemoved,
  t
}: {
  plugins: PluginHostListEntry[]
  mountedRef: RefObject<boolean>
  setBusyPluginKeys: Dispatch<SetStateAction<Set<string>>>
  clearBusy: (pluginKey: string) => void
  applyCompletedMutation: (nextPlugins: PluginHostListEntry[]) => void
  setPluginListError: (cause: unknown) => void
  reloadPluginList: () => Promise<PluginHostListEntry[] | null>
  review: Pick<ReturnType<typeof usePluginReviewQueue>, 'advance' | 'show'>
  onRemoved: () => void
  t: Translate
}) {
  const decideConsent = async (
    pluginKey: string,
    reviewedFingerprint: string,
    decision: 'approve' | 'keep-disabled'
  ): Promise<void> => {
    setBusyPluginKeys((current) => new Set(current).add(pluginKey))
    const firstEnable = !plugins.find((plugin) => plugin.pluginKey === pluginKey)?.needsReconsent
    try {
      const nextPlugins = await window.api.plugins.consent({
        pluginKey,
        reviewedFingerprint,
        decision
      })
      applyCompletedMutation(nextPlugins)
      if (decision === 'approve' && firstEnable) {
        void applyPluginThemesNow(pluginKey).catch(() => false)
      }
      if (mountedRef.current) {
        review.advance(pluginKey, nextPlugins)
      }
    } finally {
      clearBusy(pluginKey)
    }
  }

  const toggleEnabled = async (plugin: PluginHostListEntry): Promise<void> => {
    const nextEnabled = !isPluginEnabled(plugin)
    setBusyPluginKeys((current) => new Set(current).add(plugin.pluginKey))
    try {
      const nextPlugins = await window.api.plugins.setEnabled({
        pluginKey: plugin.pluginKey,
        enabled: nextEnabled
      })
      applyCompletedMutation(nextPlugins)
      const next = nextPlugins.find((entry) => entry.pluginKey === plugin.pluginKey)
      if (nextEnabled && next?.status === 'pending' && mountedRef.current) {
        review.show(plugin.pluginKey)
      } else if (nextEnabled) {
        void applyPluginThemesNow(plugin.pluginKey).catch(() => false)
      }
    } catch (cause) {
      if (mountedRef.current) {
        setPluginListError(cause)
      }
    } finally {
      clearBusy(plugin.pluginKey)
    }
  }

  // Re-enabling resets the supervisor's restart budget.
  const restart = async (pluginKey: string): Promise<void> => {
    setBusyPluginKeys((current) => new Set(current).add(pluginKey))
    try {
      applyCompletedMutation(await window.api.plugins.setEnabled({ pluginKey, enabled: false }))
      applyCompletedMutation(await window.api.plugins.setEnabled({ pluginKey, enabled: true }))
    } catch (cause) {
      if (mountedRef.current) {
        void reloadPluginList()
        toast.error(
          t(
            'auto.components.settings.PluginsSettingsSection.restartFailed',
            "Couldn't restart {{value0}}.",
            { value0: plugins.find((plugin) => plugin.pluginKey === pluginKey)?.name ?? pluginKey }
          )
        )
        console.warn('[plugins] restart failed:', cause)
      }
    } finally {
      clearBusy(pluginKey)
    }
  }

  const remove = async (pluginKey: string): Promise<void> => {
    setBusyPluginKeys((current) => new Set(current).add(pluginKey))
    try {
      applyCompletedMutation(await window.api.plugins.remove({ pluginKey }))
      if (mountedRef.current) {
        onRemoved()
      }
    } catch (cause) {
      if (mountedRef.current) {
        setPluginListError(cause)
      }
    } finally {
      clearBusy(pluginKey)
    }
  }

  return { decideConsent, toggleEnabled, restart, remove }
}
