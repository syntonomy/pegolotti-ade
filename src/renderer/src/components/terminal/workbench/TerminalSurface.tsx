import EditorAutosaveController from '../../editor/autosave/EditorAutosaveController'
import { useAnyBrowserGuestNeedsPaint } from '../../browser-pane/host-guest/retention/browser-guest-paint-retention'
import { TerminalTitlebarTabs } from './TerminalTitlebarTabs'
import { TerminalSplitWorkspaceSurfaces } from './TerminalSplitWorkspaceSurfaces'
import { TerminalLegacyWorkspaceSurface } from './TerminalLegacyWorkspaceSurface'
import { TerminalWorkspaceDialogs } from './TerminalWorkspaceDialogs'
import { WslHostStoppedWorkspaceNotice } from '../../wsl-host-stopped/WslHostStoppedWorkspaceNotice'
import type { TerminalController } from './use-terminal-controller'
import { usePegolottiExpertMode } from '@/app-shell/use-pegolotti-expert-mode'
import { PegolottiAssistantWorkspace } from '@/components/pegolotti/PegolottiAssistantWorkspace'
import { PegolottiAssistantWorkspaceContext } from '@/components/pegolotti/pegolotti-assistant-presentation'
import { useBotForWorkspace } from '../../bots/bot-workspace'
import { PegolottiAiSharingPanel } from '@/components/pegolotti/PegolottiAiSharingPanel'
import { useAppStore } from '@/store'
import { PegolottiAssistantStatusProvider } from '@/components/pegolotti/pegolotti-assistant-status-context'

export function TerminalSurface({
  controller,
  pegolottiConversation = false,
  onClosePegolottiPanel
}: {
  controller: TerminalController
  pegolottiConversation?: boolean
  onClosePegolottiPanel?: () => void
}): React.JSX.Element {
  const { renderedActiveWorktreeId } = controller
  const { isPegolotti, expertMode } = usePegolottiExpertMode()
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const assistant = useBotForWorkspace(
    isPegolotti && pegolottiConversation ? renderedActiveWorktreeId : null
  )
  const guidedConversation = isPegolotti && pegolottiConversation
  const retainBrowserGuestPaint = useAnyBrowserGuestNeedsPaint(!renderedActiveWorktreeId)
  return (
    <PegolottiAssistantStatusProvider
      bot={assistant}
      profileId={isPegolotti ? profileId : null}
      workspaceId={renderedActiveWorktreeId ?? undefined}
    >
      <div
        // The workbench already removes hidden content from flow; only keep this ancestor paintable.
        className={`relative flex flex-col flex-1 min-w-0 min-h-0 overflow-hidden${
          renderedActiveWorktreeId
            ? ''
            : retainBrowserGuestPaint
              ? ' opacity-0 pointer-events-none'
              : ' hidden'
        }`}
        data-rendered-active-worktree-id={renderedActiveWorktreeId ?? undefined}
      >
        <EditorAutosaveController />
        {!guidedConversation && <TerminalTitlebarTabs controller={controller} />}
        {isPegolotti && !guidedConversation && renderedActiveWorktreeId && (
          <PegolottiAiSharingPanel
            key={JSON.stringify([profileId, renderedActiveWorktreeId])}
            showReport
          />
        )}
        <PegolottiAssistantWorkspaceContext.Provider
          value={guidedConversation ? renderedActiveWorktreeId : null}
        >
          <PegolottiAssistantWorkspace
            bot={assistant}
            expertMode={expertMode}
            onClosePanel={onClosePegolottiPanel}
          >
            <TerminalSplitWorkspaceSurfaces controller={controller} />
            <TerminalLegacyWorkspaceSurface controller={controller} />
            <WslHostStoppedWorkspaceNotice worktreeId={renderedActiveWorktreeId} />
          </PegolottiAssistantWorkspace>
        </PegolottiAssistantWorkspaceContext.Provider>
        <TerminalWorkspaceDialogs controller={controller} />
      </div>
    </PegolottiAssistantStatusProvider>
  )
}
