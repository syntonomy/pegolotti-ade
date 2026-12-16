import { usePegolottiSupplierRecords } from './use-pegolotti-supplier-records'
import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useCallback, useRef, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useMountedGuard } from '@/hooks/useMountedRef'
import type { PegolottiInvoiceFocus } from '@/app-shell/pegolotti-navigation-intent'
import {
  isPegolottiAutomatedSupplierId,
  isPegolottiLiveSupplierId,
  type PegolottiLiveSupplierId,
  type PegolottiPriceFocus,
  type PegolottiSupplier,
  type PegolottiSupplierId
} from '../../../../shared/pegolotti'
import type { PegolottiSupplierRecordsView } from '../../../../shared/pegolotti-supplier-records'

import type { PegolottiInvoiceFilters } from '../../../../shared/pegolotti-invoice-record-filters'
import type { PegolottiAssistantViewFilters } from '../../../../shared/pegolotti-assistant-view'
import type { PegolottiConnectorRequestCard } from '../../../../shared/pegolotti-connector-request-card'
import type { PegolottiConnectorRequestOverview } from '../../../../shared/pegolotti-connector-requests'
import { pegolottiConnectorWorkflowPending } from './pegolotti-connector-request-state'
import { PegolottiRecordView } from './PegolottiRecordView'
import { PegolottiInvoiceImportMenu } from './PegolottiInvoiceImportMenu'
import { PegolottiInvoiceInbox } from './PegolottiInvoiceInbox'
import { PegolottiInvoicePreview } from './PegolottiInvoicePreview'
import { PegolottiManualInvoiceImport } from './PegolottiManualInvoiceImport'
import { PegolottiOrdersView } from './PegolottiOrdersView'
import { PegolottiSupplierCard, type SupplierAction } from './PegolottiSupplierCard'
import type { PegolottiSupplierFilter } from './PegolottiSuppliers'
import { PegolottiPage, PegolottiPageContent } from './PegolottiPageHeader'
import { PegolottiSupplierRecordsHeader } from './PegolottiSupplierRecordsHeader'
import { PegolottiConnectorRequest } from './PegolottiConnectorRequest'
import { PegolottiConnectorRequests } from './PegolottiConnectorRequests'
import { PegolottiConnectorLifecycle } from './PegolottiConnectorLifecycle'
import { usePegolottiInvoiceOpening } from './use-pegolotti-invoice-opening'
import { formatPegolottiInvoiceTitle } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'
import { supplierActionErrorMessages as actionErrorMessages } from './pegolotti-supplier-work-labels'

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
  supplierProfile,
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
  /** Shown beside a supplier's conversation: that supplier's record, without the page around it. */
  supplierProfile?: 'overview' | 'conditions' | 'settings'
  onOpenChat: () => void
  onOpenSupplierAgent: (id: PegolottiSupplierId, name: string) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const [connectorRevision, setConnectorRevision] = useState(0)
  const [createdRequest, setCreatedRequest] = useState<{
    card: PegolottiConnectorRequestCard
    revision: number
  } | null>(null)
  const { recordsState, records, loadError, refresh } = usePegolottiSupplierRecords(api, view)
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
  const mounted = useMountedGuard()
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
  const loadPriceFocus = useCallback(
    (focus: PegolottiPriceFocus) =>
      'source' in focus ? api.documentPriceMovement(focus) : api.portalPriceMovement(focus),
    [api]
  )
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
    await finishPegolottiAction(
      async () => {
        try {
          await run()
        } catch {
          if (mounted()) {
            toast.error(actionErrorMessages[action], { closeButton: true })
          }
        }
      },
      async () => {
        if (mounted()) {
          await refresh()
        }
        supplierActions.current.delete(id)
        if (mounted()) {
          setPending((current) => ({ ...current, [id]: undefined }))
        }
      }
    )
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

  function renderSupplierDetails(
    supplier: PegolottiSupplier,
    request?: PegolottiConnectorRequestOverview,
    onOpenConnectorConversation?: () => void
  ): React.JSX.Element {
    const { id } = supplier
    return (
      <div
        key={id}
        // The conversation's own tabs choose the part shown, so the record's tab row goes.
        className={
          supplierProfile
            ? '[&>[data-slot=card]>[data-slot=tabs]>[data-slot=tabs-list]]:hidden'
            : undefined
        }
      >
        <PegolottiSupplierCard
          profileTab={supplierProfile}
          supplier={supplier}
          reviewPending={Boolean(
            request &&
            (['pending', 'ready', 'dispatched'].includes(request.state) ||
              request.activationPending ||
              (request.state === 'completed' && pegolottiConnectorWorkflowPending(request)))
          )}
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
          invoiceRevision={recordsState?.revision}
          pending={pending[id]}
          invoiceImport={invoiceImportControl(supplier)}
          onConnect={() => void runSupplierAction(id, 'connect', () => api.connect(id))}
          onCheckConnection={() =>
            void runSupplierAction(id, 'checkConnection', () => api.checkConnection(id))
          }
          onSync={() => void runSupplierAction(id, 'sync', () => api.sync(id))}
          onOpenChat={onOpenChat}
          onOpenConnectorConversation={onOpenConnectorConversation}
          onOpenAgent={
            expertMode
              ? () => runSupplierAction(id, 'agent', () => onOpenSupplierAgent(id, supplier.name))
              : undefined
          }
        />
      </div>
    )
  }

  return (
    <PegolottiPage>
      {!supplierProfile && (
        <PegolottiSupplierRecordsHeader api={api} view={view} onOpenChat={onOpenChat}>
          {view === 'suppliers' && api.requestConnector && (
            <PegolottiConnectorRequest
              request={api.requestConnector}
              onSaved={() => setConnectorRevision((value) => value + 1)}
              onCreated={(card) => {
                setCreatedRequest((previous) => ({ card, revision: (previous?.revision ?? 0) + 1 }))
                void api.openConnectorPortal(card.task.taskId).catch(() => {
                  toast.error(
                    t('pegolotti.connectors.e867d6706a18', 'The portal could not be opened.')
                  )
                })
              }}
              inspect={api.inspectConnectorCandidate}
              onOpenChat={onOpenChat}
            />
          )}
          {view === 'invoices' && (
            <PegolottiInvoiceInbox api={api} revision={recordsState?.revision} />
          )}
          {view === 'invoices' && (
            <PegolottiInvoiceImportMenu
              suppliers={manualInvoiceSuppliers}
              importing={Object.values(pending).includes('importInvoices')}
              onImport={importInvoices}
            />
          )}
        </PegolottiSupplierRecordsHeader>
      )}
      <PegolottiPageContent className="flex flex-col gap-4">
        {loadError && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-destructive/25 px-3 py-2.5">
            <p className="flex items-center gap-2 text-sm text-destructive" role="alert">
              <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
              {t('pegolotti.desktop.31876d85b2ad', 'Supplier tracking is temporarily unavailable.')}
            </p>
            <Button variant="outline" size="sm" onClick={() => void refresh()}>
              {t('pegolotti.desktop.d93f8a38cdd4', 'Retry')}
            </Button>
          </div>
        )}

        {!records && !loadError && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <LoadingSpinner className="size-4" />{' '}
            {t('pegolotti.desktop.3bcb57a0fc56', 'Loading suppliers…')}
          </p>
        )}

        {focusedInvoiceUnavailable && (
          <p role="status" className="text-sm text-muted-foreground">
            {t(
              'pegolotti.desktop.7fb239e32867',
              'The invoice linked to this activity is unavailable.'
            )}
          </p>
        )}

        {records?.view === 'suppliers' && (
          <PegolottiConnectorRequests
            key={
              createdRequest
                ? `${createdRequest.card.task.taskId}:${createdRequest.revision}`
                : initialConnectorRequest?.task.taskId
            }
            api={api}
            revision={connectorRevision}
            onOpenChat={onOpenChat}
            suppliers={suppliers}
            initialSupplier={createdRequest ? undefined : initialSupplier}
            initialRequest={
              createdRequest?.card.task.taskId ?? initialConnectorRequest?.task.taskId
            }
            initialQuery={createdRequest ? '' : initialSupplierQuery}
            initialFilter={createdRequest ? 'all' : initialSupplierFilter}
            single={Boolean(supplierProfile)}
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
        title={
          previewInvoice
            ? formatPegolottiInvoiceTitle(previewInvoice)
            : t('pegolotti.desktop.527c5e8755c6', 'Invoice PDF')
        }
        api={api}
        readReconstructedOrderId={view === 'invoices' ? api.reconstructedOrderId : undefined}
        onOpenChat={onOpenChat}
        onClose={closeInvoicePreview}
        onRestoreFocus={restoreInvoiceFocus}
      />
    </PegolottiPage>
  )
}
