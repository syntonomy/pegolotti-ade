import { isPluginAutoUpdateOn } from '../../../../../shared/plugins/catalog/plugin-update-policy'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import type { PluginHostInstallSource } from '../../../../../preload/api/plugins/plugin-host-api'
import type { PluginHostListEntry } from '../../../../../shared/plugins/plugin-list-entry'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import type { PegolottiBusinessRoute } from '../../../../../shared/pegolotti-business-modules'
import { PEGOLOTTI_COMMERCIAL_PLUGIN_KEYS } from '../../../../../shared/pegolotti-commercial-extensions'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { PluginRemoveDialog } from '../dialogs/PluginRemoveDialog'
import { sourceInstallTrustPrompt } from '../presentation/plugin-install-trust'
import { usePluginInstallTrust } from '../state/use-plugin-install-trust'
import { PluginSettingsDialogs } from './PluginSettingsDialogs'
import { PegolottiCommercialModules } from './PegolottiCommercialModules'
import {
  usePegolottiCommercialModules,
  type PegolottiCommercialModuleSnapshot
} from '@/app-shell/use-pegolotti-commercial-modules'
import { PluginCatalogModeButton, PluginsHeaderActions } from './PluginSettingsMenu'
import { PluginSettingsOverview } from './PluginSettingsOverview'
import { PluginsAlphaNotice } from './PluginsAlphaNotice'
import { PluginsSectionDescription } from './PluginsSectionDescription'
import { getPluginsSectionPresentation } from '../../settings/plugins/plugins-search'
import { SettingsSection } from '../../settings/section-layout/SettingsSection'
import { usePluginLogs } from '../state/use-plugin-logs'
import { usePluginMarketplaceLifecycle } from '../state/use-plugin-marketplace-lifecycle'
import { usePluginPageNavigation } from '../state/use-plugin-page-navigation'
import { usePluginReviewQueue } from '../state/use-plugin-review-queue'
import { usePluginSettingsWrites } from '../state/use-plugin-settings-writes'
import { pluginInstalledActions } from '../state/plugin-installed-actions'
import { isPegolottiGuided } from '@/app-shell/use-pegolotti-expert-mode'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'

const commercialKeys: ReadonlySet<string> = new Set(Object.values(PEGOLOTTI_COMMERCIAL_PLUGIN_KEYS))

type PluginsSettingsSectionProps = {
  mounted: boolean
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => Promise<void>
  forceVisible?: boolean
  onOpenShortcuts?: () => void
  onOpenModule?: (route: PegolottiBusinessRoute) => void
  commercialSnapshot?: PegolottiCommercialModuleSnapshot
}

export function PluginsSettingsSection({
  mounted,
  settings,
  updateSettings,
  forceVisible,
  onOpenShortcuts,
  onOpenModule,
  commercialSnapshot
}: PluginsSettingsSectionProps): React.JSX.Element {
  const t = useTranslate()
  const isPegolotti = Boolean(window.api?.pegolotti)
  const expertMode = isPegolotti && !isPegolottiGuided(settings)
  const [showTechnical, setShowTechnical] = useState(false)
  const guided = isPegolotti && (!expertMode || !showTechnical)
  const ownCommercial = usePegolottiCommercialModules(
    mounted && isPegolotti && !onOpenModule && settings.pluginSystemEnabled === true
  )
  const commercial = onOpenModule ? commercialSnapshot : ownCommercial
  const confirmTrust = usePluginInstallTrust(mounted)
  const [plugins, setPlugins] = useState<PluginHostListEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [installKind, setInstallKind] = useState<'local-path' | 'git' | null>(null)
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const [developmentOpen, setDevelopmentOpen] = useState(false)
  const [settingsMenuOpen, setSettingsMenuOpen] = useState(false)
  const [removePluginId, setRemovePluginId] = useState<string | null>(null)
  const [busyPluginKeys, setBusyPluginKeys] = useState<Set<string>>(() => new Set())
  const mountedRef = useRef(false)
  const listRequestRef = useRef(0)
  const review = usePluginReviewQueue()
  const page = usePluginPageNavigation(review.navigate)
  const clearReviews = review.clear
  const installedKeysRef = useRef<ReadonlySet<string>>(new Set())
  const openPage = page.open
  // Why: review happens on the plugin's own page, where the consent sits above its one button.
  useEffect(() => {
    if (review.reviewKey) {
      openPage(review.reviewKey, { replace: review.replacePage })
    }
  }, [review.reviewKey, review.replacePage, openPage])

  const applyPluginList = (nextPlugins: PluginHostListEntry[]): void => {
    const installedPluginKeys = new Set(nextPlugins.map((plugin) => plugin.pluginKey))
    // Why: a plugin removed while its page is open closes the page, so a reinstall starts fresh.
    for (const pluginKey of installedKeysRef.current) {
      if (!installedPluginKeys.has(pluginKey)) {
        page.leave(pluginKey)
      }
    }
    installedKeysRef.current = installedPluginKeys
    setPlugins(nextPlugins)
    setError(null)
    // Why: accepted discovery results own installed-plugin identity and invalidate stale UI state.
    review.prune(installedPluginKeys)
    setRemovePluginId((current) => (current && installedPluginKeys.has(current) ? current : null))
    setBusyPluginKeys(
      (current) => new Set([...current].filter((pluginKey) => installedPluginKeys.has(pluginKey)))
    )
  }

  const setPluginListError = (cause: unknown): void => {
    console.warn('[plugins] settings action failed:', cause)
    setError(
      t('auto.components.settings.PluginsSettingsSection.loadFailed', 'Could not load plugins.')
    )
  }

  const loadPluginList = async (
    request: Promise<PluginHostListEntry[]>
  ): Promise<PluginHostListEntry[] | null> => {
    const requestId = ++listRequestRef.current
    try {
      const nextPlugins = await request
      if (!mountedRef.current || requestId !== listRequestRef.current) {
        return null
      }
      applyPluginList(nextPlugins)
      return nextPlugins
    } catch (cause) {
      if (mountedRef.current && requestId === listRequestRef.current) {
        setPluginListError(cause)
      }
      return null
    }
  }

  const loadPluginListForSubscription = useEffectEvent(async (): Promise<void> => {
    await loadPluginList(window.api.plugins.list())
    if (mountedRef.current) {
      setLoading(false)
    }
  })

  const clearBusy = (pluginKey: string): void => {
    if (mountedRef.current) {
      setBusyPluginKeys((current) => new Set([...current].filter((key) => key !== pluginKey)))
    }
  }

  const applyCompletedMutation = (nextPlugins: PluginHostListEntry[]): void => {
    if (!mountedRef.current) {
      return
    }
    // Completed mutations supersede older action starts and in-flight passive refreshes.
    listRequestRef.current += 1
    applyPluginList(nextPlugins)
  }

  const {
    devPathsBusy,
    settingsError,
    reset: resetSettingsWrites,
    toggleSuggestions,
    toggleAutoUpdate,
    updateDevPaths
  } = usePluginSettingsWrites({
    settings,
    updateSettings,
    mountedRef,
    rediscover: () => loadPluginList(window.api.plugins.refresh())
  })

  useEffect(() => {
    mountedRef.current = mounted
    if (!mounted) {
      // Reset hidden lazy panes so reopening cannot revive dialogs or unresolved async state.
      setPlugins([])
      setLoading(true)
      setError(null)
      setInstallKind(null)
      clearReviews()
      setRemovePluginId(null)
      setBusyPluginKeys(new Set())
      resetSettingsWrites()
      setShowTechnical(false)
    }
    return () => {
      mountedRef.current = false
      listRequestRef.current += 1
    }
  }, [mounted, clearReviews, resetSettingsWrites])

  useEffect(() => {
    if (!mounted) {
      return
    }
    setLoading(true)
    void loadPluginListForSubscription()
    const unsubscribe = window.api.plugins.onChanged(() => {
      void loadPluginListForSubscription()
    })
    return () => {
      listRequestRef.current += 1
      unsubscribe()
    }
  }, [mounted, settings.pluginSystemEnabled])

  const marketplaceLifecycle = usePluginMarketplaceLifecycle({
    mounted,
    mountedRef,
    plugins,
    applyCompletedMutation,
    setPluginListError,
    openReviews: review.enqueue,
    setBusyPluginKeys
  })
  const pluginLogs = usePluginLogs(mounted, mountedRef, plugins)

  const sectionPresentation = getPluginsSectionPresentation(t, isPegolotti, guided)

  if (!mounted) {
    return <SettingsSection id="plugins" {...sectionPresentation} />
  }

  const removePlugin = plugins.find((plugin) => plugin.pluginKey === removePluginId) ?? null

  const install = async (source: PluginHostInstallSource): Promise<void> => {
    if (!(await confirmTrust(sourceInstallTrustPrompt(source)))) {
      return
    }
    const result = await window.api.plugins.install(source)
    if (!result.ok) {
      throw new Error(result.error)
    }
    // Why: installation is not consent; select by id and wait for the authoritative list.
    setInstallKind(null)
    review.show(result.pluginKey)
    await loadPluginList(window.api.plugins.refresh())
  }

  const installedActions = () =>
    pluginInstalledActions({
      plugins,
      mountedRef,
      setBusyPluginKeys,
      clearBusy,
      applyCompletedMutation,
      setPluginListError,
      reloadPluginList: () => loadPluginList(window.api.plugins.list()),
      review,
      onRemoved: () => setRemovePluginId(null),
      t
    })

  const refresh = async (): Promise<void> => {
    await loadPluginList(window.api.plugins.refresh())
  }

  const featureEnabled = settings.pluginSystemEnabled
  const verified = commercial?.modules.filter(
    ({ status }) => status === 'pending' || status === 'disabled' || status === 'active'
  )
  const isVerifiedCommercialPackage = (plugin: PluginHostListEntry | null): boolean =>
    Boolean(
      plugin?.consentFingerprint &&
      verified?.some(
        (entry) =>
          entry.pluginKey === plugin.pluginKey &&
          entry.verifiedFingerprint === plugin.consentFingerprint
      )
    )
  const commercialPlugins = plugins.filter(isVerifiedCommercialPackage)
  const visiblePlugins = guided
    ? commercialPlugins
    : isPegolotti
      ? plugins.filter(({ pluginKey }) => !commercialKeys.has(pluginKey))
      : plugins
  const showingPlugin =
    featureEnabled &&
    page.openKey !== null &&
    (!guided || commercialPlugins.some(({ pluginKey }) => pluginKey === page.openKey))
  const catalogAction = expertMode && (
    <PluginCatalogModeButton technical={showTechnical} onToggle={setShowTechnical} />
  )
  return (
    <SettingsSection
      id="plugins"
      {...sectionPresentation}
      forceVisible={forceVisible}
      description={
        guided ? (
          sectionPresentation.description
        ) : (
          <PluginsSectionDescription text={sectionPresentation.description} />
        )
      }
      hideHeader={showingPlugin}
      bodyClassName="gap-6"
      headerAction={
        guided ? (
          catalogAction
        ) : (
          <PluginsHeaderActions
            catalogAction={catalogAction}
            featureEnabled={featureEnabled}
            suggestionsEnabled={settings.pluginFileTypeSuggestions !== false}
            onToggleSuggestions={() => void toggleSuggestions()}
            autoUpdateEnabled={isPluginAutoUpdateOn(settings)}
            onToggleAutoUpdate={() => void toggleAutoUpdate()}
            open={settingsMenuOpen}
            onOpenChange={setSettingsMenuOpen}
            onAdd={setInstallKind}
            onSources={() => setSourcesOpen(true)}
            onDevelopment={() => setDevelopmentOpen(true)}
          />
        )
      }
    >
      {guided || showingPlugin ? null : <PluginsAlphaNotice />}
      {guided &&
        featureEnabled &&
        !showingPlugin &&
        (commercial ? (
          <>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <PegolottiCommercialModules
              modules={commercial.modules}
              failed={commercial.failed}
              busyPluginKeys={busyPluginKeys}
              manageable={new Set(commercialPlugins.map(({ pluginKey }) => pluginKey))}
              removable={
                new Set(
                  plugins
                    .filter(({ isDev, bundled }) => !isDev && !bundled)
                    .map(({ pluginKey }) => pluginKey)
                )
              }
              onOpenModule={onOpenModule}
              onReview={review.show}
              onToggle={(pluginKey) => {
                const plugin = commercialPlugins.find((entry) => entry.pluginKey === pluginKey)
                if (plugin) {
                  void installedActions().toggleEnabled(plugin)
                }
              }}
              onRemove={setRemovePluginId}
              onInstalled={async (pluginKey) => {
                await loadPluginList(window.api.plugins.list())
                if (mountedRef.current) {
                  review.show(pluginKey)
                }
              }}
            />
          </>
        ) : (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoadingSpinner className="size-4" />{' '}
            {t('pegolotti.settings.5883a5532828', 'Loading extensions…')}
          </p>
        ))}
      {(!guided || !featureEnabled || showingPlugin) && (
        <PluginSettingsOverview
          guided={guided}
          featureEnabled={featureEnabled}
          settingsError={settingsError}
          loading={loading}
          error={error}
          plugins={visiblePlugins}
          isVerifiedCommercialPackage={isVerifiedCommercialPackage}
          busyPluginKeys={busyPluginKeys}
          onConsent={(...args) => installedActions().decideConsent(...args)}
          handlers={{
            onReview: review.show,
            onToggleEnabled: (pluginKey) => {
              const plugin = plugins.find((entry) => entry.pluginKey === pluginKey)
              if (plugin) {
                void installedActions().toggleEnabled(plugin)
              }
            },
            onRestart: (pluginKey) => void installedActions().restart(pluginKey),
            onRollbackRequest: marketplaceLifecycle.requestRollback,
            onRemoveRequest: setRemovePluginId
          }}
          onRefresh={refresh}
          onMarketplaceInstalled={marketplaceLifecycle.reloadAfterMutation}
          logsByPlugin={pluginLogs.logsByPlugin}
          onShowLogs={pluginLogs.showLogs}
          sourcesOpen={sourcesOpen}
          setSourcesOpen={setSourcesOpen}
          page={page}
          onOpenShortcuts={
            onOpenShortcuts ??
            (() => useAppStore.getState().openSettingsTarget({ pane: 'shortcuts', repoId: null }))
          }
        />
      )}
      <PluginRemoveDialog
        plugin={removePlugin}
        busy={Boolean(removePlugin && busyPluginKeys.has(removePlugin.pluginKey))}
        onCancel={() => setRemovePluginId(null)}
        onConfirm={(pluginKey) => void installedActions().remove(pluginKey)}
      />
      {!guided && (
        <PluginSettingsDialogs
          installKind={installKind}
          onInstall={install}
          closeInstall={() => setInstallKind(null)}
          development={{
            open: developmentOpen,
            onOpenChange: setDevelopmentOpen,
            paths: settings.devPluginPaths,
            busy: devPathsBusy,
            onChange: updateDevPaths
          }}
          marketplace={marketplaceLifecycle}
          busyPluginKeys={busyPluginKeys}
        />
      )}
    </SettingsSection>
  )
}
