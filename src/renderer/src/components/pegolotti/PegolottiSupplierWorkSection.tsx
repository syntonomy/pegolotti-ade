import { useEffect, useState } from 'react'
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
  type PegolottiSupplierWork,
  type PegolottiSupplierWorkDetail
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
import { shareProfileActivityFeed } from './world/profile-activity-feed'
import { supplierCollectionActivitySource } from './world/supplier-collection-activity-feed'

const number = new Intl.NumberFormat('fr-FR').format
const catalogueStatus = {
  idle: 'À importer',
  running: 'En cours',
  paused: 'En pause',
  complete: 'Terminé',
  partial: 'Partiel',
  failed: 'Interrompu'
} as const
const invoiceSources = {
  portal: 'Depuis le portail',
  manual: 'Import manuel',
  unavailable: 'Collecte indisponible'
}
const orderSources = {
  portal: 'Historique du portail',
  invoice: 'Depuis les factures',
  unavailable: 'Collecte indisponible'
}

function useSupplierWorkDetail(supplierId: PegolottiLiveSupplierId) {
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const [latest, setLatest] = useState<{
    profileId: string
    detail: PegolottiSupplierWorkDetail | null
  }>()
  useEffect(() => {
    const api = window.api?.pegolotti
    if (!profileId || !api?.supplierWorkDetail) {
      return
    }
    const subscribe = shareProfileActivityFeed(() =>
      supplierCollectionActivitySource(() => api.supplierWorkDetail(supplierId), supplierId)
    )
    return subscribe(profileId, (detail) => setLatest({ profileId, detail }))
  }, [supplierId, profileId])
  return {
    profileId,
    detail:
      latest?.profileId === profileId && latest?.detail?.supplierId === supplierId
        ? latest.detail
        : null
  }
}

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
  const { profileId, detail } = useSupplierWorkDetail(supplierId)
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
      : invoiceSource && invoiceSources[invoiceSource]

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
    <section aria-label="Suivi des imports" className="space-y-4">
      <div className="overflow-hidden divide-y divide-border rounded-lg border border-border">
        <SupplierImportRow
          title="Catalogue"
          summary={catalogueSummary}
          status={
            supplier.connector?.catalogue === 'unavailable'
              ? 'Collecte indisponible'
              : catalogue && catalogueStatus[catalogue.status]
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
          title="Import des factures"
          status={invoiceStatus}
          summary={invoiceSummary}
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
              Voir les factures
            </Button>
          )}
          {invoiceCount === 0 && !metroBackfill && (
            <p className="text-sm text-muted-foreground">
              {invoiceSource === 'manual'
                ? 'Ajoute les PDF du fournisseur avec Importer des PDF.'
                : 'Aucun PDF enregistré.'}
            </p>
          )}
        </SupplierImportRow>
        {loadInvoiceAnalysis && (
          <SupplierImportRow
            title="Analyse des factures"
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
          title="Commandes"
          status={
            orderWork ? supplierWorkPhase(orderWork) : orderSource && orderSources[orderSource]
          }
          summary={`${number(orderCount)} ${orderCount === 1 ? 'commande enregistrée' : 'commandes enregistrées'}`}
          observedAt={orderWork?.observedAt}
        >
          {orderCount > 0 ? (
            <>
              <p className="text-sm text-muted-foreground">
                {number(detailedOrderCount)} avec des lignes disponibles
              </p>
              <Button variant="outline" size="sm" onClick={() => open('orders')}>
                Voir les commandes
              </Button>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Aucune commande enregistrée.</p>
          )}
        </SupplierImportRow>
        <SupplierImportRow
          title="Prix du portail"
          summary={`${number(priceCount)} ${priceCount === 1 ? 'prix enregistré' : 'prix enregistrés'}`}
          observedAt={priceObservedAt}
        >
          <Button variant="outline" size="sm" onClick={() => open('prices')}>
            Ouvrir le suivi des prix
          </Button>
        </SupplierImportRow>
        <SupplierImportRow
          title="Promotions"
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
              {promotion ? formatPegolottiPromotionCheck(promotion) : 'Aucun relevé enregistré.'}
            </p>
          )}
          <Button variant="outline" size="sm" onClick={() => open('catalogue', true)}>
            Voir les promotions
          </Button>
        </SupplierImportRow>
        {(collectionWork || collectionError) && (
          <SupplierImportRow
            title="Relevé fournisseur"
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
                Passage prévu le {observedDate(collectionWork.scheduledFor)}
              </p>
            )}
            {!collectionWork && collectionError && <p className="text-sm">{collectionError}</p>}
            {collectionWork && collectionWork.phase !== 'queued' && (
              <p className="text-sm text-muted-foreground">
                Le relevé utilise le portail fournisseur.
              </p>
            )}
          </SupplierImportRow>
        )}
      </div>
      {detail?.schedules.length ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Automatisations</h3>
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
                        ? `Prochain passage le ${planned}`
                        : enabled
                          ? 'Horaire à venir indisponible'
                          : 'En pause'}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Ouvrir l’automatisation · ${supplierWorkKindLabel(kind)}`}
                    onClick={() => {
                      if (profileId && isCurrentProfile()) {
                        void openSupplierAutomation(
                          supplierId,
                          kind === 'promotions' ? 'promotions' : undefined,
                          { profileId, automationId }
                        ).then((opened) => {
                          if (!opened && isCurrentProfile()) {
                            toast.error('Cette automatisation n’est plus disponible.')
                          }
                        })
                      }
                    }}
                  >
                    Gérer
                  </Button>
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}
    </section>
  )
}
