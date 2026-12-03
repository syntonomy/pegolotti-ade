import { useEffect, useState } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import type { PegolottiCodexReadiness } from '../../../../shared/pegolotti-codex-readiness'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiCodexAccountNotice({ profileId }: { profileId: string | null }) {
  const t = useTranslate()
  const settingsOpen = useAppStore((state) => state.activeView === 'settings')
  const [readiness, setReadiness] = useState<PegolottiCodexReadiness | null>(null)

  useEffect(() => {
    const api = window.api.pegolotti
    if (settingsOpen || !profileId || typeof api?.codexReadiness !== 'function') {
      return
    }
    let revision = 0
    const read = () => {
      const attempt = (revision += 1)
      void api.codexReadiness().then(
        (result) => {
          const current = useAppStore.getState()
          if (
            attempt === revision &&
            result.profileId === profileId &&
            current.activeOrcaProfileId === profileId &&
            !current.orcaProfileSwitching
          ) {
            setReadiness(result)
          }
        },
        () => {
          if (attempt === revision) {
            setReadiness(null)
          }
        }
      )
    }
    read()
    window.addEventListener('focus', read)
    return () => {
      revision += 1
      window.removeEventListener('focus', read)
    }
  }, [profileId, settingsOpen])

  if (
    !readiness ||
    readiness.profileId !== profileId ||
    readiness.runtime.state !== 'ready' ||
    readiness.account !== 'not_signed_in'
  ) {
    return null
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-2 text-sm">
      <p>
        {t(
          'pegolotti.desktop.a1ad5be21735',
          'Connect your ChatGPT account to talk to the assistant.'
        )}
      </p>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          const state = useAppStore.getState()
          if (state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching) {
            state.openSettingsTarget({
              pane: 'accounts',
              repoId: null,
              sectionId: 'accounts-codex'
            })
            requestPegolottiNavigation({ destination: 'settings' })
          }
        }}
      >
        {t('pegolotti.desktop.3513cc9001fb', 'Connect my ChatGPT account')}
      </Button>
    </div>
  )
}
