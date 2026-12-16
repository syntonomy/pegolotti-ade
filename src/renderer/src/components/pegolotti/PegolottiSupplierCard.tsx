import { Box, ChevronRight, MessageSquare, RefreshCw, Store } from 'lucide-react'
import { useContext, useState, type ReactNode } from 'react'
import { usePegolottiExpertMode } from '@/app-shell/use-pegolotti-expert-mode'
import { SupplierInvoiceCadence } from '@/components/automations/details/SupplierInvoiceCadence'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardHeader } from '@/components/ui/card'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  isPegolottiConnectorId,
  isPegolottiLiveSupplierId,
  type PegolottiSupplier
} from '../../../../shared/pegolotti'
import { PegolottiSupplierHome } from './conversations/PegolottiSupplierHome'
import type { PegolottiSupplierOverviewRecords } from '../../../../shared/pegolotti-supplier-records'
import { PegolottiAgentButton } from './PegolottiAgentButton'
import { PegolottiChatButton } from './PegolottiChatButton'
import { PegolottiSupplierConditions } from './PegolottiSupplierConditions'
import { PegolottiSupplierConnection } from './PegolottiSupplierConnection'
import { PegolottiSupplierCapabilities } from './PegolottiSupplierCapabilities'
import {
  PegolottiSupplierCredentials,
  usePegolottiSupplierCredentialStatus
} from './PegolottiSupplierCredentials'
import { PegolottiSupplierLoginChallenges } from './PegolottiSupplierLoginChallenges'
import { PegolottiConnectorReview } from './PegolottiConnectorReview'
import { PegolottiSupplierQualityNotice } from './PegolottiSupplierQualityNotice'
import {
  PegolottiSupplierOverview,
  PegolottiSupplierRecordPreview,
  SupplierCataloguePreview
} from './PegolottiSupplierOverview'
import { PegolottiSupplierWorkSection } from './PegolottiSupplierWorkSection'
import { PegolottiBusinessWorkspace } from './pegolotti-business-workspace'
import { useTranslate } from '@/i18n/use-translate'

export type SupplierAction = 'sync' | 'agent' | 'connect' | 'checkConnection' | 'importInvoices'

export function PegolottiSupplierCard({
  supplier,
  reviewPending,
  profileTab,
  openConditions,
  openImports,
  focusConnection,
  records,
  invoiceRevision,
  pending,
  invoiceImport,
  connectorLifecycle,
  onConnect,
  onCheckConnection,
  onSync,
  onOpenChat,
  onOpenConnectorConversation,
  onOpenAgent
}: {
  supplier: PegolottiSupplier
  reviewPending?: boolean
  /** Set by a supplier conversation, whose own tabs choose the part shown. */
  profileTab?: string
  openConditions?: boolean
  openImports?: boolean
  focusConnection?: boolean
  records?: PegolottiSupplierOverviewRecords
  invoiceRevision?: number
  pending: SupplierAction | undefined
  invoiceImport?: ReactNode
  connectorLifecycle?: ReactNode
  onConnect: () => void
  onCheckConnection: () => void
  onSync: () => void
  onOpenChat?: () => void
  onOpenConnectorConversation?: () => void
  onOpenAgent?: () => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [tab, setTab] = useState(
    openConditions ? 'conditions' : openImports ? 'imports' : 'overview'
  )
  const { expertMode } = usePegolottiExpertMode()
  const workspace = useContext(PegolottiBusinessWorkspace)
  const api = window.api?.pegolotti
  const { id, name, description, connector } = supplier
  const supplierId = isPegolottiLiveSupplierId(id) ? id : null
  const archived = supplier.connectorArchived === true
  const active = Boolean(supplierId && !archived)
  const hasCatalogue = active && connector?.catalogue !== 'unavailable'
  const connection =
    active && connector?.session !== 'unavailable'
      ? (supplier.connectionStatus ?? 'needs_login')
      : null
  const credentials = usePegolottiSupplierCredentialStatus(connection ? supplierId : null)
  const collecting = pending === 'sync' || supplier.status === 'running'
  const syncDisabled = Boolean(pending || supplier.portalBusy || collecting)
  const orderCount = records?.orderCount ?? 0
  const invoiceCount = records?.invoiceCount ?? 0
  const collectionError =
    supplier.error && supplier.error !== supplier.connectionError ? supplier.error : undefined
  const tabs = [
    {
      value: 'overview',
      label: t('pegolotti.suppliers.f4e41074bed2', 'Preview'),
      available: true
    },
    {
      value: 'catalogue',
      label: t('pegolotti.suppliers.573311e313a4', 'Catalogue'),
      available: hasCatalogue
    },
    {
      value: 'orders',
      label: t('pegolotti.suppliers.3cfde4e64c78', 'Orders'),
      available: Boolean(supplierId)
    },
    {
      value: 'invoices',
      label: t('pegolotti.suppliers.c52d21fa9178', 'Invoices'),
      available: Boolean(supplierId)
    },
    {
      value: 'imports',
      label: t('pegolotti.suppliers.6129fdda1678', 'Imports'),
      available: active
    },
    {
      value: 'conditions',
      label: t('pegolotti.suppliers.d522dc65b47f', 'Terms'),
      available: active
    },
    {
      value: 'settings',
      label: t('pegolotti.suppliers.5ea38511dacd', 'Settings'),
      available: active && Boolean(connector || expertMode || connection)
    }
  ].filter(({ available }) => available)
  const wanted = profileTab ?? tab
  const selected = tabs.some(({ value }) => value === wanted) ? wanted : 'overview'
  const panelClass = 'min-w-0 space-y-4 p-4 @md/pego:p-5'

  return (
    <Card className="gap-0 border-border py-0 shadow-xs">
      <CardHeader className="flex flex-wrap items-start justify-between gap-4 px-4 py-5 @md/pego:px-5">
        <div className="flex min-w-0 flex-1 basis-64 items-start gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-muted">
            <Store aria-hidden="true" className="size-5" />
          </span>
          <div className="min-w-0 space-y-1">
            <h2 className="text-xl font-semibold wrap-anywhere">{name}</h2>
            <p className="text-sm text-muted-foreground">{description}</p>
          </div>
        </div>
        {connection ? (
          <PegolottiSupplierConnection
            inHeader
            supplierName={name}
            status={connection}
            error={supplier.connectionError}
            portalBusy={supplier.portalBusy}
            hasCollected={Boolean(supplier.lastSyncedAt)}
            firstRunInProgress={supplier.status === 'running' && !supplier.lastSyncedAt}
            pending={pending}
            focusRequested={focusConnection}
            onConnect={onConnect}
            onCheckConnection={onCheckConnection}
            onViewImports={() => setTab('imports')}
            onRememberCredentials={
              credentials.status?.vault === 'available' && !credentials.status.saved
                ? () => setTab('settings')
                : undefined
            }
          />
        ) : (
          <Badge variant="outline">
            {archived
              ? t('pegolotti.suppliers.eb930ee556a4', 'Removed')
              : supplier.invoiceImport === 'manual'
                ? t('pegolotti.suppliers.b45589c0180a', 'Manual import')
                : t('pegolotti.suppliers.2c25886d83e2', 'Portal unavailable')}
          </Badge>
        )}
      </CardHeader>
      <Tabs value={selected} onValueChange={setTab} className="min-w-0 gap-0">
        <TabsList
          variant="line"
          aria-label={t('pegolotti.suppliers.a2462e30bc39', 'Supplier sheet')}
          className="h-auto w-full flex-row! flex-wrap justify-start gap-x-2 gap-y-0 border-b border-border px-4 py-0 @md/pego:px-5"
        >
          {tabs.map(({ value, label }) => (
            <TabsTrigger
              key={value}
              value={value}
              className="h-10 w-auto! flex-none justify-center! rounded-none border-b-2 px-2 after:hidden data-[state=active]:border-b-foreground!"
            >
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="overview" className={panelClass}>
          {profileTab && supplierId && api ? (
            <PegolottiSupplierHome
              api={api}
              supplierId={supplierId}
              hasCatalogue={hasCatalogue}
              recentOrders={records?.recentOrders}
              orderCount={orderCount}
            />
          ) : (
            <PegolottiSupplierOverview
              supplier={supplier}
              orderCount={orderCount}
              invoiceCount={invoiceCount}
              onOpenTab={setTab}
            />
          )}
          {active && supplierId && <PegolottiSupplierQualityNotice supplierId={supplierId} />}
          <div className="flex flex-wrap gap-2 empty:hidden">
            {archived && connectorLifecycle}
            {onOpenConnectorConversation && (
              <Button type="button" variant="ghost" onClick={onOpenConnectorConversation}>
                <MessageSquare aria-hidden="true" />
                {t('pegolotti.connectorRequests.conversation', 'Connector conversation')}
              </Button>
            )}
            {active &&
              !reviewPending &&
              connection === 'connected' &&
              isPegolottiConnectorId(id) &&
              api?.requestConnectorReview && (
                <PegolottiConnectorReview
                  supplierId={id}
                  supplierName={name}
                  request={api.requestConnectorReview}
                  disabled={Boolean(pending || supplier.portalBusy)}
                />
              )}
            {supplierId && active && workspace && (
              <Button
                type="button"
                variant="outline"
                onClick={() => workspace.openSupplierWorld({ supplierId, name })}
              >
                <Box aria-hidden="true" /> {t('pegolotti.suppliers.accef4ef4e9f', '3D view')}
              </Button>
            )}
            {active && onOpenChat && api?.prepareSuppliersAssistant && (
              <PegolottiAgentButton
                name="Suivre avec l’agent"
                iconOnly
                role="suppliers"
                prepare={api.prepareSuppliersAssistant}
                onOpened={onOpenChat}
                draft={{
                  text: `Où en est le dernier relevé de ${name} ?`,
                  context: `Consulte le relevé exact avec etat_releve_fournisseur et ${JSON.stringify({ fournisseur: id })}. Indique l’étape et les actions utiles.`
                }}
              />
            )}
          </div>
        </TabsContent>
        {supplierId && hasCatalogue && (
          <TabsContent value="catalogue" className={panelClass}>
            <SupplierCataloguePreview supplierId={supplierId} />
          </TabsContent>
        )}
        {supplierId && (
          <>
            <TabsContent value="orders" className={panelClass}>
              <PegolottiSupplierRecordPreview
                supplierId={supplierId}
                record="orders"
                count={orderCount}
                orderSource={supplier.orderSource}
                records={records?.recentOrders}
              />
            </TabsContent>
            <TabsContent value="invoices" className={panelClass}>
              <PegolottiSupplierRecordPreview
                supplierId={supplierId}
                record="invoices"
                count={invoiceCount}
                records={records?.recentInvoices}
              />
            </TabsContent>
          </>
        )}
        {supplierId && active && (
          <>
            <TabsContent value="imports" className={panelClass}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h3 className="font-semibold">
                  {t('pegolotti.suppliers.17d48847c2bd', 'Imports and collections')}
                </h3>
                <div className="flex flex-wrap items-center gap-2 empty:hidden">
                  {invoiceImport}
                  {(connection === 'connected' || collecting) && (
                    <Button size="sm" disabled={syncDisabled} onClick={onSync}>
                      {collecting ? <LoadingSpinner /> : <RefreshCw aria-hidden="true" />}
                      {collecting
                        ? t('pegolotti.suppliers.cf099851afa0', 'Collecting…')
                        : t('pegolotti.suppliers.a73854fe6930', 'Start a collection')}
                    </Button>
                  )}
                </div>
              </div>
              <PegolottiSupplierWorkSection
                supplierId={supplierId}
                supplier={supplier}
                collectionError={collectionError}
                priceCount={records?.priceCount ?? 0}
                priceObservedAt={records?.latestPrice}
                orderCount={orderCount}
                detailedOrderCount={records?.detailedOrderCount ?? 0}
                invoiceCount={invoiceCount}
                invoiceRevision={invoiceRevision}
              />
              {supplier.invoiceImport === 'portal' && api?.invoiceCadence && (
                <Collapsible className="rounded-md border border-border">
                  <CollapsibleTrigger variant="row" className="justify-start gap-2 px-3">
                    <ChevronRight
                      aria-hidden="true"
                      className="size-4 text-muted-foreground group-data-[state=open]:rotate-90"
                    />
                    {t('pegolotti.suppliers.789c70927cea', 'PDF download frequency')}
                  </CollapsibleTrigger>
                  <CollapsibleContent className="px-3 pb-3">
                    <SupplierInvoiceCadence
                      api={api}
                      supplierId={supplierId}
                      expertMode={expertMode}
                    />
                  </CollapsibleContent>
                </Collapsible>
              )}
            </TabsContent>
            <TabsContent value="conditions" className={panelClass}>
              <PegolottiSupplierConditions
                supplierId={supplierId}
                onOpenChat={workspace?.inMainAssistant ? undefined : onOpenChat}
              />
            </TabsContent>
            <TabsContent value="settings" className={panelClass}>
              <PegolottiSupplierCapabilities supplier={supplier} />
              {connection && (
                <PegolottiSupplierCredentials
                  supplierId={supplierId}
                  supplierName={name}
                  status={credentials.status}
                  onStatusChange={credentials.setStatus}
                  onRefresh={credentials.refresh}
                />
              )}
              {connection && <PegolottiSupplierLoginChallenges supplierId={supplierId} />}
              <div className="flex flex-wrap gap-2 empty:hidden">
                {connectorLifecycle}
                {onOpenAgent && (
                  <PegolottiChatButton
                    label={t('pegolotti.suppliers.5057c2591584', 'Open Monitoring Agent')}
                    disabled={Boolean(pending)}
                    pending={pending === 'agent'}
                    onClick={() => void onOpenAgent()}
                  />
                )}
              </div>
            </TabsContent>
          </>
        )}
      </Tabs>
    </Card>
  )
}
