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
import { PegolottiCodexAccountNotice } from './PegolottiCodexAccountNotice'
import { PegolottiTeamActivity } from './PegolottiTeamActivity'
import { PegolottiTeamDecisions } from './PegolottiTeamDecisions'
import { PegolottiPage, PegolottiPageHeader } from './PegolottiPageHeader'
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
  const offline = useBotHostOffline(bot.hostId)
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
    try {
      await startBotConversation(bot)
    } catch {
      if (isCurrentProfile()) {
        toast.error('La conversation n’a pas pu être créée. Réessayez.')
      }
    } finally {
      if (mounted.current && isCurrentProfile()) {
        setCreating(false)
      }
    }
  }

  return (
    <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
      <PegolottiPageHeader title={bot.name} icon={MessageCircle} compact>
        <PegolottiAssistantActivity bot={bot} />
        <Button
          type="button"
          variant="outline"
          aria-label="Conversations"
          onClick={() => showConversations('current')}
        >
          <History aria-hidden="true" />
          <span className="@max-md/pego:hidden">Conversations</span>
        </Button>
        {hasTeamView && (
          <Button
            type="button"
            variant="outline"
            aria-label="Canaux de l’équipe"
            onClick={() => showConversations('team')}
          >
            <UsersRound aria-hidden="true" />
            <span className="@max-md/pego:hidden">Canaux</span>
          </Button>
        )}
        <Button
          type="button"
          aria-label="Nouvelle conversation"
          disabled={creating || offline}
          onClick={() => void startConversation()}
        >
          <Plus aria-hidden="true" />
          <span className="@max-md/pego:hidden">Nouvelle conversation</span>
        </Button>
        {expertMode && !onClosePanel && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="icon" variant="ghost" aria-label="Options de l’assistant">
                <MoreHorizontal aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                onSelect={() => requestPegolottiNavigation({ destination: 'workspaces' })}
              >
                <FolderOpen aria-hidden="true" />
                Ouvrir l’espace de travail
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {onClosePanel && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Fermer la conversation"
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
          <SheetTitle>{section === 'current' ? 'Conversations' : 'Équipe et activité'}</SheetTitle>
        </SheetHeader>
        <Tabs
          value={hasTeamView ? section : 'current'}
          onValueChange={(value) => setSection(value as ConversationSection)}
          className="min-h-0 flex-1 gap-0"
        >
          {hasTeamView && (
            <TabsList aria-label="Conversations et équipe" className="mx-3 my-3 self-start">
              <TabsTrigger value="current">Cet assistant</TabsTrigger>
              <TabsTrigger value="team">Équipe</TabsTrigger>
              <TabsTrigger value="decisions">Décisions</TabsTrigger>
              {profileId && <TabsTrigger value="workers">Travaux</TabsTrigger>}
            </TabsList>
          )}
          <TabsContent value="current" className="flex min-h-0 flex-col">
            <Suspense fallback={null}>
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
                <TabsList aria-label="Historique des travaux" className="self-start">
                  <TabsTrigger value="history">Historique de l’équipe</TabsTrigger>
                  <TabsTrigger value="focused">Fil ouvert</TabsTrigger>
                </TabsList>
                <TabsContent value="history" className="flex min-h-0 flex-col">
                  <Suspense fallback={null}>
                    <PegolottiMissionHistory
                      key={profileId}
                      profileId={profileId}
                      expertMode={expertMode}
                      onOpened={followConversation}
                    />
                  </Suspense>
                </TabsContent>
                <TabsContent value="focused" className="flex min-h-0 flex-col">
                  <Suspense fallback={null}>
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
          key={conversationKey}
          bot={bot}
          profileId={profileId}
          expertMode={expertMode}
          onClosePanel={onClosePanel}
        />
      )}
      {bot?.pegolottiManagedRole === 'main-assistant' && bot.agent === 'codex' && (
        <PegolottiCodexAccountNotice profileId={profileId} />
      )}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        {children}
      </div>
    </PegolottiPage>
  )
}
