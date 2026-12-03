import { SidebarBotsSection } from '@/components/bots/SidebarBotsSection'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Box, UsersRound } from 'lucide-react'
import { useBotsEnabled } from '@/lib/bot-catalog'
import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from './PegolottiPageHeader'
import { useTranslate } from '@/i18n/use-translate'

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
