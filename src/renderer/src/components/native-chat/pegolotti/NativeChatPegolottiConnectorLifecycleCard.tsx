import { usePegolottiExpertMode } from '@/app-shell/use-pegolotti-expert-mode'
import { PegolottiConnectorLifecycle } from '@/components/pegolotti/PegolottiConnectorLifecycle'
import { Card, CardContent } from '@/components/ui/card'
import { useAppStore } from '@/store'
import { useState } from 'react'
import type { PegolottiConnectorLifecycleChatCard } from '../../../../../shared/pegolotti-connector-lifecycle-chat'
import { useTranslate } from '@/i18n/use-translate'

type Api = Parameters<typeof PegolottiConnectorLifecycle>[0]['api']

export function NativeChatPegolottiConnectorLifecycleCard({
  result,
  api
}: {
  result: PegolottiConnectorLifecycleChatCard
  api: Api
}): React.JSX.Element | null {
  const t = useTranslate()
  const visible = useAppStore(
    ({ activeOrcaProfileId, orcaProfileSwitching }) =>
      !orcaProfileSwitching && activeOrcaProfileId === result.profileId
  )
  const { expertMode } = usePegolottiExpertMode()
  const [outcome, setOutcome] = useState<'archived' | 'restored' | null>(null)
  if (!visible) {
    return null
  }
  const archived = result.expected.status === 'archived'
  const canOpen = result.action === 'archiver' || archived || expertMode
  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardContent className="space-y-2 px-4 py-3">
        <h2 className="text-sm font-semibold wrap-anywhere">{result.supplierName}</h2>
        {outcome ? (
          <p role="status" className="text-sm">
            {outcome === 'archived'
              ? t('pegolotti.connectors.fe09452509cb', 'Connector archived.')
              : t('pegolotti.connectors.d476c9010588', 'Previous version restored.')}
          </p>
        ) : canOpen ? (
          <PegolottiConnectorLifecycle
            api={api}
            supplier={{
              id: result.supplierId,
              name: result.supplierName,
              connectorArchived: archived ? true : undefined
            }}
            expertMode={expertMode}
            onArchived={setOutcome}
            proposal={result}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            {t(
              'pegolotti.connectors.324f5dfd0b7d',
              'Restoring a previous version is available in Expert mode.'
            )}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
