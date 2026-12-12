import { useSupplierWorkDetail } from './use-supplier-work-detail'

import { toast } from 'sonner'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { openSupplierAutomation } from '@/components/automations/open-supplier-automation'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import type { PegolottiLiveSupplierId, PegolottiSupplier } from '../../../../shared/pegolotti'
import type { PegolottiMetroInvoiceBackfill } from '../../../../shared/pegolotti-metro-invoice-backfill'
import {
  supplierWorkKindLabel,
  supplierWorkPhase,
  type PegolottiSupplierWork
} from '../../../../shared/pegolotti-supplier-collection-activity'
import { PegolottiCatalogueImportReceipt } from './PegolottiCatalogueImportReceipt'
import {
  PegolottiInvoiceAnalysisReport,
  usePegolottiInvoiceAnalysisProgress
} from './PegolottiInvoiceAnalysisSummary'
import {
  metroInvoiceProgressStatus,
  PegolottiMetroInvoiceProgress
} from './PegolottiMetroInvoiceProgress'
import {
  PegolottiSupplierImportRow as SupplierImportRow,
  supplierImportDate as observedDate
} from './PegolottiSupplierImportRow'
import { formatPegolottiPromotionCheck } from './pegolotti-format'

import { useTranslate } from '@/i18n/use-translate'
import { usePegolottiInvoiceSourceNote } from './use-pegolotti-invoice-source-note'
import {
  catalogueStatusLabels,
  invoiceSourceLabels,
  orderSourceLabels
} from './pegolotti-supplier-work-labels'

const number = new Intl.NumberFormat('fr-FR').format
function fraction(count: number | null, total: number | null): string | undefined {
  if (count === null) {
    return undefined
  }
  return total !== null && total >= count ? `${number(count)} sur ${number(total)}` : number(count)
}

function percent(count: number | null, total: number | null): number | undefined {
  return count !== null && total !== null && total > 0 && total >= count
    ? Math.floor((count / total) * 100)
    : undefined
}

function activeWork(
  work: readonly PegolottiSupplierWork[] | undefined,
  kind: PegolottiSupplierWork['kind']
) {
  return work?.find(
    (item) => item.kind === kind && item.phase !== 'complete' && item.phase !== 'unavailable'
  )
}

export function PegolottiSupplierWorkSection({
  supplierId,
  supplier,
  priceCount,
  priceObservedAt,
  invoiceCount,
  orderCount,
  detailedOrderCount,
  metroBackfill,
  invoiceRevision,
  collectionError
}: {
  supplierId: PegolottiLiveSupplierId
  supplier: PegolottiSupplier
  priceCount: number
  priceObservedAt?: string
  invoiceCount: number
  orderCount: number
  detailedOrderCount: number
  metroBackfill?: PegolottiMetroInvoiceBackfill | null
  invoiceRevision?: number
  collectionError?: string
}): React.JSX.Element {
  const t = useTranslate()
  const invoiceNote = usePegolottiInvoiceSourceNote(supplier)
  const { profileId, detail, loaded } = useSupplierWorkDetail(supplierId)
  const loadInvoiceAnalysis = window.api?.pegolotti?.supplierInvoiceAnalysisProgress
  const invoiceAnalysis = usePegolottiInvoiceAnalysisProgress(
    supplierId,
    invoiceRevision,
    loadInvoiceAnalysis
  )
  const { progress: readings, batch: reading } = invoiceAnalysis
  const invoiceAnalysisSummary = reading
    ? `${fraction(reading.completed, reading.total)} PDF analysés dans ce lot`
    : readings?.stored
      ? `${number(readings.complete)} ${readings.complete === 1 ? 'complète' : 'complètes'} · ${number(readings.partial)} ${readings.partial === 1 ? 'partielle' : 'partielles'}`
      : undefined
  const invoiceReview = Boolean(
    readings?.unavailable || readings?.partial || readings?.backlog?.parked
  )
  const invoiceSource = supplier.connector?.invoices ?? supplier.invoiceImport
  const orderSource = supplier.connector?.orders ?? supplier.orderSource
  const catalogue = detail?.catalogue
  const inspected = catalogue && fraction(catalogue.inspectedCount, catalogue.expectedCount)
  const catalogueSummary =
    catalogue && catalogue.status !== 'idle'
      ? catalogue.batches || catalogue.progressUnit || catalogue.expectedCount !== null
        ? `${inspected} ${catalogue.progressUnit === 'variants' ? 'variantes' : 'références'} examinées`
        : undefined
      : undefined
  const saved = metroBackfill && fraction(metroBackfill.saved, metroBackfill.expected)
  const invoiceSummary = `${saved ?? number(invoiceCount)} PDF enregistrés`
  const backfillWork = activeWork(detail?.work, 'metro-backfill')
  const invoicesWork = activeWork(detail?.work, 'invoices')
  const orderWork = activeWork(detail?.work, 'orders')
  const promotionWork = activeWork(detail?.work, 'promotions')
  const collectionWork = activeWork(detail?.work, 'collection')
  const promotion = detail?.promotionCheck
  const promotionWarning = promotion?.status === 'failed' || promotion?.status === 'needs_login'
  const invoiceStatus = metroBackfill
    ? metroBackfill.status === 'running' && !metroBackfill.reason && backfillWork
      ? supplierWorkPhase(backfillWork)
      : metroInvoiceProgressStatus(metroBackfill)
    : invoicesWork
      ? supplierWorkPhase(invoicesWork)
      : invoiceSource && invoiceSourceLabels[invoiceSource]

  function isCurrentProfile(): boolean {
    const current = useAppStore.getState()
    return !!profileId && current.activeOrcaProfileId === profileId && !current.orcaProfileSwitching
  }

  function open(
    destination: 'catalogue' | 'invoices' | 'orders' | 'prices',
    promotions = false
  ): void {
    if (isCurrentProfile()) {
      if (destination === 'catalogue' && promotions && profileId) {
        requestPegolottiNavigation({ destination, supplierId, promotionFocus: { profileId } })
      } else {
        requestPegolottiNavigation({ destination, supplierId })
      }
    }
  }

  return (
    <section
      aria-label={t('pegolotti.suppliers.ff86ecf02696', 'Import tracking')}
      className="space-y-4"
    >
      <div className="overflow-hidden divide-y divide-border rounded-lg border border-border">
        <SupplierImportRow
          title={t('pegolotti.suppliers.1dddba89af76', 'Catalogue')}
          summary={catalogueSummary}
          status={
            supplier.connector?.catalogue === 'unavailable'
              ? 'Collecte indisponible'
              : catalogue && catalogueStatusLabels[catalogue.status]
          }
          warning={catalogue?.status === 'partial' || catalogue?.status === 'failed'}
          observedAt={catalogue?.updatedAt}
          progress={
            catalogue?.status === 'running'
              ? percent(catalogue.inspectedCount, catalogue.expectedCount)
              : undefined
          }
        >
          <PegolottiCatalogueImportReceipt
            catalogue={catalogue}
            supplierId={supplierId}
            profileId={profileId}
            onOpenCatalogue={() => open('catalogue')}
          />
        </SupplierImportRow>
        <SupplierImportRow
          title={t('pegolotti.suppliers.60a4db914225', 'Invoice import')}
          status={invoiceStatus}
          summary={invoiceNote ? `${invoiceSummary} · ${invoiceNote}` : invoiceSummary}
          observedAt={
            metroBackfill?.updatedAt ?? metroBackfill?.finishedAt ?? invoicesWork?.observedAt
          }
          warning={
            metroBackfill?.status === 'blocked' ||
            metroBackfill?.status === 'unavailable' ||
            (metroBackfill?.status === 'running' &&
              metroBackfill.reason === 'temporary-unavailable')
          }
          progress={
            metroBackfill?.status === 'running' && !metroBackfill.reason
              ? percent(metroBackfill.saved, metroBackfill.expected)
              : undefined
          }
        >
          {metroBackfill && <PegolottiMetroInvoiceProgress backfill={metroBackfill} detailsOnly />}
          {invoiceCount > 0 && (
            <Button variant="outline" size="sm" onClick={() => open('invoices')}>
              {t('pegolotti.suppliers.d0573090227e', 'View invoices')}
            </Button>
          )}
          {invoiceCount === 0 && !metroBackfill && (
            <p className="text-sm text-muted-foreground">
              {invoiceSource === 'manual'
                ? t('pegolotti.suppliers.bc94ed68e6e6', "Add the supplier's PDFs with Import PDFs.")
                : t('pegolotti.suppliers.9b1a17c6530f', 'No PDFs saved.')}
            </p>
          )}
        </SupplierImportRow>
        {loadInvoiceAnalysis && (
          <SupplierImportRow
            title={t('pegolotti.suppliers.3811eaf4d33d', 'Invoice analysis')}
            summary={invoiceAnalysisSummary}
            status={
              reading
                ? 'En cours'
                : invoiceReview
                  ? 'À vérifier'
                  : readings?.pending
                    ? 'À analyser'
                    : undefined
            }
            warning={!reading && invoiceReview}
            progress={reading ? percent(reading.completed, reading.total) : undefined}
            observedAt={reading?.startedAt ?? readings?.lastLocalRead?.completedAt}
          >
            <PegolottiInvoiceAnalysisReport supplierId={supplierId} result={invoiceAnalysis} />
          </SupplierImportRow>
        )}
        <SupplierImportRow
          title={t('pegolotti.suppliers.4d6c493cf6e9', 'Orders')}
          status={
            orderWork ? supplierWorkPhase(orderWork) : orderSource && orderSourceLabels[orderSource]
          }
          summary={`${number(orderCount)} ${orderCount === 1 ? 'commande enregistrée' : 'commandes enregistrées'}`}
          observedAt={orderWork?.observedAt}
        >
          {orderCount > 0 ? (
            <>
              <p className="text-sm text-muted-foreground">
                {number(detailedOrderCount)}{' '}
                {t('pegolotti.suppliers.95a716bfea9b', 'with available lines')}
              </p>
              <Button variant="outline" size="sm" onClick={() => open('orders')}>
                {t('pegolotti.suppliers.a0bac35634e2', 'View orders')}
              </Button>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              {t('pegolotti.suppliers.5801d5b6eff2', 'No orders saved.')}
            </p>
          )}
        </SupplierImportRow>
        <SupplierImportRow
          title={t('pegolotti.suppliers.a2d003c77454', 'Portal price')}
          summary={`${number(priceCount)} ${priceCount === 1 ? 'prix enregistré' : 'prix enregistrés'}`}
          observedAt={priceObservedAt}
        >
          <Button variant="outline" size="sm" onClick={() => open('prices')}>
            {t('pegolotti.suppliers.bea83959c365', 'Open price tracking')}
          </Button>
        </SupplierImportRow>
        <SupplierImportRow
          title={t('pegolotti.suppliers.f7ed47ecff70', 'Promotions')}
          status={
            promotionWork
              ? supplierWorkPhase(promotionWork)
              : supplier.connector?.promotions === 'unavailable'
                ? 'Relevé indisponible'
                : promotionWarning
                  ? 'À vérifier'
                  : promotion?.status === 'done' && promotion.coverage === 'partial'
                    ? 'Partiel'
                    : undefined
          }
          warning={!promotionWork && promotionWarning}
          summary={
            promotionWork
              ? undefined
              : promotion?.status === 'done' && promotion.count !== null
                ? `${number(promotion.count)} ${promotion.count === 1 ? 'offre relevée' : 'offres relevées'}`
                : undefined
          }
          observedAt={promotionWork?.observedAt ?? promotion?.checkedAt}
        >
          {promotion?.status !== 'done' && (
            <p className="text-sm text-muted-foreground">
              {promotion
                ? formatPegolottiPromotionCheck(promotion)
                : t('pegolotti.suppliers.4dcfd18c71fc', 'No collections saved.')}
            </p>
          )}
          <Button variant="outline" size="sm" onClick={() => open('catalogue', true)}>
            {t('pegolotti.suppliers.d62bfb5ad36f', 'View promotions')}
          </Button>
        </SupplierImportRow>
        {(collectionWork || collectionError) && (
          <SupplierImportRow
            title={t('pegolotti.suppliers.87057af93c1e', 'Supplier collection')}
            status={
              collectionWork
                ? supplierWorkPhase(collectionWork)
                : supplier.status === 'partial'
                  ? 'Partiel'
                  : 'Interrompu'
            }
            observedAt={collectionWork?.observedAt ?? supplier.lastSyncedAt}
            warning={!collectionWork}
          >
            {collectionWork?.phase === 'queued' && observedDate(collectionWork.scheduledFor) && (
              <p className="text-sm text-muted-foreground">
                {t('pegolotti.suppliers.7f062a8c74a8', 'Run scheduled for')}{' '}
                {observedDate(collectionWork.scheduledFor)}
              </p>
            )}
            {!collectionWork && collectionError && <p className="text-sm">{collectionError}</p>}
            {collectionWork && collectionWork.phase !== 'queued' && (
              <p className="text-sm text-muted-foreground">
                {t('pegolotti.suppliers.840a9e667383', 'The collection uses the supplier portal.')}
              </p>
            )}
          </SupplierImportRow>
        )}
      </div>
      {detail?.schedules.length ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">
            {t('pegolotti.suppliers.1f510c369eba', 'Automations')}
          </h3>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {detail.schedules.map(({ automationId, kind, enabled, nextRunAt }) => {
              const planned = observedDate(nextRunAt)
              return (
                <li
                  key={kind}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2"
                >
                  <div className="min-w-0 space-y-0.5 text-sm">
                    <p className="font-medium">{supplierWorkKindLabel(kind)}</p>
                    <p className="text-xs text-muted-foreground">
                      {planned
                        ? t('pegolotti.suppliers.c1a721550d71', 'Next run on {{value0}}', {
                            value0: planned
                          })
                        : enabled
                          ? t('pegolotti.suppliers.1bb0a50500e9', 'Upcoming schedule unavailable')
                          : t('pegolotti.suppliers.21f7479df323', 'Paused')}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={t(
                      'pegolotti.suppliers.aaa03b19eb9f',
                      'Open automation · {{value0}}',
                      { value0: supplierWorkKindLabel(kind) }
                    )}
                    onClick={() => {
                      if (profileId && isCurrentProfile()) {
                        void openSupplierAutomation(
                          supplierId,
                          kind === 'promotions' ? 'promotions' : undefined,
                          { profileId, automationId }
                        ).then((opened) => {
                          if (!opened && isCurrentProfile()) {
                            toast.error(
                              t(
                                'pegolotti.suppliers.224d6bd9ba7c',
                                'This automation is no longer available.'
                              )
                            )
                          }
                        })
                      }
                    }}
                  >
                    {t('pegolotti.suppliers.452cc61815b1', 'Manage')}
                  </Button>
                </li>
              )
            })}
          </ul>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground" role={detail ? undefined : 'status'}>
          {detail
            ? t(
                'pegolotti.supplierWork.noAutomation',
                'No automatic collection: imports only run when you start them.'
              )
            : loaded
              ? t(
                  'pegolotti.supplierWork.readFailed',
                  'Imports could not be read. Reopen this tab to try again.'
                )
              : t('pegolotti.supplierWork.loading', 'Reading imports…')}
        </p>
      )}
    </section>
  )
}
