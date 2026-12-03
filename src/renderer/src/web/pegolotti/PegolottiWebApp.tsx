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

import { useTranslate, type Translate } from '@/i18n/use-translate'

function getPegolottiWebRoutes(t: Translate) {
  return [
    {
      id: 'assistant',
      title: t('pegolotti.web.1d8f80c827ac', 'Assistant'),
      Icon: MessageCircle
    },
    {
      id: 'prices',
      title: t('pegolotti.web.94e5d1fa8a6a', 'Price'),
      Icon: ChartNoAxesCombined
    },
    {
      id: 'invoices',
      title: t('pegolotti.web.930f9bf5183c', 'Invoices'),
      Icon: FileText
    },
    {
      id: 'orders',
      title: t('pegolotti.web.b45ea868b3d6', 'Orders'),
      Icon: ShoppingBag
    },
    {
      id: 'catalogue',
      title: t('pegolotti.web.6bf878665a9c', 'Catalogue'),
      Icon: Package
    }
  ] as const
}
type Route = ReturnType<typeof getPegolottiWebRoutes>[number]['id']
const mainConversation = 'main-assistant'

export default function PegolottiWebApp({
  client,
  onDisconnect
}: {
  client: WebRuntimeClient
  onDisconnect: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const routes = getPegolottiWebRoutes(t)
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
          <img
            src="/assets/pegolotti-pwa-icon.png"
            alt={t('pegolotti.web.018ce92b23bc', 'Pegolotti')}
            className="size-9 rounded-md"
          />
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
            aria-label={t('pegolotti.web.62d3d9b1123c', 'Disconnect this browser')}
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
                <SelectTrigger
                  aria-label={t('pegolotti.web.8363336077cb', 'Conversations')}
                  className="min-h-11 w-full sm:w-64"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={mainConversation}>
                    {t('pegolotti.web.3fb7587a7008', 'Pegolotti assistant')}
                  </SelectItem>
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
          <div className="scrollbar-sleek h-full overflow-y-auto overscroll-contain">
            {!status ? (
              <p role="status" className="p-4 text-sm text-muted-foreground">
                {status === null
                  ? t('pegolotti.web.1c3b99e4841d', 'Could not load suppliers.')
                  : t('pegolotti.web.8801e9d838b5', 'Loading suppliers…')}
              </p>
            ) : focusedSupplierUnavailable ? (
              <p role="status" className="p-4 text-sm text-muted-foreground">
                {t('pegolotti.web.3b3aa8e93ce4', 'This supplier is unavailable on this companion.')}
              </p>
            ) : suppliers.length === 0 ? (
              <p className="p-4 text-sm text-muted-foreground">
                {t(
                  'pegolotti.web.c8edd9ae222f',
                  'No suppliers available. Add a supplier from the Pegolotti desktop.'
                )}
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
          aria-label={t('pegolotti.web.78ed614b4988', 'Pegolotti navigation')}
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
