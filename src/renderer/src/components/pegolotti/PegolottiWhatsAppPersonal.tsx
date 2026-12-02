import { useEffect, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { PegolottiWhatsAppPersonalStatus } from '../../../../shared/pegolotti-whatsapp'

const statusLabels: Record<PegolottiWhatsAppPersonalStatus['state'], string> = {
  disconnected: 'Déconnecté',
  connecting: 'Connexion en cours…',
  pairing: 'En attente du scan',
  connected: 'Connecté',
  working: 'L’Assistant prépare sa réponse',
  passkey_required: 'Clé d’accès requise',
  unavailable: 'Indisponible',
  error: 'Connexion à vérifier'
}

type PersonalChannel = Pick<
  NonNullable<Window['api']['pegolotti']>['whatsApp'],
  'personalStatus' | 'pairPersonal' | 'disconnectPersonal'
>

export function PegolottiWhatsAppPersonal({
  channel
}: {
  channel: PersonalChannel
}): React.JSX.Element {
  const [status, setStatus] = useState<PegolottiWhatsAppPersonalStatus | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const revision = useRef(0)

  useEffect(() => {
    if (busy) {
      return
    }
    let active = true
    function refresh(): void {
      const request = ++revision.current
      void channel.personalStatus().then(
        (next) => {
          if (active && revision.current === request) {
            setStatus(next)
          }
        },
        () => {
          if (active && revision.current === request) {
            setStatus({ state: 'unavailable' })
          }
        }
      )
    }
    refresh()
    const timer = window.setInterval(refresh, 1_500)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [busy, channel])

  async function update(action: 'pair' | 'disconnect'): Promise<void> {
    ++revision.current
    setBusy(true)
    setError(null)
    try {
      setStatus(await (action === 'pair' ? channel.pairPersonal() : channel.disconnectPersonal()))
    } catch {
      setError(
        action === 'pair'
          ? 'Impossible de démarrer le jumelage WhatsApp. Réessayez.'
          : 'Impossible de déconnecter le compte WhatsApp. Réessayez.'
      )
    } finally {
      setBusy(false)
    }
  }

  const state = status?.state
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Discussion avec vous-même</h3>
        <Badge
          variant="outline"
          role="status"
          className={
            state === 'connected' || state === 'working'
              ? 'border-transparent bg-status-success-background text-status-success'
              : undefined
          }
        >
          {state ? statusLabels[state] : 'Chargement…'}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        Envoyez-vous un message sur WhatsApp pour parler à l’Assistant. Laissez Pegolotti ouvert
        pour recevoir les réponses.
      </p>
      {status?.state === 'pairing' && status.qrDataUrl && (
        <div className="flex flex-wrap items-start gap-4">
          <img
            src={status.qrDataUrl}
            alt="Code QR de jumelage WhatsApp"
            className="size-48 max-w-full rounded-md border border-border object-contain"
          />
          <ol className="min-w-0 grow basis-40 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>Dans WhatsApp sur votre téléphone, ouvrez Appareils connectés.</li>
            <li>Choisissez Connecter un appareil et scannez ce code QR.</li>
          </ol>
        </div>
      )}
      {state === 'passkey_required' && (
        <p role="status" className="text-sm text-muted-foreground">
          WhatsApp demande une clé d’accès pour ce compte. Le jumelage par code QR s’est arrêté.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {(state === 'disconnected' || state === 'error') && (
          <Button size="sm" disabled={busy} onClick={() => void update('pair')}>
            {state === 'error' ? 'Réessayer' : 'Jumeler mon compte WhatsApp'}
          </Button>
        )}
        {state && state !== 'unavailable' && state !== 'disconnected' && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void update('disconnect')}
          >
            {state === 'connecting' || state === 'pairing'
              ? 'Annuler la connexion'
              : 'Déconnecter le compte'}
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
