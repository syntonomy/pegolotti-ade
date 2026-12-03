import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useRef, useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { usePegolottiExpertMode } from '@/app-shell/use-pegolotti-expert-mode'
import { releaseRefusal } from '@/components/pegolotti/pegolotti-release-copy'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { SecuritySurface } from '@/components/ui/security-surface'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import {
  pegolottiVerifiedSignedInstallSchema,
  type PegolottiSignedInstallChatCard,
  type PegolottiVerifiedSignedInstall
} from '../../../../../shared/pegolotti-signed-install-chat'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'
import { useTranslate } from '@/i18n/use-translate'

type ReleaseActions = Pick<
  NonNullable<Window['api']['pegolotti']>,
  'importSignedRelease' | 'installSignedRelease'
>

export function NativeChatPegolottiSignedInstallCard({
  result,
  api
}: {
  result: PegolottiSignedInstallChatCard
  api: ReleaseActions
}): React.JSX.Element | null {
  const t = useTranslate()
  const { kind: _kind, stage, ...selection } = result
  const { profileId, incidentId } = selection
  const currentProfile = (state: ReturnType<typeof useAppStore.getState>) =>
    state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  const isCurrentProfile = useAppStore(currentProfile)
  const { expertMode } = usePegolottiExpertMode()
  const owner = useNativeChatVisualOwner()
  const mounted = useMountedRef()
  const inFlight = useRef(false)
  const [pending, setPending] = useState(false)
  const [verified, setVerified] = useState<PegolottiVerifiedSignedInstall>()
  const [started, setStarted] = useState(false)
  const [notice, setNotice] = useState<string>()
  const candidate =
    verified ??
    (stage === 'verified' ? pegolottiVerifiedSignedInstallSchema.parse(selection) : undefined)
  if (!isCurrentProfile || owner?.target.kind !== 'local') {
    return null
  }

  const canProceed =
    expertMode &&
    (candidate
      ? getRendererAppPlatform() === 'win32' && typeof api.installSignedRelease === 'function'
      : typeof api.importSignedRelease === 'function')

  async function chooseRelease(): Promise<void> {
    const active = () => mounted.current && currentProfile(useAppStore.getState())
    if (!canProceed || !active() || inFlight.current || started) {
      return
    }
    inFlight.current = true
    setPending(true)
    setNotice(undefined)
    return await finishPegolottiAction(
      async () => {
        try {
          const outcome = candidate
            ? await api.installSignedRelease(incidentId, candidate)
            : await api.importSignedRelease(incidentId, selection)
          if (!active()) {
            return
          }
          if (outcome.status === 'recorded') {
            if (outcome.installation) {
              setVerified(outcome.installation)
            } else {
              setNotice('Cette livraison ne permet pas de vérifier le retour arrière automatique.')
            }
          } else if (outcome.status === 'started') {
            setStarted(true)
          } else if (outcome.status === 'refused') {
            setNotice(releaseRefusal[outcome.reason])
          } else if (outcome.status === 'unavailable') {
            setNotice(outcome.message)
          }
        } catch {
          if (active()) {
            setNotice(
              'La livraison est indisponible. Demande à l’Assistant de relire cet incident.'
            )
          }
        }
      },
      () => {
        inFlight.current = false
        if (active()) {
          setPending(false)
        }
      }
    )
  }

  return (
    <SecuritySurface>
      <Card className="gap-0 border-border py-0 shadow-none">
        <CardHeader className="flex items-center gap-2.5 border-b border-border px-4 py-3">
          <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <h2 className="text-sm font-semibold">
            {t('pegolotti.assistants.3f520061d148', 'Signed Pegolotti release')}
          </h2>
        </CardHeader>
        <CardContent className="space-y-2 px-4 py-3 text-sm">
          {candidate ? (
            <>
              <p>
                {t('pegolotti.assistants.a3c06695aa49', 'Version to install ·')}{' '}
                {candidate.candidateVersion}
              </p>
              <p className="text-muted-foreground">
                {t(
                  'pegolotti.assistants.e362ad68ca23',
                  'If startup fails, Pegolotti will restore version'
                )}{' '}
                {candidate.incumbentVersion}.
              </p>
            </>
          ) : (
            <p className="text-muted-foreground">
              {t(
                'pegolotti.assistants.68e50cf7a7b2',
                'Choose the signed folder linked to this task to verify both versions.'
              )}
            </p>
          )}
          {started ? (
            <p role="status">
              {t(
                'pegolotti.assistants.5c5e045d8003',
                'Pegolotti is restarting to install the update.'
              )}
            </p>
          ) : canProceed ? (
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => void chooseRelease()}
            >
              {candidate
                ? t('pegolotti.assistants.2c08cbb7a6fe', 'Install signed version')
                : t('pegolotti.assistants.98f55ee2ce9f', 'Verify a signed release')}
            </Button>
          ) : (
            <p className="text-muted-foreground">
              {expertMode
                ? t(
                    'pegolotti.assistants.c494f7e4515c',
                    'Supervised installation is available on the Windows desktop.'
                  )
                : t(
                    'pegolotti.assistants.8af9218bff72',
                    'This operation is available in Expert mode.'
                  )}
            </p>
          )}
          {notice && (
            <p role="alert" className="text-destructive">
              {notice}
            </p>
          )}
        </CardContent>
      </Card>
    </SecuritySurface>
  )
}
