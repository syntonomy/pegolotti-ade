import { Suspense } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { useAppStore } from '@/store/index'
import { useBotShareReceiveRequest } from '@/components/bots/sharing/bot-share-receive-open'
import { useHandToBotRequest } from '@/components/bots/hand-to-bot/hand-to-bot-open'
import { pendingCreationOpensNativeChat } from '@/lib/workspace/creation/pending-worktree-creation'
import type { AppChromeLayout } from './chrome/use-app-chrome-layout'

const Landing = lazy(() => import('../components/onboarding/landing/Landing'))
const WorktreeCreationPanel = lazy(
  () => import('../components/worktree-creation/WorktreeCreationPanel')
)
const PendingNativeChatCreation = lazy(
  () => import('../components/worktree-creation/PendingNativeChatCreation')
)
const TaskPage = lazy(() => import('../components/task-page/TaskPage'))
const AutomationsPage = lazy(() => import('../components/automations/AutomationsPage'))
const ActivityPrototypePage = lazy(() => import('../components/activity/ActivityPrototypePage'))
const Settings = lazy(() => import('../components/settings/Settings'))
const SkillsPage = lazy(() => import('../components/skills/SkillsPage'))
const ArtifactsPage = lazy(() => import('../components/artifacts/ArtifactsPage'))
const WorkspaceSpacePage = lazy(() => import('../components/workspace-space/WorkspaceSpacePage'))
const MobilePage = lazy(() => import('../components/mobile/MobilePage'))
const HandToBotFlow = lazy(() =>
  import('../components/bots/hand-to-bot/HandToBotFlow').then((module) => ({
    default: module.HandToBotFlow
  }))
)
const BotTemplatesDialog = lazy(() => import('../components/bots/templates/BotTemplatesDialog'))
const BotShareReceiveFlow = lazy(() =>
  import('../components/bots/sharing/BotShareReceiveFlow').then((module) => ({
    default: module.BotShareReceiveFlow
  }))
)
const GitHubInstallMount = lazy(() =>
  import('../components/bots/github/GitHubInstallMount').then((module) => ({
    default: module.GitHubInstallMount
  }))
)

// A chat-bound creation shows the chat itself, usable before its worktree exists.
function PendingCreationSurface(props: {
  creationId: string
  reserveCollapsedSidebarHeaderSpace: boolean
}): React.JSX.Element {
  const opensChat = useAppStore((s) => {
    const entry = s.pendingWorktreeCreations[props.creationId]
    return entry ? pendingCreationOpensNativeChat(entry) : false
  })
  return opensChat ? <PendingNativeChatCreation {...props} /> : <WorktreeCreationPanel {...props} />
}

function BotShareReceiveMount(): React.JSX.Element | null {
  const request = useBotShareReceiveRequest()
  return request ? (
    <Suspense fallback={null}>
      <BotShareReceiveFlow key={request.key} request={request} />
    </Suspense>
  ) : null
}

function BotTemplatesMount(): React.JSX.Element | null {
  const open = useAppStore((s) => s.activeModal === 'bot-templates')
  return open ? (
    <Suspense fallback={null}>
      <BotTemplatesDialog />
    </Suspense>
  ) : null
}

function HandToBotMount(): React.JSX.Element | null {
  const request = useHandToBotRequest()
  return request ? (
    <Suspense fallback={null}>
      <HandToBotFlow key={request.key} request={request} />
    </Suspense>
  ) : null
}

export function AppNativePages({
  layout,
  unifiedTitlebar,
  showWorkspaceTools,
  guidedWorkspaces = false
}: {
  layout: AppChromeLayout
  unifiedTitlebar: boolean
  showWorkspaceTools: boolean
  guidedWorkspaces?: boolean
}): React.JSX.Element {
  const { activeView, hasActiveWorktree, activePendingCreationId, creationLayoutActive } = layout
  return (
    <>
      {activeView === 'settings' ? <Settings /> : null}
      {showWorkspaceTools && activeView === 'skills' ? <SkillsPage /> : null}
      {showWorkspaceTools && activeView === 'artifacts' ? <ArtifactsPage /> : null}
      {showWorkspaceTools && activeView === 'tasks' ? <TaskPage /> : null}
      {activeView === 'automations' ? <AutomationsPage /> : null}
      {showWorkspaceTools && activeView === 'activity' ? <ActivityPrototypePage /> : null}
      {showWorkspaceTools && activeView === 'space' ? <WorkspaceSpacePage /> : null}
      {showWorkspaceTools && activeView === 'mobile' ? <MobilePage /> : null}
      {showWorkspaceTools && (
        <>
          <BotShareReceiveMount />
          <BotTemplatesMount />
          <HandToBotMount />
          <Suspense fallback={null}>
            <GitHubInstallMount />
          </Suspense>
        </>
      )}
      {showWorkspaceTools &&
      activeView === 'terminal' &&
      creationLayoutActive &&
      activePendingCreationId ? (
        <PendingCreationSurface
          creationId={activePendingCreationId}
          reserveCollapsedSidebarHeaderSpace={
            !unifiedTitlebar && layout.leftTitlebarChromeLayout.isFloating
          }
        />
      ) : null}
      {(showWorkspaceTools || guidedWorkspaces) &&
      activeView === 'terminal' &&
      !hasActiveWorktree &&
      !creationLayoutActive ? (
        <Landing />
      ) : null}
    </>
  )
}
