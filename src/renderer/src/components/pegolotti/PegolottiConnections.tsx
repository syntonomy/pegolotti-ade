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
import { PegolottiBrowserExtensionCard } from './PegolottiBrowserExtensionCard'
import { PegolottiWhatsAppCard } from './PegolottiWhatsAppCard'
import { useTranslate } from '@/i18n/use-translate'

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
  const t = useTranslate()
  const [summary, setSummary] = useState<ConnectionSummary>({ state: 'loading' })

  useEffect(() => {
    let active = true
    let generation = 0
    function refresh(): void {
      const request = (generation += 1)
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
      <PegolottiPageHeader title={t('pegolotti.desktop.322e67682761', 'Connections')} icon={Plug} />
      <PegolottiPageContent className="grid items-start gap-5 @4xl/pego:grid-cols-2">
        <PegolottiWebPairingCard api={api} focusRequest={mobileFocusRequest} />
        <PegolottiBrowserExtensionCard api={api.browserExtension} />
        <PegolottiWhatsAppCard channel={api.whatsApp} />

        <section aria-labelledby="pegolotti-connection-suppliers" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 id="pegolotti-connection-suppliers" className="text-base font-semibold">
              {t('pegolotti.desktop.88292fade977', 'Suppliers')}
            </h2>
            <Button size="sm" variant="outline" onClick={onOpenSuppliers}>
              {t('pegolotti.desktop.b3ffff2d2029', 'Manage suppliers')}{' '}
              <ArrowRight aria-hidden="true" />
            </Button>
          </div>
          <Card size="list">
            <CardContent className="divide-y divide-border px-4">
              {entries.length === 0 && (
                <p role="status" className="py-3 text-sm text-muted-foreground">
                  {summary.state === 'ready'
                    ? t('pegolotti.desktop.b9d05af97e79', 'No suppliers added.')
                    : statusLabel(summary)}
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
                          {t('pegolotti.desktop.30e1945600ec', 'Last collection on')}{' '}
                          {formatPegolottiDate(lastSyncedAt)}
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
            {t('pegolotti.desktop.04b97db23846', 'Assistant')}
          </h2>
          <Card size="sm">
            <CardContent className="flex flex-wrap items-center justify-between gap-4 px-4">
              <div className="flex min-w-0 items-start gap-3">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-secondary text-secondary-foreground">
                  <MessageCircle aria-hidden="true" className="size-4" />
                </span>
                <h3 className="self-center text-sm font-semibold">
                  {t('pegolotti.desktop.8f335eefcebc', 'ChatGPT account')}
                </h3>
              </div>
              <Button size="sm" variant="outline" onClick={onOpenAccountSettings}>
                {t('pegolotti.desktop.0e24af26dd7f', 'Manage account')}{' '}
                <ArrowRight aria-hidden="true" />
              </Button>
            </CardContent>
          </Card>
        </section>

        <section aria-labelledby="pegolotti-connection-modules" className="space-y-3">
          <h2 id="pegolotti-connection-modules" className="text-base font-semibold">
            {t('pegolotti.desktop.d53dc9943af8', 'Extensions and integrations')}
          </h2>
          <Card size="list">
            <CardContent className="divide-y divide-border px-4">
              <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex items-center gap-3">
                  <Blocks aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <h3 className="text-sm font-medium">
                    {t('pegolotti.desktop.5ebfcfdc5604', 'Workspace extensions')}
                  </h3>
                </div>
                <Button size="sm" variant="outline" onClick={onOpenPlugins}>
                  {t('pegolotti.desktop.e5bbef2f82ac', 'Extension catalogue')}
                  <ArrowRight aria-hidden="true" />
                </Button>
              </div>
              {onOpenAgentConnections && (
                <div className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="flex items-center gap-3">
                    <Plug aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    <h3 className="text-sm font-medium">
                      {t('pegolotti.desktop.de59040f142e', 'Services available to agents')}
                    </h3>
                  </div>
                  <Button size="sm" variant="outline" onClick={onOpenAgentConnections}>
                    {t('pegolotti.desktop.c763b6e2f7cd', 'Agent integrations')}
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
