import { useEffect, useState } from 'react'
import {
  ChartNoAxesCombined,
  FileText,
  LogOut,
  MessageCircle,
  Package,
  ShoppingBag
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import {
  PegolottiMobileStatusSchema,
  type PegolottiMobileStatus
} from '../../../../shared/pegolotti-mobile'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type { WebRuntimeClient } from '../runtime/client/web-runtime-client'
import PegolottiWebAssistant from './PegolottiWebAssistant'
import { PegolottiWebActivityButton } from './PegolottiWebActivity'
import { callPegolottiWeb } from './pegolotti-web-rpc'
import WebSupplierDocuments from './WebSupplierDocuments'
import WebSupplierRecords from './WebSupplierRecords'

const routes = [
  { id: 'assistant', title: 'Assistant', Icon: MessageCircle },
  { id: 'prices', title: 'Prix', Icon: ChartNoAxesCombined },
  { id: 'invoices', title: 'Factures', Icon: FileText },
  { id: 'orders', title: 'Commandes', Icon: ShoppingBag },
  { id: 'catalogue', title: 'Catalogue', Icon: Package }
] as const
type Route = (typeof routes)[number]['id']
const mainConversation = 'main-assistant'

export default function PegolottiWebApp({
  client,
  onDisconnect
}: {
  client: WebRuntimeClient
  onDisconnect: () => void
}): React.JSX.Element {
  const [route, setRoute] = useState<Route>('assistant')
  const [recordFocus, setRecordFocus] = useState<{
    client: WebRuntimeClient
    route: Route
    supplierId: PegolottiLiveSupplierId
  }>()
  const [statusOwner, setStatusOwner] = useState<{
    client: WebRuntimeClient
    status: PegolottiMobileStatus | null
  }>()
  const [channelSelection, selectChannel] = useState<{
    client: WebRuntimeClient
    sessionId: string
  }>()
  const [channelRefresh, refreshChannels] = useState(0)
  const status = statusOwner?.client === client ? statusOwner.status : undefined
  const channels = status?.teamChannels ?? []
  const suppliers = status?.suppliers ?? []
  const supplierDirectoryKey = suppliers.map(({ id }) => id).join(',')
  const initialSupplierId =
    recordFocus?.client === client && recordFocus.route === route
      ? recordFocus.supplierId
      : undefined
  const focusedSupplierUnavailable =
    initialSupplierId && !suppliers.some(({ id }) => id === initialSupplierId)
  const recordKey = `${supplierDirectoryKey}:${initialSupplierId ?? ''}`
  const activeChannel =
    channelSelection?.client === client
      ? channels.find((channel) => channel.sessionId === channelSelection.sessionId)
      : undefined

  useEffect(() => {
    const request = new AbortController()
    void callPegolottiWeb(client, 'pegolotti.mobile.status', {}, request.signal)
      .then((raw) => PegolottiMobileStatusSchema.parse(raw))
      .then((result) => {
        if (!request.signal.aborted) {
          setStatusOwner({ client, status: result })
        }
      })
      .catch(() => {
        if (!request.signal.aborted) {
          setStatusOwner({ client, status: null })
        }
      })
    return () => request.abort()
  }, [client, route, channelRefresh])

  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="shrink-0 border-b border-border bg-[var(--pegolotti-ink)] px-4 pt-[env(safe-area-inset-top)] text-[var(--pegolotti-rail-text)]">
        <div className="mx-auto flex min-h-14 max-w-3xl items-center justify-between gap-2">
          <img src="/assets/pegolotti-pwa-icon.png" alt="Pegolotti" className="size-9 rounded-md" />
          <PegolottiWebActivityButton
            client={client}
            onOpenRecord={(next, supplierId) => {
              setRecordFocus(supplierId ? { client, route: next, supplierId } : undefined)
              setRoute(next)
            }}
          />
          <Button
            variant="ghost"
            size="icon"
            className="min-h-11 min-w-11 hover:bg-white/10 hover:text-white"
            aria-label="Déconnecter ce navigateur"
            onClick={onDisconnect}
          >
            <LogOut aria-hidden="true" />
          </Button>
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-hidden">
        <div className={route === 'assistant' ? 'flex h-full min-h-0 flex-col' : 'hidden'}>
          {channels.length > 0 && (
            <div className="mx-auto w-full max-w-3xl shrink-0 border-b border-border px-4 py-2 sm:px-6">
              <Select
                value={activeChannel?.sessionId ?? mainConversation}
                onOpenChange={(open) => {
                  if (open) {
                    refreshChannels((value) => value + 1)
                  }
                }}
                onValueChange={(sessionId) => selectChannel({ client, sessionId })}
              >
                <SelectTrigger aria-label="Conversations" className="min-h-11 w-full sm:w-64">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={mainConversation}>Assistant Pegolotti</SelectItem>
                  {channels.map((channel) => (
                    <SelectItem key={channel.sessionId} value={channel.sessionId}>
                      {channel.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <div hidden={Boolean(activeChannel)} className="min-h-0 flex-1">
            <PegolottiWebAssistant client={client} />
          </div>
          {activeChannel && route === 'assistant' && (
            <div className="min-h-0 flex-1">
              <PegolottiWebAssistant
                key={activeChannel.sessionId}
                client={client}
                channel={activeChannel}
              />
            </div>
          )}
        </div>
        {route !== 'assistant' ? (
          <div className="h-full overflow-y-auto overscroll-contain">
            {!status ? (
              <p role="status" className="p-4 text-sm text-muted-foreground">
                {status === null
                  ? 'Impossible de charger les fournisseurs.'
                  : 'Chargement des fournisseurs…'}
              </p>
            ) : focusedSupplierUnavailable ? (
              <p role="status" className="p-4 text-sm text-muted-foreground">
                Ce fournisseur est indisponible sur ce compagnon.
              </p>
            ) : suppliers.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">
                Aucun fournisseur disponible. Ajoute un fournisseur depuis le bureau Pegolotti.
              </p>
            ) : route === 'orders' || route === 'catalogue' ? (
              <WebSupplierRecords
                key={`${route}:${recordKey}`}
                client={client}
                view={route}
                suppliers={suppliers}
                initialSupplierId={initialSupplierId}
              />
            ) : (
              <WebSupplierDocuments
                key={recordKey}
                client={client}
                view={route}
                suppliers={suppliers}
                initialSupplierId={initialSupplierId}
              />
            )}
          </div>
        ) : null}
      </main>
      <footer className="shrink-0 border-t border-border bg-card px-1 pb-[env(safe-area-inset-bottom)]">
        <nav
          aria-label="Navigation Pegolotti"
          className="mx-auto grid max-w-3xl grid-cols-5 gap-1 py-1.5"
        >
          {routes.map(({ id, title, Icon }) => (
            <Button
              key={id}
              variant={route === id ? 'default' : 'ghost'}
              aria-current={route === id ? 'page' : undefined}
              onClick={() => {
                setRecordFocus(undefined)
                setRoute(id)
              }}
              className="h-auto min-h-12 min-w-0 flex-col gap-1 px-0.5 py-1 text-2xs sm:text-xs"
            >
              <Icon aria-hidden="true" />
              {title}
            </Button>
          ))}
        </nav>
      </footer>
    </div>
  )
}
