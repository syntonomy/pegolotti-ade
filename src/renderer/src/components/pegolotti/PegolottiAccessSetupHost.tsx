import { useEffect, useMemo, useState } from 'react'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { PegolottiSetupProfileSwitch } from './shell/PegolottiProfileMenu'
import { useTranslate } from '@/i18n/use-translate'
import {
  pegolottiAiSharingLaunchSettingsFingerprint,
  type PegolottiAiSharingScope
} from '../../../../shared/pegolotti-ai-sharing'
import { PegolottiAccessSetup } from './PegolottiAccessSetup'
import { PegolottiSupplierCredentialOffer } from './PegolottiSupplierCredentialOffer'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { useLanguageReadiness } from '@/i18n/language-readiness'

export default function PegolottiAccessSetupHost({ paused }: { paused: boolean }) {
  const ready = useAppStore((state) => state.persistedUIReady)
  const settingsOpen = useAppStore((state) => state.activeView === 'settings')
  const languageReady = useLanguageReadiness((state) => state.ready)
  return ready &&
    languageReady &&
    !paused &&
    !settingsOpen &&
    !isWebClientLocation() &&
    window.api.pegolotti?.aiSharing.prepareSetup ? (
    <PegolottiAccessSetupProfile />
  ) : null
}

function PegolottiAccessSetupProfile() {
  const t = useTranslate()
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const settings = useAppStore((state) => state.settings)
  const switching = useAppStore((state) => state.orcaProfileSwitching)
  const [revision, setRevision] = useState(0)
  const setupKey = JSON.stringify([
    settings?.pegolottiAccessSetup,
    settings?.pegolottiAiSharingConsents,
    pegolottiAiSharingLaunchSettingsFingerprint(settings ?? {})
  ])
  const request = useMemo(
    () => ({ profileId, setupKey, revision }),
    [profileId, setupKey, revision]
  )
  const [response, setResponse] = useState<{
    request: typeof request
    scope?: PegolottiAiSharingScope | null
    completed?: boolean
    failed?: boolean
  } | null>(null)
  useEffect(() => {
    if (!profileId || switching) {
      return
    }
    let active = true
    const api = window.api.pegolotti?.aiSharing
    void api
      ?.prepareSetup(profileId)
      .then((result) => {
        const state = useAppStore.getState()
        if (active && state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching) {
          setResponse({ request, ...result })
        }
      })
      .catch(() => {
        if (active) {
          setResponse({ request, failed: true })
        }
      })
    return () => {
      active = false
    }
  }, [request, profileId, switching])
  if (!profileId || switching) {
    return null
  }
  // The credentials question waits until setup is done, so the two dialogs never stack.
  if (
    (response?.request === request && response.completed) ||
    (response?.request !== request && settings?.pegolottiAccessSetup)
  ) {
    return <PegolottiSupplierCredentialOffer key={profileId} />
  }
  if (response?.request !== request || response.failed || !response.scope) {
    const failed = response?.request === request && response.failed
    return (
      <Dialog open>
        <DialogContent
          surface="security"
          showCloseButton={false}
          onEscapeKeyDown={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
        >
          <DialogHeader>
            <DialogTitle>{t('pegolotti.setup.title', 'Set up Pegolotti')}</DialogTitle>
          </DialogHeader>
          <p role={failed ? 'alert' : 'status'} className="text-sm">
            {failed
              ? t(
                  'pegolotti.setup.failed',
                  'Setup could not be saved. Check the account and provider, then try again.'
                )
              : t('pegolotti.setup.checking', 'Checking account and access…')}
          </p>
          <DialogFooter>
            <PegolottiSetupProfileSwitch />
            {failed && (
              <Button onClick={() => setRevision((value) => value + 1)}>
                {t('pegolotti.setup.retry', 'Try again')}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }
  const scope = response.scope
  return (
    <PegolottiAccessSetup
      key={JSON.stringify(scope)}
      scope={scope}
      onFinish={async (destinationKey) => {
        const current = useAppStore.getState()
        if (current.activeOrcaProfileId !== profileId || current.orcaProfileSwitching) {
          throw new Error('profile_changed')
        }
        await window.api.pegolotti?.aiSharing.completeSetup({ profileId, destinationKey })
        const latest = useAppStore.getState()
        if (latest.activeOrcaProfileId !== profileId || latest.orcaProfileSwitching) {
          throw new Error('profile_changed')
        }
        setRevision((value) => value + 1)
      }}
    />
  )
}
