import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { Suspense, useRef, useState, type ReactNode } from 'react'
import {
  FolderOpen,
  History,
  MessageCircle,
  MoreHorizontal,
  Plus,
  UsersRound,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useBotHostOffline } from '@/lib/bot-host-views'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { startBotConversation } from '../bots/bot-session-open'
import { PegolottiAssistantActivity } from './PegolottiAssistantActivity'
import { PegolottiAiSharingPanel } from './PegolottiAiSharingPanel'
import { PegolottiConversationIdentity } from './conversations/PegolottiConversationIdentity'
import { usePegolottiConversationsMode } from '@/app-shell/use-pegolotti-conversations-mode'
import { PegolottiAiReport } from './PegolottiAiReport'
import { PegolottiPanelLoading } from './PegolottiPanelLoading'
import { PegolottiTeamActivity } from './PegolottiTeamActivity'
import { PegolottiTeamDecisions } from './PegolottiTeamDecisions'
import { PegolottiPage, PegolottiPageHeader } from './PegolottiPageHeader'
import { useTranslate } from '@/i18n/use-translate'
import './pegolotti-assistant-workspace.css'

const BotChatsPanel = lazy(() => import('../bots/BotChatsPanel'))
const ChatWorkersActivity = lazy(() =>
  import('../bots/ChatWorkersActivity').then(({ ChatWorkersActivity }) => ({
    default: ChatWorkersActivity
  }))
)
const PegolottiMissionHistory = lazy(() =>
  import('./PegolottiMissionHistory').then(({ PegolottiMissionHistory }) => ({
    default: PegolottiMissionHistory
  }))
)
type ConversationSection = 'current' | 'team' | 'decisions' | 'workers'

function AssistantHeader({
  bot,
  profileId,
  expertMode,
  onClosePanel
}: {
  bot: Bot
  profileId: string | null
  expertMode: boolean
  onClosePanel?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const offline = useBotHostOffline(bot.hostId)
  const conversations = usePegolottiConversationsMode().conversations && !expertMode
  const hasTeamView = bot.pegolottiManagedRole === 'main-assistant'
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [section, setSection] = useState<ConversationSection>('current')
  const [creating, setCreating] = useState(false)
  const followingConversation = useRef(false)
  const mounted = useMountedRef()

  function showConversations(next: ConversationSection): void {
    setSection(next)
    setDrawerOpen(true)
  }

  function isCurrentProfile(): boolean {
    const state = useAppStore.getState()
    return state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  }

  function followConversation(): void {
    if (mounted.current && isCurrentProfile()) {
      followingConversation.current = true
      setDrawerOpen(false)
    }
  }

  async function startConversation(): Promise<void> {
    setCreating(true)
    await finishPegolottiAction(
      async () => {
        try {
          await startBotConversation(bot)
        } catch {
          if (isCurrentProfile()) {
            toast.error(
              t(
                'pegolotti.workspaces.b1b8d314787b',
                'The conversation could not be created. Try again.'
              )
            )
          }
        }
      },
      () => {
        if (mounted.current && isCurrentProfile()) {
          setCreating(false)
        }
      }
    )
  }

  return (
    <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
      <PegolottiPageHeader
        title={bot.name}
        icon={MessageCircle}
        lead={conversations ? <PegolottiConversationIdentity bot={bot} /> : undefined}
        compact
      >
        <PegolottiAssistantActivity bot={bot} />
        <PegolottiAiReport />
        <Button
          type="button"
          variant="outline"
          aria-label={t('pegolotti.workspaces.5c7c90258393', 'Conversations')}
          onClick={() => showConversations('current')}
        >
          <History aria-hidden="true" />
          <span className="@max-md/pego:hidden">
            {t('pegolotti.workspaces.5c7c90258393', 'Conversations')}
          </span>
        </Button>
        {hasTeamView && (
          <Button
            type="button"
            variant="outline"
            aria-label={t('pegolotti.workspaces.eca424799f72', 'Team channels')}
            onClick={() => showConversations('team')}
          >
            <UsersRound aria-hidden="true" />
            <span className="@max-md/pego:hidden">
              {t('pegolotti.workspaces.06546820d8f0', 'Channels')}
            </span>
          </Button>
        )}
        <Button
          type="button"
          aria-label={t('pegolotti.workspaces.a9c89d4af542', 'New conversation')}
          disabled={creating || offline}
          onClick={() => void startConversation()}
        >
          <Plus aria-hidden="true" />
          <span className="@max-md/pego:hidden">
            {t('pegolotti.workspaces.a9c89d4af542', 'New conversation')}
          </span>
        </Button>
        {expertMode && !onClosePanel && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={t('pegolotti.workspaces.8033d4a6571a', 'Assistant options')}
              >
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onSelect={() => requestPegolottiNavigation({ destination: 'workspaces' })}
              >
                <FolderOpen aria-hidden="true" />
                {t('pegolotti.workspaces.70d58cb0e926', 'Open workspace')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {onClosePanel && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={t('pegolotti.workspaces.a52f9dea0f0e', 'Close conversation')}
            onClick={onClosePanel}
          >
            <X aria-hidden="true" />
          </Button>
        )}
      </PegolottiPageHeader>
      <SheetContent
        side="right"
        className="flex min-w-0 flex-col gap-0 p-0 sm:max-w-sm"
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          if (followingConversation.current) {
            followingConversation.current = false
            event.preventDefault()
          }
        }}
      >
        <SheetHeader className="border-b border-border px-4 py-4 pr-12">
          <SheetTitle>
            {section === 'current'
              ? t('pegolotti.workspaces.5c7c90258393', 'Conversations')
              : t('pegolotti.workspaces.49891086e581', 'Team and activity')}
          </SheetTitle>
        </SheetHeader>
        <Tabs
          value={hasTeamView ? section : 'current'}
          onValueChange={(value) => setSection(value as ConversationSection)}
          className="min-h-0 flex-1 gap-0"
        >
          {hasTeamView && (
            <TabsList
              aria-label={t('pegolotti.workspaces.da54769986db', 'Conversations and team')}
              className="mx-3 my-3 self-start"
            >
              <TabsTrigger value="current">
                {t('pegolotti.workspaces.8e30c71f89b6', 'This assistant')}
              </TabsTrigger>
              <TabsTrigger value="team">
                {t('pegolotti.workspaces.9b837db6d9ea', 'Team')}
              </TabsTrigger>
              <TabsTrigger value="decisions">
                {t('pegolotti.workspaces.35ab7ad42527', 'Decisions')}
              </TabsTrigger>
              {profileId && (
                <TabsTrigger value="workers">
                  {t('pegolotti.workspaces.7347719a5d4c', 'Work')}
                </TabsTrigger>
              )}
            </TabsList>
          )}
          <TabsContent value="current" className="flex min-h-0 flex-col">
            <Suspense fallback={<PegolottiPanelLoading />}>
              <BotChatsPanel
                assistant={bot}
                guided={!expertMode}
                onOpenConversation={followConversation}
              />
            </Suspense>
          </TabsContent>
          <TabsContent value="team" className="scrollbar-sleek min-h-0 overflow-auto px-3 pb-3">
            <PegolottiTeamActivity onOpened={followConversation} />
          </TabsContent>
          <TabsContent value="decisions" className="flex min-h-0 flex-col">
            <PegolottiTeamDecisions current={bot} />
          </TabsContent>
          {profileId && (
            <TabsContent value="workers" className="flex min-h-0 flex-col">
              <Tabs defaultValue="history" className="min-h-0 flex-1 gap-3 px-3 pb-3">
                <TabsList
                  aria-label={t('pegolotti.workspaces.83c4832565c7', 'Work history')}
                  className="self-start"
                >
                  <TabsTrigger value="history">
                    {t('pegolotti.workspaces.fe4449733a08', 'Team history')}
                  </TabsTrigger>
                  <TabsTrigger value="focused">
                    {t('pegolotti.workspaces.e436a6ce513c', 'Open thread')}
                  </TabsTrigger>
                </TabsList>
                <TabsContent value="history" className="flex min-h-0 flex-col">
                  <Suspense fallback={<PegolottiPanelLoading />}>
                    <PegolottiMissionHistory
                      key={profileId}
                      profileId={profileId}
                      expertMode={expertMode}
                      onOpened={followConversation}
                    />
                  </Suspense>
                </TabsContent>
                <TabsContent value="focused" className="flex min-h-0 flex-col">
                  <Suspense fallback={<PegolottiPanelLoading />}>
                    <ChatWorkersActivity
                      scope={{
                        profileId,
                        worktreeId: folderWorkspaceKey(bot.folderWorkspaceId),
                        hostId: bot.hostId
                      }}
                      onOpened={followConversation}
                    />
                  </Suspense>
                </TabsContent>
              </Tabs>
            </TabsContent>
          )}
        </Tabs>
      </SheetContent>
    </Sheet>
  )
}

export function PegolottiAssistantWorkspace({
  bot,
  expertMode,
  onClosePanel,
  children
}: {
  bot: Bot | null
  expertMode: boolean
  onClosePanel?: () => void
  children: ReactNode
}): React.JSX.Element {
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const conversationKey = JSON.stringify([profileId, bot?.hostId, bot?.id])
  const conversations = usePegolottiConversationsMode().conversations && !expertMode
  return (
    <PegolottiPage
      className={cn(
        'relative flex flex-col overflow-hidden',
        !bot && 'bg-transparent [scrollbar-gutter:auto]'
      )}
      style={bot ? undefined : { containerType: 'normal' }}
      role={bot ? undefined : 'presentation'}
      data-pegolotti-assistant-workspace={bot ? '' : undefined}
    >
      {bot && (
        <AssistantHeader
          key={`assistant-header:${conversationKey}`}
          bot={bot}
          profileId={profileId}
          expertMode={expertMode}
          onClosePanel={onClosePanel}
        />
      )}
      {bot && (
        <PegolottiAiSharingPanel
          key={`ai-sharing:${conversationKey}`}
          quietWhenAllowed={conversations}
        />
      )}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {children}
      </div>
    </PegolottiPage>
  )
}
