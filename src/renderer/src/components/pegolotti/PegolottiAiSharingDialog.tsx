import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DialogCancel, DialogError } from '@/components/ui/dialog-parts'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import type { PegolottiAssistantStatus } from './use-pegolotti-assistant-status'

const PRIVACY_URL = 'https://pegolotti-assistance.pegolotti.chatgpt.site/confidentialite/'

export function PegolottiAiSharingDialog({
  assistant,
  open,
  onOpenChange
}: {
  assistant: PegolottiAssistantStatus
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const t = useTranslate()
  const { status, checking, saving, failed, decisionFailed, decide, refresh } = assistant
  async function allow(): Promise<void> {
    if (await decide(true)) {
      onOpenChange(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent surface="security" size="form" scrollable busy={saving} initialFocus="cancel">
        <DialogHeader>
          <DialogTitle>{t('pegolotti.aiConsent.title', 'Sharing with an AI provider')}</DialogTitle>
          {status?.providerName && (
            <p className="break-words text-sm font-medium">
              {status.providerName}
              {status.endpoint ? ` · ${status.endpoint}` : ''}
            </p>
          )}
          <DialogDescription>
            {t(
              'pegolotti.aiConsent.disclosure',
              'Your messages, instructions, attachments and relevant results from authorized tools may be sent to the provider shown above to generate responses. This can include invoice details, supplier information and files you allow the assistant to access.'
            )}
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm">
          {t(
            'pegolotti.aiConsent.scope',
            'Permission applies to this provider in this profile, including assistant tasks and automations you activate. You can revoke it here. Revocation stops further requests; it does not erase information already received by the provider, whose retention and account terms apply.'
          )}
        </p>
        <Button
          type="button"
          variant="link"
          size="inlineText"
          className="justify-self-start"
          onClick={(event) => openAppHttpLink(PRIVACY_URL, { event })}
        >
          {t('pegolotti.aiConsent.privacy', 'Privacy policy')}
        </Button>
        {checking && (
          <p role="status" className="text-sm">
            {t('pegolotti.assistantSetup.checking', 'Checking assistant…')}
          </p>
        )}
        {(failed || decisionFailed) && (
          <DialogError
            onRetry={refresh}
            retryLabel={t('pegolotti.assistantSetup.retry', 'Check again')}
          >
            {t(
              'pegolotti.aiConsent.failed',
              'Permission could not be verified or saved. Sending remains subject to the last saved decision. Try again.'
            )}
          </DialogError>
        )}
        <DialogFooter>
          <DialogCancel disabled={saving}>
            {t('pegolotti.aiConsent.decline', 'Keep disabled')}
          </DialogCancel>
          <Button
            type="button"
            disabled={
              checking || saving || failed || !status?.canAuthorize || !status.destinationKey
            }
            onClick={() => void allow()}
          >
            {t('pegolotti.aiConsent.allow', 'Allow sharing with this provider')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
