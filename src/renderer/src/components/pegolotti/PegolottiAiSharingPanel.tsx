import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { PegolottiAiReport } from './PegolottiAiReport'
import { PegolottiAiSharingDialog } from './PegolottiAiSharingDialog'
import { PegolottiAssistantStatusSummary } from './PegolottiAssistantStatusSummary'
import { usePegolottiAssistantStatusContext } from './pegolotti-assistant-status-context'
import { openPegolottiCodexAccounts } from './pegolotti-codex-account-setup'
import type { PegolottiAssistantStatus } from './use-pegolotti-assistant-status'

export function PegolottiAiSharingPanel({
  showReport = false,
  assistant: requestedAssistant,
  reviewOnMount = false,
  quietWhenAllowed = false
}: {
  showReport?: boolean
  assistant?: PegolottiAssistantStatus
  reviewOnMount?: boolean
  /** The conversations interface keeps the account strip for when it needs the owner. */
  quietWhenAllowed?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const context = usePegolottiAssistantStatusContext()
  const assistant = requestedAssistant ?? context
  const [review, setReview] = useState<{ scopeKey: string; destinationKey: string } | null>(() =>
    reviewOnMount &&
    !assistant?.status?.allowed &&
    !assistant?.checking &&
    !assistant?.failed &&
    assistant?.status?.canAuthorize &&
    assistant.status.destinationKey
      ? { scopeKey: assistant.scopeKey, destinationKey: assistant.status.destinationKey }
      : null
  )
  const sharingAllowed = assistant?.status?.allowed === true
  useEffect(() => {
    if (
      review &&
      (sharingAllowed ||
        review.scopeKey !== assistant?.scopeKey ||
        (!assistant?.checking && review.destinationKey !== assistant?.status?.destinationKey))
    ) {
      setReview(null)
    }
  }, [
    assistant?.scopeKey,
    assistant?.checking,
    assistant?.status?.destinationKey,
    sharingAllowed,
    review
  ])
  if (!assistant?.scope) {
    return null
  }
  const {
    status,
    readiness,
    localCodex,
    checking,
    saving,
    failed,
    decisionFailed,
    refresh,
    decide,
    scopeKey
  } = assistant
  const allowed = status?.allowed === true && !checking && !failed
  const canReview = status?.canAuthorize === true && !checking && !failed
  const needsAccount = localCodex && readiness?.account === 'not_signed_in'
  if (quietWhenAllowed && allowed && !failed && !decisionFailed) {
    return null
  }

  function changeReview(open: boolean): void {
    setReview(
      open && status?.destinationKey ? { scopeKey, destinationKey: status.destinationKey } : null
    )
  }

  function openAccounts(): void {
    setReview(null)
    openPegolottiCodexAccounts(assistant?.scope?.profileId ?? null)
  }

  return (
    <section
      aria-label={t('pegolotti.aiConsent.title', 'Sharing with an AI provider')}
      className="space-y-2 border-b border-border bg-card px-4 py-2 text-sm text-card-foreground"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PegolottiAssistantStatusSummary assistant={assistant} />
        <div className="flex flex-wrap items-center gap-2">
          {checking ? (
            <span role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {t('pegolotti.assistantSetup.checking', 'Checking assistant…')}
            </span>
          ) : needsAccount ? (
            <Button type="button" size="sm" onClick={openAccounts}>
              {t('pegolotti.assistantSetup.connectAccount', 'Connect an account')}
            </Button>
          ) : !allowed && canReview ? (
            <Button type="button" size="sm" disabled={saving} onClick={() => changeReview(true)}>
              {t('pegolotti.assistantSetup.review', 'Review permission')}
            </Button>
          ) : !allowed ? (
            <Button type="button" size="sm" onClick={refresh}>
              {t('pegolotti.assistantSetup.retry', 'Check again')}
            </Button>
          ) : null}
          {!checking && allowed && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => void decide(false)}
            >
              {t('pegolotti.aiConsent.revoke', 'Revoke permission')}
            </Button>
          )}
          {!checking && !needsAccount && localCodex && (
            <Button type="button" size="sm" variant="outline" onClick={openAccounts}>
              {t('pegolotti.assistantSetup.changeAccount', 'Change account')}
            </Button>
          )}
          {showReport && <PegolottiAiReport />}
        </div>
      </div>
      {(failed || decisionFailed) && (
        <p role="alert" className="text-xs">
          {t(
            'pegolotti.aiConsent.failed',
            'Permission could not be verified or saved. Sending remains subject to the last saved decision. Try again.'
          )}
        </p>
      )}
      {!checking && !failed && !needsAccount && status && !status.canAuthorize && (
        <p role="status" className="text-xs text-muted-foreground">
          {status.reason === 'remote-host'
            ? t(
                'pegolotti.aiConsent.remote',
                'Review the provider and permission on the host running this assistant. This desktop cannot verify that destination.'
              )
            : t(
                'pegolotti.aiConsent.unresolved',
                'The assistant’s destination has not been identified. Sending stays blocked until its provider configuration can be verified.'
              )}
        </p>
      )}
      <PegolottiAiSharingDialog
        assistant={assistant}
        open={
          review?.scopeKey === assistant.scopeKey &&
          !allowed &&
          (checking || review.destinationKey === status?.destinationKey)
        }
        onOpenChange={changeReview}
      />
    </section>
  )
}
