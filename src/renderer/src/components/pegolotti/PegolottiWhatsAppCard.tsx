import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  PEGOLOTTI_WHATSAPP_SETUP_URL,
  type PegolottiWhatsAppStatus
} from '../../../../shared/pegolotti-whatsapp'
import { PegolottiWhatsAppPersonal } from './PegolottiWhatsAppPersonal'
import { useTranslate } from '@/i18n/use-translate'

type WhatsAppCardProps = {
  channel: NonNullable<Window['api']['pegolotti']>['whatsApp']
}

const statusLabels: Record<PegolottiWhatsAppStatus, string> = {
  disconnected: 'Déconnecté',
  listening: 'Prêt à recevoir',
  working: 'L’Assistant prépare sa réponse',
  message_failed: 'Dernier message sans réponse',
  temporarily_unavailable: 'Connexion à vérifier',
  key_rejected: 'Clé refusée par WhatsApp'
}

export function PegolottiWhatsAppCard({ channel }: WhatsAppCardProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <section aria-labelledby="pegolotti-whatsapp-heading" className="space-y-3">
      <h2 id="pegolotti-whatsapp-heading" className="text-base font-semibold">
        {t('pegolotti.pairing.ec0257ae745f', 'WhatsApp')}
      </h2>
      <Card size="sm">
        <CardContent className="px-4">
          <Tabs defaultValue="personal" className="gap-3">
            <TabsList
              aria-label={t('pegolotti.pairing.33b441f891c2', 'WhatsApp connection mode')}
              className="h-auto max-w-full flex-wrap"
            >
              <TabsTrigger value="personal">
                {t('pegolotti.pairing.3c8af62674d6', 'Personal account')}
              </TabsTrigger>
              <TabsTrigger value="agent">
                {t('pegolotti.pairing.5f3f89a7455d', 'Agents API')}
              </TabsTrigger>
            </TabsList>
            <TabsContent value="personal">
              <PegolottiWhatsAppPersonal channel={channel} />
            </TabsContent>
            <TabsContent value="agent">
              <PegolottiWhatsAppAgentApi channel={channel} />
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </section>
  )
}

function PegolottiWhatsAppAgentApi({ channel }: WhatsAppCardProps): React.JSX.Element {
  const t = useTranslate()
  const [status, setStatus] = useState<PegolottiWhatsAppStatus | null>(null)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const needsKey = status === 'disconnected' || status === 'key_rejected'

  useEffect(() => {
    let current = true
    function refresh(): void {
      void channel.status().then(
        (next) => {
          if (current) {
            setStatus(next)
          }
        },
        () => {
          if (current) {
            setError('L’état de la connexion WhatsApp est indisponible.')
          }
        }
      )
    }
    const stopRefresh = installWindowVisibilityInterval({
      run: refresh,
      intervalMs: 5_000,
      slowWhileUnfocused: true
    })
    return () => {
      current = false
      stopRefresh()
    }
  }, [channel])

  async function update(action: () => Promise<PegolottiWhatsAppStatus>): Promise<void> {
    setBusy(true)
    setError(null)
    await finishPegolottiAction(
      async () => {
        try {
          setStatus(await action())
          setKey('')
        } catch (reason) {
          setError(
            reason instanceof Error
              ? reason.message.replace(/^.*Error: /, '')
              : 'La connexion WhatsApp n’a pas pu être modifiée.'
          )
        }
      },
      () => {
        setBusy(false)
      }
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">
          {t('pegolotti.pairing.4c3af0eefe15', 'Pegolotti assistant on WhatsApp')}
        </h3>
        <Badge variant="outline" role="status">
          {status === null ? t('pegolotti.pairing.b6e3176c551c', 'Loading…') : statusLabels[status]}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        {t(
          'pegolotti.pairing.6e341cff8e4a',
          'Talk to the Assistant in a dedicated conversation while Pegolotti is open. Messages in this conversation pass through Meta.'
        )}
      </p>
      {needsKey && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault()
            void update(() => channel.connect(key.trim()))
          }}
        >
          <Label htmlFor="pegolotti-whatsapp-key">
            {t('pegolotti.pairing.58d85441e7b1', "Your WhatsApp agent's API key")}
          </Label>
          <Input
            id="pegolotti-whatsapp-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            maxLength={4096}
            onChange={(event) => setKey(event.target.value)}
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={busy || !key.trim()}>
              {t('pegolotti.pairing.05b405611e70', 'Connect WhatsApp')}
            </Button>
            <Button
              size="sm"
              variant="link"
              type="button"
              onClick={(event) =>
                openAppHttpLink(PEGOLOTTI_WHATSAPP_SETUP_URL, { event, destination: 'system' })
              }
            >
              {t('pegolotti.pairing.d1f85f9faa5b', 'Where can I find the key?')}
            </Button>
          </div>
        </form>
      )}
      {status !== 'disconnected' && status !== null && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void update(channel.disconnect)}
        >
          {t('pegolotti.pairing.35d08c5c4b5d', 'Disconnect WhatsApp')}
        </Button>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
