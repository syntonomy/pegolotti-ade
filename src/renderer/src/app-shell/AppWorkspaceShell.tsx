import { memo, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { useTranslate } from '@/i18n/use-translate'
import { usePluginViewCaptureStore } from '@/store/plugins/capture/plugin-view-capture'
import { useAppStore } from '@/store'
import { useMediaQuery } from '@/hooks/use-media-query'
import { cn } from '@/lib/class-names'
import { showsFloatingRightSidebarToggle } from '@/components/right-sidebar/visibility/right-sidebar-visibility'
import { NativeChatTechnicalControlsContext } from '@/components/native-chat/native-chat-technical-controls'
import { useAnyBrowserGuestNeedsPaint } from '@/components/browser-pane/host-guest/retention/browser-guest-paint-retention'
import Sidebar from '../components/sidebar/index'
import RightSidebar from '../components/right-sidebar/RightSidebar'
import { RecoverableRenderErrorBoundary } from '../components/error-boundaries/RecoverableRenderErrorBoundary'
import { FloatingTerminalToggleButton } from '../components/floating-terminal/trigger/FloatingTerminalToggleButton'
import { TerminalWorkbenchContainer } from '../components/terminal/workbench/TerminalWorkbenchContainer'
import type { VirtualizedScrollAnchor } from '../lib/list-interaction/virtualized-scrolling/useVirtualizedScrollAnchor'
import { TitlebarLeftControls } from './chrome/TitlebarLeftControls'
import { RightSidebarToggle } from './chrome/RightSidebarToggle'
import { TitlebarMainStrip } from './chrome/TitlebarMainStrip'
import type { AppChromeLayout } from './chrome/use-app-chrome-layout'
import type { FloatingWorkspacePanelState } from '../components/floating-terminal/workspace/use-floating-workspace-panel'
import { PegolottiNavigation } from '@/components/pegolotti/shell/PegolottiNavigation'
import { usePegolottiNavigation } from './use-pegolotti-navigation'
import { usePegolottiExpertMode } from './use-pegolotti-expert-mode'
import { PegolottiNewAgent } from './PegolottiSurfaces'
import { PegolottiWorkspaceViews } from './PegolottiWorkspaceViews'
import {
  PegolottiMainAssistantPanels,
  PegolottiMainAssistantPaneSwitch
} from './PegolottiMainAssistantChrome'
import { AppNativePages } from './AppNativePages'

// Skips the shell render each workspace switch causes; its props only change on toggle.
const MemoFloatingTerminalToggleButton = memo(FloatingTerminalToggleButton)

const Terminal = lazy(() => import('../components/terminal/workbench/Terminal'))

type WorktreeSidebarScrollRefs = {
  scrollOffsetRef: React.MutableRefObject<number>
  scrollAnchorRef: React.MutableRefObject<VirtualizedScrollAnchor>
}

function WorktreeSidebar({
  layout,
  scrollRefs,
  workspaceToolsOnly = false,
  guidedWorkspaces = false
}: {
  layout: AppChromeLayout
  scrollRefs: WorktreeSidebarScrollRefs
  workspaceToolsOnly?: boolean
  guidedWorkspaces?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <RecoverableRenderErrorBoundary
      boundaryId="sidebar.worktrees"
      surface="sidebar"
      resetKey={layout.activeView}
      title={t('auto.App.1468601e7b', 'The workspace list hit an error.')}
      description={
        layout.leftTitlebarChromeLayout.shouldMount
          ? t(
              'auto.App.bdc71dddc9',
              'The active workspace remains open. Retry the list or switch views.'
            )
          : t(
              'auto.App.cba0fafda5',
              'The active page remains open. Retry the list or switch views.'
            )
      }
    >
      <Sidebar
        worktreeScrollOffsetRef={scrollRefs.scrollOffsetRef}
        worktreeScrollAnchorRef={scrollRefs.scrollAnchorRef}
        workspaceToolsOnly={workspaceToolsOnly}
        guidedWorkspaces={guidedWorkspaces}
      />
    </RecoverableRenderErrorBoundary>
  )
}

export function AppWorkspaceShell(props: {
  layout: AppChromeLayout
  floatingWorkspace: FloatingWorkspacePanelState
}): React.JSX.Element {
  const t = useTranslate()
  const { layout: nativeLayout, floatingWorkspace } = props
  const supplierApi = window.api.pegolotti
  const profileId = useAppStore((store) => store.activeOrcaProfileId)
  useEffect(() => {
    if (profileId) {
      void supplierApi?.reportReleaseStartup?.(profileId).catch(() => {})
    }
  }, [supplierApi, profileId])
  const unifiedTitlebar = Boolean(supplierApi)
  const { expertMode } = usePegolottiExpertMode()
  const showWorkspaceTools = !unifiedTitlebar || expertMode
  const navigation = usePegolottiNavigation(unifiedTitlebar, expertMode)
  const { page, navigate, createAgent, businessAssistantOpen, mainAssistantPageOpen } = navigation
  const compactAssistant = useMediaQuery('(max-width: 69rem)')
  const [showAssistantInterface, setShowAssistantInterface] = useState(false)
  const interfaceOnly = mainAssistantPageOpen && compactAssistant && showAssistantInterface
  const principalChatReady = Boolean(navigation.mainAssistantConversation)
  const showWorkbenchTools = showWorkspaceTools && !businessAssistantOpen && !mainAssistantPageOpen
  const guidedWorkspaces = unifiedTitlebar && !expertMode && navigation.workspacePageOpen
  const productPageOpen = Boolean(supplierApi && (page || mainAssistantPageOpen))
  const hideWorkbench = mainAssistantPageOpen
    ? !principalChatReady || interfaceOnly
    : productPageOpen && !businessAssistantOpen
  const keepWorkbenchPaintable = useAnyBrowserGuestNeedsPaint(hideWorkbench)
  const compactChrome =
    unifiedTitlebar &&
    (!showWorkbenchTools || productPageOpen || nativeLayout.activeView !== 'terminal')
  const layout = compactChrome
    ? {
        ...nativeLayout,
        showSidebar: guidedWorkspaces,
        stackedSidebarOpen: false,
        leftTitlebarChromeLayout: {
          ...nativeLayout.leftTitlebarChromeLayout,
          shouldMount: false,
          isFloating: false
        }
      }
    : nativeLayout
  const titlebarLeftControls = (
    <TitlebarLeftControls
      layout={layout}
      unifiedTitlebar={unifiedTitlebar}
      showApplicationMenu={showWorkspaceTools}
      showWorkspaceSearch={showWorkbenchTools}
      showWorkspaceHistory={showWorkbenchTools && !productPageOpen}
    />
  )
  const titlebarMainStrip = (
    <TitlebarMainStrip
      layout={layout}
      retainTabTarget={unifiedTitlebar}
      backgroundWorkspace={productPageOpen || !showWorkbenchTools}
      showFilesToggle={guidedWorkspaces}
    />
  )
  // Keep scroll memory above sidebar view remounts to preserve list position.
  const scrollOffsetRef = useRef(0)
  const scrollAnchorRef = useRef<VirtualizedScrollAnchor>(null)
  const sidebarScrollRefs = { scrollOffsetRef, scrollAnchorRef }
  const { setOpenWithFocus } = floatingWorkspace
  // `orca plugin shot` captures the right sidebar, which the parked launcher floats over.
  const capturingPluginShot = usePluginViewCaptureStore((s) => s.capturing)
  const toggleFloatingWorkspace = useCallback(
    () => setOpenWithFocus((open) => !open),
    [setOpenWithFocus]
  )

  return (
    // Avoid active-worktree reset keys that remount whole surfaces during wake.
    <RecoverableRenderErrorBoundary
      boundaryId="app.workspace-shell"
      surface="workspace-shell"
      resetKey={layout.activeView}
      title={t('auto.App.df1d56bf87', 'The workspace shell hit an error.')}
      description={t(
        'auto.App.8504ddf267',
        'The app is still running. Retry the shell or use the menu to report the crash details.'
      )}
    >
      <div className="flex flex-col flex-1 min-h-0 min-w-0 overflow-hidden">
        {unifiedTitlebar && (
          <div className="titlebar" data-pegolotti-titlebar="">
            {titlebarLeftControls}
            {titlebarMainStrip}
          </div>
        )}
        <div className="flex flex-row flex-1 min-h-0 min-w-0 overflow-hidden">
          {supplierApi && (
            <PegolottiNavigation
              active={
                navigation.settingsPageOpen
                  ? 'settings'
                  : mainAssistantPageOpen
                    ? 'assistant'
                    : (page ??
                      (layout.activeView === 'terminal' ? 'workspaces' : layout.activeView))
              }
              expertMode={expertMode}
              commercialAccess={navigation.commercialAccess}
              onNavigate={navigate}
              onCreateAgent={createAgent}
              onOpenSettings={() => navigate('settings')}
            />
          )}
          <div className="flex flex-row flex-1 min-h-0 min-w-0 overflow-hidden">
            {/* Keep the non-workspace titlebar from spanning the right sidebar. */}
            <div className="flex flex-col flex-1 min-w-0 min-h-0">
              {/* Workspace tab groups reach the top; other pages retain the titlebar. */}
              {!unifiedTitlebar && !layout.leftTitlebarChromeLayout.shouldMount ? (
                <div className="titlebar">
                  <div className="flex items-center shrink-0 mr-2">{titlebarLeftControls}</div>
                  {titlebarMainStrip}
                </div>
              ) : null}
              <div className="flex flex-row flex-1 min-h-0 overflow-hidden">
                {layout.showSidebar ? (
                  !unifiedTitlebar && layout.leftTitlebarChromeLayout.shouldMount ? (
                    /* Remove the collapsed header from flex layout so panes reclaim the left edge. */
                    <div
                      className={`flex min-h-0 flex-col shrink-0${layout.sidebarOpen ? '' : ' relative w-0 overflow-visible'}`}
                    >
                      <div
                        // The floating header covers the center border; restore the seam and size to its own controls.
                        className={`titlebar-left${
                          layout.leftTitlebarChromeLayout.isFloating
                            ? ' titlebar-left-floating absolute top-0 left-0 z-10 w-max border-r border-border'
                            : ''
                        }`}
                        style={{
                          // Why: custom sidebar appearances are scoped to the sidebar root; mirror those vars onto the header in the same left-column panel.
                          ...(layout.sidebarOpen ? layout.leftSidebarStyle : undefined),
                          // Why: size from the wrapper's live width so the header tracks in-flight drag resizes (persisted to Zustand only on mouseup).
                          width: layout.sidebarOpen ? '100%' : undefined
                        }}
                      >
                        {titlebarLeftControls}
                      </div>
                      {/* Keep a shrinkable flex viewport below the fixed header so the sidebar can scroll. */}
                      <div className="flex min-h-0 flex-1">
                        <WorktreeSidebar layout={layout} scrollRefs={sidebarScrollRefs} />
                      </div>
                    </div>
                  ) : (
                    <WorktreeSidebar
                      layout={layout}
                      scrollRefs={sidebarScrollRefs}
                      workspaceToolsOnly={unifiedTitlebar}
                      guidedWorkspaces={guidedWorkspaces}
                    />
                  )
                ) : null}
                <div
                  className="flex flex-col flex-1 min-w-0 min-h-0 overflow-hidden"
                  data-pegolotti-main-assistant={mainAssistantPageOpen ? '' : undefined}
                >
                  {/* Automations/artifacts own their headers; another titlebar would leave an empty stripe. */}
                  {!unifiedTitlebar &&
                  layout.stackedSidebarOpen &&
                  layout.activeView !== 'automations' &&
                  layout.activeView !== 'artifacts' ? (
                    <div className="titlebar">{titlebarMainStrip}</div>
                  ) : null}
                  {mainAssistantPageOpen && compactAssistant && (
                    <PegolottiMainAssistantPaneSwitch
                      showingInterface={showAssistantInterface}
                      onChange={setShowAssistantInterface}
                    />
                  )}
                  <div
                    className={cn(
                      'relative flex min-h-0 min-w-0 flex-1 overflow-hidden',
                      businessAssistantOpen && 'flex-col lg:flex-row'
                    )}
                  >
                    {/* Match the open sidebar header’s alignment to prevent toggle jitter. */}
                    {!unifiedTitlebar && showsFloatingRightSidebarToggle(layout) && (
                      <div
                        className="absolute top-0 z-10 flex items-center h-[36px]"
                        style={
                          {
                            // Why: --window-controls-width keeps the toggle clear of the fixed window-controls overlay (138px on custom chrome, 0px otherwise); no internal spacer — one would cover the pane-actions Ellipsis button with an unclickable div.
                            right: 'var(--window-controls-width)',
                            WebkitAppRegion: 'no-drag'
                          } as React.CSSProperties
                        }
                      >
                        <RightSidebarToggle />
                      </div>
                    )}
                    <div
                      className={
                        hideWorkbench
                          ? keepWorkbenchPaintable
                            ? 'absolute inset-0 flex min-w-0 min-h-0 flex-col opacity-0 pointer-events-none'
                            : 'hidden'
                          : cn(
                              'flex min-h-0 min-w-0 flex-1 flex-col',
                              mainAssistantPageOpen &&
                                !compactAssistant &&
                                'flex-[2] border-r border-border',
                              businessAssistantOpen &&
                                'order-last flex-[1.15] border-t border-border bg-card lg:max-w-2xl lg:flex-[0.7] lg:border-t-0 lg:border-l'
                            )
                      }
                      inert={hideWorkbench}
                      aria-hidden={hideWorkbench}
                      data-pegolotti-main-assistant-conversation={
                        mainAssistantPageOpen ? '' : undefined
                      }
                    >
                      {layout.shouldMountTerminalWorkbench ? (
                        <TerminalWorkbenchContainer
                          isVisible={
                            (!hideWorkbench || (mainAssistantPageOpen && principalChatReady)) &&
                            layout.terminalWorkbenchVisible
                          }
                        >
                          <Suspense fallback={null}>
                            <RecoverableRenderErrorBoundary
                              boundaryId="terminal.workbench"
                              surface="terminal-workbench"
                              resetKey="terminal"
                              title={t(
                                'auto.App.5a9519aef0',
                                'The workspace workbench hit an error.'
                              )}
                              description={t(
                                'auto.App.98d4ea2823',
                                'Terminal, browser, or editor rendering failed in this workspace. Retry to remount it.'
                              )}
                            >
                              <NativeChatTechnicalControlsContext.Provider
                                value={showWorkbenchTools}
                              >
                                <Terminal
                                  pegolottiConversation={
                                    businessAssistantOpen || mainAssistantPageOpen
                                  }
                                  onClosePegolottiPanel={
                                    businessAssistantOpen
                                      ? navigation.closeBusinessAssistant
                                      : undefined
                                  }
                                />
                              </NativeChatTechnicalControlsContext.Provider>
                            </RecoverableRenderErrorBoundary>
                          </Suspense>
                        </TerminalWorkbenchContainer>
                      ) : null}
                      <Suspense fallback={null}>
                        <RecoverableRenderErrorBoundary
                          boundaryId={`page.${layout.activeView}`}
                          surface="page"
                          resetKey={layout.activeView}
                          title={t('auto.App.b7a714db1e', 'This page hit an error.')}
                          description={t(
                            'auto.App.03a14f6b5b',
                            'Retry the page or open another page.'
                          )}
                        >
                          <AppNativePages
                            layout={layout}
                            unifiedTitlebar={unifiedTitlebar}
                            showWorkspaceTools={showWorkspaceTools}
                            guidedWorkspaces={guidedWorkspaces}
                          />
                        </RecoverableRenderErrorBoundary>
                      </Suspense>
                    </div>
                    {supplierApi && mainAssistantPageOpen && (
                      <PegolottiMainAssistantPanels
                        api={supplierApi}
                        navigation={navigation}
                        compact={compactAssistant}
                        interfaceOnly={interfaceOnly}
                      />
                    )}
                    {supplierApi && page && (
                      <PegolottiWorkspaceViews
                        key={profileId}
                        api={supplierApi}
                        page={page}
                        navigation={navigation}
                        expertMode={expertMode}
                      />
                    )}
                    {showWorkbenchTools &&
                    floatingWorkspace.showToggleButton &&
                    !capturingPluginShot ? (
                      <MemoFloatingTerminalToggleButton
                        open={floatingWorkspace.open}
                        onToggle={toggleFloatingWorkspace}
                      />
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
            {/* Retain the shell for stable layout while heavy panels disconnect; tasks can unmount it. */}
            {((showWorkbenchTools && layout.showRightSidebarControls) || guidedWorkspaces) &&
            !productPageOpen ? (
              <RecoverableRenderErrorBoundary
                boundaryId="right-sidebar"
                surface="right-sidebar"
                resetKey={
                  layout.rightSidebarTab === 'explorer'
                    ? `${layout.rightSidebarTab}:${layout.rightSidebarExplorerView}`
                    : layout.rightSidebarTab
                }
                title={t('auto.App.ed6b168d00', 'The right sidebar hit an error.')}
                description={t(
                  'auto.App.8d1e160ed1',
                  'Retry the sidebar or switch tabs to reload this surface.'
                )}
              >
                <RightSidebar filesOnly={guidedWorkspaces} />
              </RecoverableRenderErrorBoundary>
            ) : null}
          </div>
        </div>
        {supplierApi && <PegolottiNewAgent navigation={navigation} expertMode={expertMode} />}
      </div>
    </RecoverableRenderErrorBoundary>
  )
}
