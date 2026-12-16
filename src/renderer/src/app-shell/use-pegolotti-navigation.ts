import { useCallback, useEffect, useState } from 'react'
import type { PegolottiRoute } from '@/components/pegolotti/shell/PegolottiNavigation'
import { readBotsEnabled } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import {
  commercialAccessFromSnapshot,
  usePegolottiCommercialRoute,
  usePegolottiCommercialModules,
  type PegolottiCommercialAccess
} from './use-pegolotti-commercial-modules'
import { useGuidedPegolottiWorkspaces } from './use-guided-pegolotti-workspaces'
import { isProductPage, type PegolottiVisibleRoute } from './pegolotti-navigation-intent'
import { bindPegolottiNavigationRequests } from './pegolotti-navigation-request-routing'
import { bindPegolottiNativeRoute } from './pegolotti-native-route'
import { usePegolottiMainAssistantRoute } from './use-pegolotti-main-assistant-route'
import { usePegolottiContextualAssistant } from './use-pegolotti-contextual-assistant'

export function usePegolottiNavigation(
  enabled: boolean,
  expertMode: boolean,
  access?: PegolottiCommercialAccess,
  conversations = false
) {
  const commercialModules = usePegolottiCommercialModules(enabled && access === undefined)
  const commercialAccess = access ?? commercialAccessFromSnapshot(commercialModules)
  const [visibleRoute, setVisibleRoute] = useState<PegolottiVisibleRoute>({
    surface: enabled ? 'assistant' : 'native',
    extensionsOrigin: null
  })
  const [createAgentOpen, setCreateAgentOpen] = useState(false)
  const mainAssistantPageOpen = enabled && visibleRoute.surface === 'assistant'

  const {
    selectMainAssistant,
    revealActiveMainAssistant,
    showAssistantWorkArea,
    setAssistantWorldOpen,
    ...mainAssistant
  } = usePegolottiMainAssistantRoute(
    mainAssistantPageOpen,
    setVisibleRoute,
    commercialAccess,
    conversations
  )

  const surface = usePegolottiCommercialRoute(
    visibleRoute.surface,
    setVisibleRoute,
    commercialAccess
  )
  const contextualAssistant = usePegolottiContextualAssistant(
    visibleRoute.assistantDock,
    isProductPage(surface),
    setVisibleRoute,
    revealActiveMainAssistant
  )
  const { openBusinessAssistant } = contextualAssistant

  const showBusinessPage = useCallback((route: PegolottiVisibleRoute): void => {
    setVisibleRoute((current) => ({
      ...route,
      assistantDock:
        current.surface === route.surface &&
        (route.surface !== 'suppliers' ||
          current.supplierFocus?.supplierId === route.supplierFocus?.supplierId)
          ? current.assistantDock
          : undefined
    }))
  }, [])

  const showRequestedBusinessPage = useCallback(
    (route: PegolottiVisibleRoute): void => {
      if (mainAssistantPageOpen && isProductPage(route.surface)) {
        showAssistantWorkArea(route)
      } else {
        showBusinessPage(route)
      }
    },
    [mainAssistantPageOpen, showAssistantWorkArea, showBusinessPage]
  )

  const setWorldOpen = useCallback(
    (worldOpen: boolean): void => {
      if (mainAssistantPageOpen) {
        setAssistantWorldOpen(worldOpen)
        return
      }
      setVisibleRoute((current) =>
        isProductPage(current.surface)
          ? { ...current, worldOpen }
          : { surface: 'store', extensionsOrigin: null, worldOpen }
      )
    },
    [mainAssistantPageOpen, setAssistantWorldOpen]
  )

  const showExtensions = useCallback((toggle = false): void => {
    setVisibleRoute((current) => {
      if (current.surface !== 'extensions') {
        return {
          surface: 'extensions',
          extensionsOrigin: current.surface
        }
      }
      return toggle
        ? {
            surface: current.extensionsOrigin ?? 'suppliers',
            extensionsOrigin: null
          }
        : current
    })
  }, [])

  const revealNativeView = useCallback((): void => {
    setVisibleRoute((current) =>
      current.surface === 'native' ? current : { surface: 'native', extensionsOrigin: null }
    )
  }, [])

  const openWorkspaces = useCallback((): void => {
    const store = useAppStore.getState()
    store.setActiveView('terminal')
    store.setSidebarBody('workspaces')
    setVisibleRoute({ surface: 'workspaces', extensionsOrigin: null })
  }, [])

  const native = useAppStore((state) => (enabled ? state.activeView : null))
  const workspacePageOpen = visibleRoute.surface === 'workspaces' && native === 'terminal'
  useGuidedPegolottiWorkspaces(enabled && !expertMode && workspacePageOpen)

  const showSettings = useCallback((): void => {
    setVisibleRoute((current) =>
      current.surface === 'settings'
        ? current
        : {
            ...current,
            surface: 'settings',
            settingsOrigin: current.surface
          }
    )
  }, [])

  const openSettings = useCallback((): void => {
    useAppStore.getState().openSettingsPage()
    showSettings()
  }, [showSettings])

  const openFromSettings = useCallback((destination: 'mobile' | 'automations'): void => {
    const store = useAppStore.getState()
    if (store.activeView === 'settings') {
      store.closeSettingsPage()
    }
    if (destination === 'automations') {
      store.openAutomationsPage()
      setVisibleRoute({ surface: 'automations', extensionsOrigin: null })
      return
    }
    setVisibleRoute((current) => ({
      surface: 'connections',
      extensionsOrigin: null,
      mobileFocusRequest: (current.mobileFocusRequest ?? 0) + 1
    }))
  }, [])

  useEffect(() => {
    if (!enabled || expertMode) {
      return
    }
    setCreateAgentOpen(false)
    setVisibleRoute((current) => {
      if (current.surface === 'native') {
        return { surface: 'assistant', extensionsOrigin: null }
      }
      return current.extensionsOrigin === 'native'
        ? { ...current, extensionsOrigin: 'store' }
        : current
    })
  }, [enabled, expertMode])

  useEffect(() => {
    if (!enabled) {
      return
    }
    const unsubscribe = bindPegolottiNativeRoute(expertMode, showSettings, setVisibleRoute)
    const unbindNavigation = bindPegolottiNavigationRequests({
      openAssistant: selectMainAssistant,
      openFromSettings,
      openSettings,
      openWorkspaces,
      openBusinessAssistant,
      setVisibleRoute: showRequestedBusinessPage,
      showExtensions
    })
    return () => {
      unbindNavigation()
      unsubscribe()
    }
  }, [
    enabled,
    expertMode,
    selectMainAssistant,
    openFromSettings,
    openSettings,
    openWorkspaces,
    openBusinessAssistant,
    showRequestedBusinessPage,
    showExtensions,
    showSettings
  ])

  const openConnectionsSettings = (pane: 'plugins' | 'bots' | 'shortcuts' | 'accounts'): void => {
    if (expertMode || pane === 'accounts') {
      useAppStore.getState().openSettingsTarget({
        pane,
        repoId: null,
        ...(pane === 'accounts' ? { sectionId: 'accounts-codex' } : {})
      })
    }
    openSettings()
  }

  const navigate = (route: PegolottiRoute): void => {
    if (route === 'automations' || route === 'mobile') {
      openFromSettings(route)
      return
    }
    const productActions: Partial<Record<PegolottiRoute, () => void>> = {
      assistant: selectMainAssistant,
      workspaces: openWorkspaces,
      settings: openSettings,
      extensions: showExtensions
    }
    const openProductAction = productActions[route]
    if (openProductAction) {
      openProductAction()
    } else if (isProductPage(route)) {
      showBusinessPage({ surface: route, extensionsOrigin: null })
    } else if (expertMode) {
      const store = useAppStore.getState()
      const nativeActions: typeof productActions = {
        tasks: store.openTaskPage,
        skills: store.openSkillsPage,
        artifacts: store.openArtifactsPage,
        activity: store.openActivityPage,
        space: store.openSpacePage
      }
      revealNativeView()
      nativeActions[route]?.()
    }
  }

  const createAgent = (): void => {
    if (expertMode && !readBotsEnabled()) {
      return openConnectionsSettings('bots')
    }
    setCreateAgentOpen(true)
  }

  const settingsPageOpen = surface === 'settings' && native === 'settings'
  const page = isProductPage(surface)
    ? surface
    : mainAssistantPageOpen ||
        workspacePageOpen ||
        settingsPageOpen ||
        (surface === 'automations' && native === 'automations') ||
        (surface === 'native' && (!enabled || expertMode))
      ? null
      : 'store'

  return {
    page,
    mainAssistantPageOpen,
    ...mainAssistant,
    worldOpen: Boolean(page && visibleRoute.worldOpen),
    setWorldOpen,
    ...contextualAssistant,
    workspacePageOpen,
    commercialAccess,
    commercialModules,
    mobileFocusRequest: visibleRoute.mobileFocusRequest,
    supplierImportsRequest: visibleRoute.supplierImportsRequest,
    supplierFocus: visibleRoute.supplierFocus,
    screenFilters: visibleRoute.screenFilters,
    logSupplier: visibleRoute.logSupplier,
    incidentWork: visibleRoute.incidentWork,
    storeFocus: visibleRoute.storeFocus,
    basketReceipt: visibleRoute.basketReceipt,
    basketDraftChange: visibleRoute.basketDraftChange,
    stockFocus: visibleRoute.stockFocus,
    treasuryProposal: visibleRoute.treasuryProposal,
    recipeFocus: visibleRoute.recipeFocus,
    discoveryFocus: visibleRoute.discoveryFocus,
    settingsPageOpen,
    navigate,
    createAgent,
    createAgentOpen,
    setCreateAgentOpen,
    openConnectionsSettings
  }
}
