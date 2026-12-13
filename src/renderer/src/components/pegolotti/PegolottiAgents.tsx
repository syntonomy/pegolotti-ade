import { lazy, Suspense, useRef, useState } from 'react'
import { useAppStore } from '@/store'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { SidebarBotsSection } from '@/components/bots/SidebarBotsSection'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Box, History, UsersRound } from 'lucide-react'
import { useBotsEnabled } from '@/lib/bot-catalog'
import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from './PegolottiPageHeader'
import { useTranslate } from '@/i18n/use-translate'

const MissionHistory = lazy(() =>
  import('./PegolottiMissionHistory').then(({ PegolottiMissionHistory }) => ({
    default: PegolottiMissionHistory
  }))
)

function TeamHistory({ expertMode, onOpenChat }: { expertMode: boolean; onOpenChat: () => void }) {
  const t = useTranslate()
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const [historyProfile, setHistoryProfile] = useState<string | null>(null)
  const followingConversation = useRef(false)
  const title = t('pegolotti.workspaces.fe4449733a08', 'Team history')
  return (
    <Sheet
      open={Boolean(profileId && historyProfile === profileId)}
      onOpenChange={(open) => setHistoryProfile(open ? profileId : null)}
    >
      <SheetTrigger asChild>
        <Button type="button" variant="outline" disabled={!profileId}>
          <History aria-hidden="true" /> {title}
        </Button>
      </SheetTrigger>
      <SheetContent
        side="right"
        className="min-w-0 sm:max-w-xl"
        aria-describedby={undefined}
        onCloseAutoFocus={(event) => {
          if (followingConversation.current) {
            followingConversation.current = false
            event.preventDefault()
          }
        }}
      >
        <div className="shrink-0 border-b border-border">
          <SheetHeader>
            <SheetTitle>{title}</SheetTitle>
          </SheetHeader>
        </div>
        {profileId && historyProfile === profileId && (
          <Suspense>
            <div className="flex min-h-0 flex-1 flex-col p-3">
              <MissionHistory
                key={profileId}
                profileId={profileId}
                expertMode={expertMode}
                onOpened={() => {
                  const current = useAppStore.getState()
                  if (current.activeOrcaProfileId === profileId && !current.orcaProfileSwitching) {
                    followingConversation.current = true
                    setHistoryProfile(null)
                    onOpenChat()
                  }
                }}
              />
            </div>
          </Suspense>
        )}
      </SheetContent>
    </Sheet>
  )
}

export default function PegolottiAgents({
  expertMode,
  onCreate,
  onOpenChat,
  onOpenSettings,
  onOpenWorld
}: {
  expertMode: boolean
  onCreate: () => void
  onOpenChat: () => void
  onOpenSettings: () => void
  onOpenWorld?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const enabled = useBotsEnabled()
  return (
    <PegolottiPage>
      <PegolottiPageHeader title={t('pegolotti.assistants.264e200115d5', 'Team')} icon={UsersRound}>
        <TeamHistory expertMode={expertMode} onOpenChat={onOpenChat} />
        {onOpenWorld && (
          <Button type="button" variant="outline" onClick={onOpenWorld}>
            <Box aria-hidden="true" /> {t('pegolotti.assistants.d50a4cec21e4', 'View team in 3D')}
          </Button>
        )}
      </PegolottiPageHeader>
      <PegolottiPageContent>
        {enabled ? (
          <Card className="min-h-0 gap-0 border-border p-3 shadow-none">
            <SidebarBotsSection
              presentation={expertMode ? 'pegolotti-expert' : 'pegolotti-simple'}
              onCreateBot={onCreate}
              onOpenBot={onOpenChat}
            />
          </Card>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm text-muted-foreground">
              {t('pegolotti.assistants.79b6a2b9dba4', 'Assistants are disabled.')}
            </p>
            {expertMode && (
              <Button variant="outline" size="sm" onClick={onOpenSettings}>
                {t('pegolotti.assistants.5796c7d730d7', 'Assistant settings')}
              </Button>
            )}
          </div>
        )}
      </PegolottiPageContent>
    </PegolottiPage>
  )
}
