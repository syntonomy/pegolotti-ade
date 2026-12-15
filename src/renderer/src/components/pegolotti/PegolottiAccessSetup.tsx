import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiAiSharingScope } from '../../../../shared/pegolotti-ai-sharing'
import { pegolottiAssistantPermissionMode } from '../../../../shared/bots/pegolotti-assistant-permissions'
import { isMacAppStoreBuild } from '../../../../shared/mac-app-store'
import { PegolottiAiSharingPanel } from './PegolottiAiSharingPanel'
import { PegolottiBackgroundCollection } from './PegolottiBackgroundCollection'
import { PegolottiSystemAccess } from './PegolottiSystemAccess'
import { PegolottiSetupProfileSwitch } from './shell/PegolottiProfileMenu'
import { PegolottiSupplierCredentialConsent } from './PegolottiSupplierCredentialConsent'
import { usePegolottiAssistantStatus } from './use-pegolotti-assistant-status'

export function PegolottiAccessSetup({
  scope,
  onFinish
}: {
  scope: PegolottiAiSharingScope
  onFinish: (destinationKey: string) => Promise<void>
}) {
  const t = useTranslate()
  const assistant = usePegolottiAssistantStatus(scope)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [systemAccess, setSystemAccess] = useState({
    busy: !isMacAppStoreBuild,
    reviewed: isMacAppStoreBuild,
    limited: false
  })
  const ready =
    assistant.status?.allowed &&
    !assistant.checking &&
    !assistant.failed &&
    assistant.readiness?.runtime.state === 'ready' &&
    assistant.readiness.account === 'signed_in'
  const waiting = assistant.checking
    ? t('pegolotti.setup.checking', 'Checking account and access…')
    : assistant.failed || !assistant.status || !assistant.readiness
      ? t('pegolotti.setup.waiting.checkFailed', 'The AI account could not be checked.')
      : assistant.readiness.account !== 'signed_in'
        ? t('pegolotti.setup.waiting.account', 'Connect your AI account to continue.')
        : assistant.readiness.runtime.state !== 'ready'
          ? t('pegolotti.setup.waiting.engine', 'The AI engine is not available yet.')
          : !assistant.status.allowed
            ? t('pegolotti.setup.waiting.sharing', 'Allow data sharing to continue.')
            : systemAccess.busy
              ? t('pegolotti.setup.checkingAccess', 'Checking access…')
              : !systemAccess.reviewed
                ? t('pegolotti.setup.waiting.systemAccess', 'Review computer access to continue.')
                : null
  async function finish() {
    const destinationKey = assistant.status?.destinationKey
    if (!ready || !destinationKey || saving || systemAccess.busy || !systemAccess.reviewed) {
      return
    }
    setSaving(true)
    setFailed(false)
    await finishPegolottiAction(
      async () => {
        try {
          await onFinish(destinationKey)
        } catch {
          setFailed(true)
        }
      },
      () => {
        setSaving(false)
      }
    )
  }
  return (
    <Dialog open>
      <DialogContent
        surface="security"
        className="sm:max-w-2xl"
        scrollable
        busy={saving || assistant.saving || systemAccess.busy}
        showCloseButton={false}
        onEscapeKeyDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{t('pegolotti.setup.title', 'Set up Pegolotti')}</DialogTitle>
          <DialogDescription>
            {t(
              'pegolotti.setup.description',
              'Connect your AI account and review access here before starting. Your choices apply to all assistants and supplier tasks in this profile.'
            )}
          </DialogDescription>
        </DialogHeader>
        <PegolottiAiSharingPanel assistant={assistant} />
        <p className="text-sm text-muted-foreground">
          {pegolottiAssistantPermissionMode === 'full-access'
            ? t(
                'pegolotti.setup.fullAccess',
                'Pegolotti assistants can run commands and edit files for the tasks you request, without asking for each operation. System permissions remain controlled by your operating system.'
              )
            : t(
                'pegolotti.setup.storeAccess',
                'This edition uses the files and capabilities allowed by its distribution. Access to an additional file may require selecting it in the system dialog.'
              )}
        </p>
        {!isMacAppStoreBuild && (
          <PegolottiSystemAccess profileId={scope.profileId} onProgress={setSystemAccess} />
        )}
        <section className="space-y-2 rounded-lg border border-border p-4">
          <h3 className="text-sm font-semibold">
            {t('pegolotti.backgroundCollection.title', 'Collections in the background')}
          </h3>
          <PegolottiBackgroundCollection />
        </section>
        <PegolottiSupplierCredentialConsent />
        {failed && (
          <p role="alert" className="text-sm">
            {t(
              'pegolotti.setup.failed',
              'Setup could not be saved. Check the account and provider, then try again.'
            )}
          </p>
        )}
        <DialogFooter>
          <PegolottiSetupProfileSwitch />
          {waiting && (
            <p role="status" className="self-center text-xs text-muted-foreground">
              {waiting}
            </p>
          )}
          <Button
            type="button"
            disabled={
              !ready || saving || assistant.saving || systemAccess.busy || !systemAccess.reviewed
            }
            onClick={() => void finish()}
          >
            {systemAccess.limited
              ? t('pegolotti.setup.finishLimited', 'Start with limited computer access')
              : t('pegolotti.setup.finish', 'Start using Pegolotti')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
