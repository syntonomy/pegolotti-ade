import { useEffect, useState } from 'react'
import { ArrowRight, Blocks, MessageCircle, Plug, Store } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import {
  isPegolottiLiveSupplierId,
  type PegolottiConnectionStatus,
  type PegolottiSupplier
} from '../../../../shared/pegolotti'
import { formatPegolottiDate } from './pegolotti-format'
import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from './PegolottiPageHeader'
import { PegolottiWebPairingCard } from './PegolottiWebPairingCard'
import { PegolottiWhatsAppCard } from './PegolottiWhatsAppCard'

type ConnectionSummary =
  | { state: 'loading' | 'unavailable' }
  | { state: 'ready'; suppliers: readonly PegolottiSupplier[] }

const connectionLabels: Record<PegolottiConnectionStatus, string> = {
  needs_login: 'Connexion requise',
  awaiting_login: 'Connexion dans le portail',
  checking: 'Vérification en cours',
  connected: 'Session vérifiée',
  failed: 'Connexion à vérifier'
}

function statusLabel(summary: ConnectionSummary, status?: PegolottiConnectionStatus): string {
  if (summary.state === 'loading') {
    return 'Chargement de l’état…'
  }
  if (summary.state === 'ready') {
    return status ? connectionLabels[status] : 'Session à vérifier'
  }
  return 'État indisponible'
}

export function PegolottiConnections({
  api,
  onOpenSuppliers,
  onOpenPlugins,
  onOpenAccountSettings,
  onOpenAgentConnections,
  mobileFocusRequest
}: {
  api: NonNullable<Window['api']['pegolotti']>
  onOpenSuppliers: () => void
  onOpenPlugins: () => void
  onOpenAccountSettings: () => void
  onOpenAgentConnections?: () => void
  mobileFocusRequest?: number
}): React.JSX.Element {
  const [summary, setSummary] = useState<ConnectionSummary>({ state: 'loading' })

  useEffect(() => {
    let active = true
    let generation = 0
    function refresh(): void {
      const request = ++generation
      void api.supplierRecords('connections').then(
        ({ suppliers }) => {
          if (active && request === generation) {
            setSummary({
              state: 'ready',
              suppliers: suppliers.filter(({ id }) => isPegolottiLiveSupplierId(id))
            })
          }
        },
        () => {
          if (active && request === generation) {
            setSummary({ state: 'unavailable' })
          }
        }
      )
    }
    refresh()
    const unsubscribe = api.onSupplierChange(refresh)
    return () => {
      active = false
      unsubscribe()
    }
  }, [api])

  const entries = summary.state === 'ready' ? summary.suppliers : []

  return (
    <PegolottiPage>
      <PegolottiPageHeader title="Connexions" icon={Plug} />
      <PegolottiPageContent className="grid items-start gap-5 @4xl/pego:grid-cols-2">
        <PegolottiWebPairingCard api={api} focusRequest={mobileFocusRequest} />
        <PegolottiWhatsAppCard channel={api.whatsApp} />

        <section aria-labelledby="pegolotti-connection-suppliers" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="pegolotti-connection-suppliers" className="text-base font-semibold">
              Fournisseurs
            </h2>
            <Button size="sm" variant="outline" onClick={onOpenSuppliers}>
              Gérer les fournisseurs <ArrowRight aria-hidden="true" />
            </Button>
          </div>
          <Card size="list">
            <CardContent className="divide-y divide-border px-4">
              {entries.length === 0 && (
                <p role="status" className="py-3 text-sm text-muted-foreground">
                  {summary.state === 'ready' ? 'Aucun fournisseur ajouté.' : statusLabel(summary)}
                </p>
              )}
              {entries.map(({ id, name, lastSyncedAt, connectionStatus }) => (
                <div key={id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <Store aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    <div className="space-y-1">
                      <h3 className="text-sm font-medium">{name}</h3>
                      {lastSyncedAt && (
                        <p className="text-xs text-muted-foreground">
                          Dernier relevé le {formatPegolottiDate(lastSyncedAt)}
                        </p>
                      )}
                    </div>
                  </div>
                  <Badge
                    variant="outline"
                    role="status"
                    className={
                      connectionStatus === 'connected'
                        ? 'border-transparent bg-status-success-background text-status-success'
                        : undefined
                    }
                  >
                    {statusLabel(summary, connectionStatus)}
                  </Badge>
                </div>
              ))}
            </CardContent>
          </Card>
        </section>

        <section aria-labelledby="pegolotti-connection-assistant" className="space-y-3">
          <h2 id="pegolotti-connection-assistant" className="text-base font-semibold">
            Assistant
          </h2>
          <Card size="sm">
            <CardContent className="flex flex-wrap items-center justify-between gap-4 px-4">
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-secondary text-secondary-foreground">
                  <MessageCircle aria-hidden="true" className="size-4" />
                </span>
                <h3 className="self-center text-sm font-semibold">Compte ChatGPT</h3>
              </div>
              <Button size="sm" variant="outline" onClick={onOpenAccountSettings}>
                Gérer le compte <ArrowRight aria-hidden="true" />
              </Button>
            </CardContent>
          </Card>
        </section>

        <section aria-labelledby="pegolotti-connection-modules" className="space-y-3">
          <h2 id="pegolotti-connection-modules" className="text-base font-semibold">
            Extensions et intégrations
          </h2>
          <Card size="list">
            <CardContent className="divide-y divide-border px-4">
              <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex items-center gap-3">
                  <Blocks aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <h3 className="text-sm font-medium">Extensions de l’espace de travail</h3>
                </div>
                <Button size="sm" variant="outline" onClick={onOpenPlugins}>
                  Catalogue des extensions
                  <ArrowRight aria-hidden="true" />
                </Button>
              </div>
              {onOpenAgentConnections && (
                <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="flex items-center gap-3">
                    <Plug aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    <h3 className="text-sm font-medium">Services accessibles aux agents</h3>
                  </div>
                  <Button size="sm" variant="outline" onClick={onOpenAgentConnections}>
                    Intégrations d’agent
                    <ArrowRight aria-hidden="true" />
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        </section>
      </PegolottiPageContent>
    </PegolottiPage>
  )
}
