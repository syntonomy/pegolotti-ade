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
        setNotice('La livraison est indisponible. Demande à l’Assistant de relire cet incident.')
      }
    } finally {
      inFlight.current = false
      if (active()) {
        setPending(false)
      }
    }
  }

  return (
    <SecuritySurface>
      <Card className="gap-0 border-border py-0 shadow-none">
        <CardHeader className="flex items-center gap-2.5 border-b border-border px-4 py-3">
          <ShieldCheck aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <h2 className="text-sm font-semibold">Livraison signée de Pegolotti</h2>
        </CardHeader>
        <CardContent className="space-y-2 px-4 py-3 text-sm">
          {candidate ? (
            <>
              <p>Version à installer · {candidate.candidateVersion}</p>
              <p className="text-muted-foreground">
                En cas d’échec du démarrage, Pegolotti restaurera la version{' '}
                {candidate.incumbentVersion}.
              </p>
            </>
          ) : (
            <p className="text-muted-foreground">
              Choisis le dossier signé lié à cette mission pour vérifier les deux versions.
            </p>
          )}
          {started ? (
            <p role="status">Pegolotti redémarre pour installer la mise à jour.</p>
          ) : canProceed ? (
            <Button
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => void chooseRelease()}
            >
              {candidate ? 'Installer la version signée' : 'Vérifier une livraison signée'}
            </Button>
          ) : (
            <p className="text-muted-foreground">
              {expertMode
                ? 'L’installation supervisée est disponible sur le bureau Windows.'
                : 'Cette opération est disponible en mode Expert.'}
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
