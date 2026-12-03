import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { PegolottiWhatsAppPersonalStatus } from '../../../../shared/pegolotti-whatsapp'

import { useTranslate } from '@/i18n/use-translate'

type PersonalChannel = Pick<
  NonNullable<Window['api']['pegolotti']>['whatsApp'],
  'personalStatus' | 'pairPersonal' | 'disconnectPersonal'
>

export function PegolottiWhatsAppPersonal({
  channel
}: {
  channel: PersonalChannel
}): React.JSX.Element {
  const t = useTranslate()
  const statusLabels: Record<PegolottiWhatsAppPersonalStatus['state'], string> = {
    disconnected: 'Déconnecté',
    connecting: 'Connexion en cours…',
    pairing: 'En attente du scan',
    connected: 'Connecté',
    working: 'L’Assistant prépare sa réponse',
    passkey_required: 'Clé d’accès requise',
    unavailable: 'Indisponible',
    error: t('pegolotti.pairing.4ad3a931a99e', 'Sign-in to verify')
  }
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
    const stopRefresh = installWindowVisibilityInterval({
      run: refresh,
      intervalMs: 1_500,
      slowWhileUnfocused: true
    })
    return () => {
      active = false
      stopRefresh()
    }
  }, [busy, channel])

  async function update(action: 'pair' | 'disconnect'): Promise<void> {
    ++revision.current
    setBusy(true)
    setError(null)
    await finishPegolottiAction(
      async () => {
        try {
          setStatus(
            await (action === 'pair' ? channel.pairPersonal() : channel.disconnectPersonal())
          )
        } catch {
          setError(
            action === 'pair'
              ? 'Impossible de démarrer le jumelage WhatsApp. Réessayez.'
              : 'Impossible de déconnecter le compte WhatsApp. Réessayez.'
          )
        }
      },
      () => {
        setBusy(false)
      }
    )
  }

  const state = status?.state
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">
          {t('pegolotti.pairing.b6e141477dcf', 'Conversation with yourself')}
        </h3>
        <Badge
          variant="outline"
          role="status"
          className={
            state === 'connected' || state === 'working'
              ? 'border-transparent bg-status-success-background text-status-success'
              : undefined
          }
        >
          {state ? statusLabels[state] : t('pegolotti.pairing.499c73aaf371', 'Loading…')}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        {t(
          'pegolotti.pairing.e08ec289ec82',
          'Message yourself on WhatsApp to talk to the Assistant. Keep Pegolotti open to receive replies.'
        )}
      </p>
      {status?.state === 'pairing' && status.qrDataUrl && (
        <div className="flex flex-wrap items-start gap-4">
          <img
            src={status.qrDataUrl}
            alt={t('pegolotti.pairing.a3a515d9c5d2', 'WhatsApp pairing QR code')}
            className="size-48 max-w-full rounded-md border border-border object-contain"
          />
          <ol className="min-w-0 grow basis-40 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>
              {t(
                'pegolotti.pairing.6278fb977126',
                'Open Linked devices in WhatsApp on your phone.'
              )}
            </li>
            <li>
              {t(
                'pegolotti.pairing.2bbe01e1ed58',
                'Choose Connect a device and scan this QR code.'
              )}
            </li>
          </ol>
        </div>
      )}
      {state === 'passkey_required' && (
        <p role="status" className="text-sm text-muted-foreground">
          {t(
            'pegolotti.pairing.cd987bf0a4b8',
            'WhatsApp requires a passkey for this account. QR code pairing stopped.'
          )}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {(state === 'disconnected' || state === 'error') && (
          <Button size="sm" disabled={busy} onClick={() => void update('pair')}>
            {state === 'error'
              ? t('pegolotti.pairing.553534e7b9bd', 'Retry')
              : t('pegolotti.pairing.9a0959b5bd6f', 'Pair my WhatsApp account')}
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
              ? t('pegolotti.pairing.8281b52383ab', 'Cancel connection')
              : t('pegolotti.pairing.61103c47aac1', 'Disconnect account')}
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
