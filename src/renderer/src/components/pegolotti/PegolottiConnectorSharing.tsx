import { Button } from '@/components/ui/button'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiAiSharingScope } from '../../../../shared/pegolotti-ai-sharing'
import { PegolottiAiSharingPanel } from './PegolottiAiSharingPanel'
import { usePegolottiAssistantStatus } from './use-pegolotti-assistant-status'

export function PegolottiConnectorSharing({
  scope,
  busy,
  onContinue
}: {
  scope: PegolottiAiSharingScope
  busy: boolean
  onContinue: () => void
}) {
  const t = useTranslate()
  const assistant = usePegolottiAssistantStatus(scope)
  const allowed = assistant.status?.allowed === true && !assistant.checking && !assistant.failed
  return (
    <div className="space-y-4">
      <p role="status" className="text-sm">
        {t(
          'pegolotti.connectors.sharingRequired',
          'The Connector Agent needs your permission to share data with its AI provider before starting.'
        )}
      </p>
      {assistant.checking ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('pegolotti.assistantSetup.checking', 'Checking assistant…')}
        </p>
      ) : (
        <PegolottiAiSharingPanel assistant={assistant} reviewOnMount />
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="ghost" disabled={busy || assistant.saving}>
            {t('pegolotti.connectors.95fe63e32d0c', 'Close')}
          </Button>
        </DialogClose>
        <Button type="button" disabled={busy || assistant.saving || !allowed} onClick={onContinue}>
          {t('pegolotti.connectors.continueRequest', 'Continue request')}
        </Button>
      </DialogFooter>
    </div>
  )
}
