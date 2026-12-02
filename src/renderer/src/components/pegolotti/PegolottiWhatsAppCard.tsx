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
  return (
    <section aria-labelledby="pegolotti-whatsapp-heading" className="space-y-3">
      <h2 id="pegolotti-whatsapp-heading" className="text-base font-semibold">
        WhatsApp
      </h2>
      <Card size="sm">
        <CardContent className="px-4">
          <Tabs defaultValue="personal" className="gap-3">
            <TabsList
              aria-label="Mode de connexion WhatsApp"
              className="h-auto max-w-full flex-wrap"
            >
              <TabsTrigger value="personal">Compte personnel</TabsTrigger>
              <TabsTrigger value="agent">API Agents</TabsTrigger>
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
    refresh()
    const refreshTimer = window.setInterval(refresh, 5_000)
    return () => {
      current = false
      window.clearInterval(refreshTimer)
    }
  }, [channel])

  async function update(action: () => Promise<PegolottiWhatsAppStatus>): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      setStatus(await action())
      setKey('')
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message.replace(/^.*Error: /, '')
          : 'La connexion WhatsApp n’a pas pu être modifiée.'
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Assistant Pegolotti sur WhatsApp</h3>
        <Badge variant="outline" role="status">
          {status === null ? 'Chargement…' : statusLabels[status]}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        Échangez avec l’Assistant dans une discussion dédiée pendant que Pegolotti est ouvert. Les
        messages de cette discussion transitent par Meta.
      </p>
      {needsKey && (
        <form
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault()
            void update(() => channel.connect(key.trim()))
          }}
        >
          <Label htmlFor="pegolotti-whatsapp-key">Clé API de votre agent WhatsApp</Label>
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
              Connecter WhatsApp
            </Button>
            <Button
              size="sm"
              variant="link"
              type="button"
              onClick={() => void window.api.shell.openUrl(PEGOLOTTI_WHATSAPP_SETUP_URL)}
            >
              Où trouver la clé ?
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
          Déconnecter WhatsApp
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
