import { ArrowRight } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useAppStore } from '@/store'
import type { PegolottiConnectorRequestCard } from '../../../../../shared/pegolotti-connector-request-card'
import { useTranslate } from '@/i18n/use-translate'

export function NativeChatPegolottiConnectorRequestCard({
  result
}: {
  result: PegolottiConnectorRequestCard
}): React.JSX.Element | null {
  const t = useTranslate()
  const visible = useAppStore(
    ({ activeOrcaProfileId, orcaProfileSwitching }) =>
      !orcaProfileSwitching && activeOrcaProfileId === result.profileId
  )
  if (!visible) {
    return null
  }
  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardContent className="space-y-2 px-4 py-3">
        <h2 className="text-sm font-semibold wrap-anywhere">{result.name}</h2>
        <p className="text-sm text-muted-foreground">
          {t('pegolotti.connectors.556f4d0554af', 'Request sent to the Connector Agent.')}
        </p>
        <Button
          variant="outline"
          size="xs"
          onClick={() =>
            requestPegolottiNavigation({ destination: 'suppliers', connectorRequest: result })
          }
        >
          {t('pegolotti.connectors.cc51b3bf68e1', 'Track connector')}{' '}
          <ArrowRight aria-hidden="true" />
        </Button>
      </CardContent>
    </Card>
  )
}
