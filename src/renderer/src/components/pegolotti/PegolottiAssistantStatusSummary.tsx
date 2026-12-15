import { Badge } from '@/components/ui/badge'
import { useTranslate } from '@/i18n/use-translate'
import { usePegolottiCodexAccountLabel } from './PegolottiAiAccountInUse'
import type { PegolottiAssistantStatus } from './use-pegolotti-assistant-status'

export function PegolottiAssistantStatusSummary({
  assistant
}: {
  assistant: PegolottiAssistantStatus
}) {
  const t = useTranslate()
  const accountInUse = usePegolottiCodexAccountLabel()
  const { status, readiness, checking, failed, localCodex } = assistant
  const sharing = checking
    ? t('pegolotti.assistantSetup.shareChecking', 'Checking')
    : failed || !status?.canAuthorize
      ? t('pegolotti.assistantSetup.shareUnknown', 'Check provider')
      : status.allowed
        ? t('pegolotti.assistantSetup.shareAllowed', 'Allowed')
        : t('pegolotti.assistantSetup.shareBlocked', 'Not allowed')
  const account = checking
    ? t('pegolotti.assistantSetup.shareChecking', 'Checking')
    : readiness?.account === 'signed_in'
      ? (accountInUse ?? t('pegolotti.assistantSetup.accountSaved', 'Sign-in saved'))
      : readiness?.account === 'not_signed_in'
        ? t('pegolotti.assistantSetup.accountMissing', 'Sign-in required')
        : t('pegolotti.assistantSetup.accountUnknown', 'Check sign-in')
  const runtime = checking
    ? t('pegolotti.assistantSetup.shareChecking', 'Checking')
    : readiness?.runtime.state === 'ready'
      ? t('pegolotti.assistantSetup.runtimeReady', 'Available')
      : readiness?.runtime.state === 'missing'
        ? t('pegolotti.assistantSetup.runtimeMissing', 'Not installed')
        : readiness?.runtime.state === 'incompatible'
          ? t('pegolotti.assistantSetup.runtimeIncompatible', 'Update required')
          : t('pegolotti.assistantSetup.runtimeUnavailable', 'Check availability')
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-xs">
      {status?.providerName && (
        <span className="break-words">
          {status.providerName}
          {status.endpoint ? ` · ${status.endpoint}` : ''}
        </span>
      )}
      {localCodex && (
        <>
          <span className="flex items-center gap-2">
            {t('pegolotti.assistantSetup.account', 'Provider account')}
            <Badge variant="outline">{account}</Badge>
          </span>
          <span className="flex items-center gap-2">
            {t('pegolotti.assistantSetup.runtime', 'Engine')}
            <Badge variant="outline">{runtime}</Badge>
          </span>
        </>
      )}
      <span className="flex items-center gap-2">
        {t('pegolotti.assistantSetup.share', 'Data sharing')}
        <Badge variant="outline">{sharing}</Badge>
      </span>
    </div>
  )
}
