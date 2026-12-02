import { useCallback, useEffect, useRef, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useMountedRef } from '@/hooks/useMountedRef'
import type { PegolottiInvoiceFocus } from '@/app-shell/pegolotti-navigation-intent'
import {
  isPegolottiAutomatedSupplierId,
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiPriceFocus,
  type PegolottiSupplier,
  type PegolottiSupplierId
} from '../../../../shared/pegolotti'
import type {
  PegolottiSupplierRecords,
  PegolottiSupplierRecordsView
} from '../../../../shared/pegolotti-supplier-records'
import type { PegolottiMetroInvoiceBackfill } from '../../../../shared/pegolotti-metro-invoice-backfill'
import type { PegolottiInvoiceFilters } from '../../../../shared/pegolotti-invoice-record-filters'
import type { PegolottiAssistantViewFilters } from '../../../../shared/pegolotti-assistant-view'
import type { PegolottiConnectorRequestCard } from '../../../../shared/pegolotti-connector-request-card'
import { PegolottiRecordView } from './PegolottiRecordView'
import { PegolottiInvoiceImportMenu } from './PegolottiInvoiceImportMenu'
import { PegolottiInvoicePreview } from './PegolottiInvoicePreview'
import { PegolottiManualInvoiceImport } from './PegolottiManualInvoiceImport'
import { PegolottiMetroInvoiceProgress } from './PegolottiMetroInvoiceProgress'
import { PegolottiOrdersView } from './PegolottiOrdersView'
import { PegolottiSupplierCard, type SupplierAction } from './PegolottiSupplierCard'
import { PegolottiSuppliers, type PegolottiSupplierFilter } from './PegolottiSuppliers'
import { PegolottiPage, PegolottiPageContent } from './PegolottiPageHeader'
import { PegolottiSupplierRecordsHeader } from './PegolottiSupplierRecordsHeader'
import { PegolottiConnectorRequest } from './PegolottiConnectorRequest'
import { PegolottiConnectorLifecycle } from './PegolottiConnectorLifecycle'
import { usePegolottiInvoiceOpening } from './use-pegolotti-invoice-opening'
import { formatPegolottiInvoiceTitle } from './pegolotti-format'

const actionErrorMessages: Record<SupplierAction, string> = {
  sync: 'La synchronisation a échoué. Réessayez.',
  agent: 'L’agent n’a pas pu être ouvert.',
  connect: 'Le portail fournisseur n’a pas pu être ouvert. Réessayez.',
  checkConnection: 'La connexion au portail n’a pas pu être vérifiée. Réessayez.',
  importInvoices: 'Les PDF n’ont pas pu être importés. Réessayez.'
}

export function PegolottiHome({
  api,
  view,
  initialSupplier,
  initialSupplierQuery,
  initialSupplierFilter,
  initialConditions,
  initialConnection,
  initialImports,
  initialOrderId,
  initialInvoiceFocus,
  initialInvoiceFilters,
  initialScreenFilters,
  initialPriceFocus,
  initialConnectorRequest,
  expertMode,
  onOpenChat,
  onOpenSupplierAgent
}: {
  api: NonNullable<Window['api']['pegolotti']>
  view: PegolottiSupplierRecordsView
  initialSupplier?: PegolottiLiveSupplierId
  initialSupplierQuery?: string
  initialSupplierFilter?: PegolottiSupplierFilter
  initialConditions?: PegolottiLiveSupplierId
  initialConnection?: PegolottiLiveSupplierId
  initialImports?: PegolottiLiveSupplierId
  initialOrderId?: string
  initialInvoiceFocus?: PegolottiInvoiceFocus
  initialInvoiceFilters?: PegolottiInvoiceFilters
  initialScreenFilters?: PegolottiAssistantViewFilters
  initialPriceFocus?: PegolottiPriceFocus
  initialConnectorRequest?: PegolottiConnectorRequestCard
  expertMode: boolean
  onOpenChat: () => void
  onOpenSupplierAgent: (id: PegolottiSupplierId, name: string) => Promise<void>
}): React.JSX.Element {
  const [recordsState, setRecordsState] = useState<{
    data: PegolottiSupplierRecords
    refreshedDay: string
    revision: number
  } | null>(null)
  const records = recordsState?.data
  const [metroBackfill, setMetroBackfill] = useState<PegolottiMetroInvoiceBackfill | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [pending, setPending] = useState<Partial<Record<PegolottiSupplierId, SupplierAction>>>({})
  const invoices = records?.view === 'invoices' ? records.invoices : undefined
  const {
    openInvoice,
    openInvoiceReview,
    openingInvoice,
    invoiceError,
    orderInvoiceError,
    invoicePreview,
    focusedInvoiceUnavailable,
    closeInvoicePreview,
    restoreInvoiceFocus
  } = usePegolottiInvoiceOpening(api, initialInvoiceFocus, initialSupplier, invoices)
  const supplierActions = useRef(new Set<PegolottiSupplierId>())
  const mounted = useMountedRef()
  const latestRefresh = useRef(0)
  const suppliers = records?.suppliers.filter(({ id }) => isPegolottiLiveSupplierId(id)) ?? []
  const supplierNames = new Map(suppliers.map((supplier) => [supplier.id, supplier.name]))
  const previewInvoice =
    invoicePreview &&
    (invoicePreview.document ?? invoices?.find(({ id }) => id === invoicePreview.id))
  const orders =
    records?.view === 'orders'
      ? records.orders.filter(({ supplierId }) => supplierNames.has(supplierId))
      : []
  const manualInvoiceSuppliers = suppliers.flatMap(
    ({ id, name, invoiceImport, connectorArchived }) =>
      !connectorArchived && invoiceImport === 'manual' && isPegolottiLiveSupplierId(id)
        ? [{ id, name, disabled: Boolean(pending[id]) }]
        : []
  )
  const showMetroBackfill = view === 'suppliers' || view === 'invoices'
  const loadPriceFocus = useCallback(
    (focus: PegolottiPriceFocus) =>
      'source' in focus ? api.documentPriceMovement(focus) : api.portalPriceMovement(focus),
    [api]
  )
  const refresh = useCallback(async () => {
    const request = ++latestRefresh.current
    const [recordsResult, backfillResult] = await Promise.allSettled([
      api.supplierRecords(view),
      showMetroBackfill ? api.metroInvoiceBackfill?.() : null
    ])
    if (!mounted.current || request !== latestRefresh.current) {
      return
    }
    if (recordsResult.status === 'fulfilled') {
      setRecordsState({
        data: recordsResult.value,
        refreshedDay: new Date().toDateString(),
        revision: request
      })
      setLoadError(false)
    } else {
      setLoadError(true)
    }
    setMetroBackfill(backfillResult.status === 'fulfilled' ? (backfillResult.value ?? null) : null)
  }, [api, mounted, showMetroBackfill, view])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const refreshVisible = (): void => {
      if (document.visibilityState === 'visible') {
        void refresh()
      }
    }
    void refresh()
    const unsubscribe = api.onSupplierChange(() => {
      timer ??= setTimeout(() => {
        timer = undefined
        refreshVisible()
      }, 200)
    })
    document.addEventListener('visibilitychange', refreshVisible)
    return () => {
      clearTimeout(timer)
      unsubscribe()
      document.removeEventListener('visibilitychange', refreshVisible)
    }
  }, [api, refresh])

  async function runSupplierAction(
    id: PegolottiSupplierId,
    action: SupplierAction,
    run: () => Promise<unknown>
  ): Promise<void> {
    if (supplierActions.current.has(id)) {
      return
    }
    supplierActions.current.add(id)
    setPending((current) => ({ ...current, [id]: action }))
    try {
      await run()
    } catch {
      if (mounted.current) {
        toast.error(actionErrorMessages[action], { closeButton: true })
      }
    } finally {
      if (mounted.current) {
        await refresh()
      }
      supplierActions.current.delete(id)
      if (mounted.current) {
        setPending((current) => ({ ...current, [id]: undefined }))
      }
    }
  }

  function importInvoices(id: PegolottiLiveSupplierId): void {
    void runSupplierAction(id, 'importInvoices', async () => {
      const { cancelled, imported, duplicates, rejected } = await api.importInvoices(id)
      if (cancelled) {
        return
      }
      const summary = [
        imported && `${imported} PDF ${imported === 1 ? 'importé' : 'importés'}`,
        duplicates && `${duplicates} PDF déjà ${duplicates === 1 ? 'présent' : 'présents'}`,
        rejected && `${rejected} ${rejected === 1 ? 'fichier refusé' : 'fichiers refusés'}`
      ]
        .filter(Boolean)
        .join(' · ')
      if (rejected) {
        toast.warning(summary)
      } else if (summary) {
        toast.success(summary)
      }
    })
  }

  function invoiceImportControl(supplier: PegolottiSupplier): React.JSX.Element | null {
    const { id, invoiceImport } = supplier
    if (invoiceImport !== 'manual' || !isPegolottiLiveSupplierId(id)) {
      return null
    }
    return (
      <PegolottiManualInvoiceImport
        primary={!isPegolottiAutomatedSupplierId(id)}
        importing={pending[id] === 'importInvoices'}
        disabled={Boolean(pending[id]) || Object.values(pending).includes('importInvoices')}
        onImport={() => importInvoices(id)}
      />
    )
  }

  function renderSupplierDetails(supplier: PegolottiSupplier): React.JSX.Element {
    const { id } = supplier
    return (
      <PegolottiSupplierCard
        key={id}
        supplier={supplier}
        openConditions={initialConditions === id}
        openImports={initialImports === id}
        focusConnection={initialConnection === id}
        connectorLifecycle={
          <PegolottiConnectorLifecycle
            api={api}
            supplier={supplier}
            expertMode={expertMode}
            onArchived={refresh}
          />
        }
        records={
          records?.view === 'suppliers'
            ? records.overview.find(({ supplierId }) => supplierId === id)
            : undefined
        }
        metroBackfill={id === 'metro' ? metroBackfill : null}
        invoiceRevision={recordsState?.revision}
        pending={pending[id]}
        invoiceImport={invoiceImportControl(supplier)}
        onConnect={() => void runSupplierAction(id, 'connect', () => api.connect(id))}
        onCheckConnection={() =>
          void runSupplierAction(id, 'checkConnection', () => api.checkConnection(id))
        }
        onSync={() => void runSupplierAction(id, 'sync', () => api.sync(id))}
        onOpenChat={onOpenChat}
        onOpenAgent={
          expertMode
            ? () => runSupplierAction(id, 'agent', () => onOpenSupplierAgent(id, supplier.name))
            : undefined
        }
      />
    )
  }

  return (
    <PegolottiPage>
      <PegolottiSupplierRecordsHeader api={api} view={view} onOpenChat={onOpenChat}>
        {view === 'suppliers' && api.requestConnector && (
          <PegolottiConnectorRequest
            key={initialConnectorRequest?.task.taskId}
            initial={initialConnectorRequest}
            request={api.requestConnector}
            inspect={api.inspectConnectorCandidate}
            onOpenChat={onOpenChat}
          />
        )}
        {view === 'invoices' && (
          <PegolottiInvoiceImportMenu
            suppliers={manualInvoiceSuppliers}
            importing={Object.values(pending).includes('importInvoices')}
            onImport={importInvoices}
          />
        )}
      </PegolottiSupplierRecordsHeader>
      <PegolottiPageContent className="flex flex-col gap-4">
        {loadError && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/25 px-3 py-2.5">
            <p className="flex items-center gap-2 text-sm text-destructive" role="alert">
              <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
              Le suivi fournisseurs est momentanément indisponible.
            </p>
            <Button variant="outline" size="sm" onClick={() => void refresh()}>
              Réessayer
            </Button>
          </div>
        )}

        {!records && !loadError && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <LoadingSpinner className="size-4" /> Chargement des fournisseurs…
          </p>
        )}

        {view === 'invoices' && metroBackfill && (
          <PegolottiMetroInvoiceProgress backfill={metroBackfill} />
        )}
        {focusedInvoiceUnavailable && (
          <p role="status" className="text-sm text-muted-foreground">
            La facture liée à cette activité est indisponible.
          </p>
        )}

        {records?.view === 'suppliers' && (
          <PegolottiSuppliers
            suppliers={suppliers}
            initialSupplier={initialSupplier}
            initialQuery={initialSupplierQuery}
            initialFilter={initialSupplierFilter}
            renderDetails={renderSupplierDetails}
          />
        )}
        {records?.view === 'orders' && (
          <PegolottiOrdersView
            orders={orders}
            supplierNames={supplierNames}
            initialSupplier={initialSupplier}
            initialOrderId={initialOrderId}
            initialScreenFilters={initialScreenFilters}
            openingInvoice={openingInvoice}
            orderInvoiceError={orderInvoiceError}
            assistant={{ prepare: api.prepareOrdersAssistant, onOpened: onOpenChat }}
            onOpenInvoice={(invoiceId, page, supplierId) =>
              void openInvoice(invoiceId, 'order', page, supplierId)
            }
          />
        )}
        {recordsState && (view === 'prices' || view === 'invoices') && (
          <PegolottiRecordView
            suppliers={suppliers}
            initialSupplier={initialSupplier}
            initialInvoiceFilters={initialInvoiceFilters}
            initialScreenFilters={initialScreenFilters}
            loadPriceMovements={api.priceMovements}
            loadPriceSeries={api.priceSeries}
            initialPriceFocus={initialPriceFocus}
            loadPriceFocus={loadPriceFocus}
            invoiceAnalysis={
              api.supplierInvoiceAnalysisProgress && {
                load: api.supplierInvoiceAnalysisProgress,
                revision: recordsState.revision
              }
            }
            refreshedDay={recordsState.refreshedDay}
            documentRevision={recordsState.revision}
            invoices={invoices?.filter(({ supplierId }) => supplierNames.has(supplierId)) ?? []}
            openInvoice={(id, page) =>
              void openInvoice(
                id,
                'invoice',
                page,
                invoices?.find((invoice) => invoice.id === id)?.supplierId
              )
            }
            openingInvoice={openingInvoice}
            invoiceError={invoiceError}
            onReviewInvoice={
              typeof api.previewInvoiceReview === 'function' ? openInvoiceReview : undefined
            }
            priceAssistant={{ prepare: api.prepareVariationAssistant, onOpened: onOpenChat }}
            view={view}
          />
        )}
      </PegolottiPageContent>
      <PegolottiInvoicePreview
        invoice={invoicePreview}
        document={previewInvoice ?? undefined}
        title={previewInvoice ? formatPegolottiInvoiceTitle(previewInvoice) : 'Facture PDF'}
        api={api}
        readReconstructedOrderId={view === 'invoices' ? api.reconstructedOrderId : undefined}
        onOpenChat={onOpenChat}
        onClose={closeInvoicePreview}
        onRestoreFocus={restoreInvoiceFocus}
      />
    </PegolottiPage>
  )
}
