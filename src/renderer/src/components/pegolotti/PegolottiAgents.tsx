import { SidebarBotsSection } from '@/components/bots/SidebarBotsSection'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Box, UsersRound } from 'lucide-react'
import { useBotsEnabled } from '@/lib/bot-catalog'
import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from './PegolottiPageHeader'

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
  const enabled = useBotsEnabled()
  return (
    <PegolottiPage>
      <PegolottiPageHeader title="Équipe" icon={UsersRound}>
        {onOpenWorld && (
          <Button type="button" variant="outline" onClick={onOpenWorld}>
            <Box aria-hidden="true" /> Voir l’équipe en 3D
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
            <p className="text-sm text-muted-foreground">Les assistants sont désactivés.</p>
            {expertMode && (
              <Button variant="outline" size="sm" onClick={onOpenSettings}>
                Paramètres des assistants
              </Button>
            )}
          </div>
        )}
      </PegolottiPageContent>
    </PegolottiPage>
  )
}
