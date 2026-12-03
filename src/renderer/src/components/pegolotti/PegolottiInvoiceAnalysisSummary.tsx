import { useEffect, useState } from 'react'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import type {
  PegolottiInvoiceAnalysisProgress,
  PegolottiLiveSupplierId
} from '../../../../shared/pegolotti'
import type { PegolottiInvoiceAnalysisUpdate } from '../../../../shared/pegolotti-invoice-analysis-activity'
import { formatPegolottiDate } from './pegolotti-format'
import { subscribeToInvoiceAnalysisActivity } from './world/invoice-analysis-activity-feed'
import { useTranslate } from '@/i18n/use-translate'

const countFormat = new Intl.NumberFormat('fr-FR')
const secondsFormat = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 })
const analysisStage = {
  document: 'Ouverture du PDF enregistré',
  reader: 'Lecture locale du PDF',
  publication: 'Enregistrement de l’analyse'
} as const

export function PegolottiInvoiceAnalysisMetrics({
  progress
}: {
  progress: PegolottiInvoiceAnalysisProgress
}): React.JSX.Element {
  const t = useTranslate()
  const metrics: readonly (readonly [string, number])[] = [
    ['Factures enregistrées', progress.stored],
    ['Lectures complètes', progress.complete],
    ['Lectures partielles', progress.partial],
    ['Lectures indisponibles', progress.unavailable],
    ['Sans analyse', progress.pending],
    ['Commandes reconstituées', progress.reconstructedOrders]
  ]
  const backlog = progress.backlog
  const lastRead = progress.lastLocalRead
  return (
    <div className="space-y-2">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 @lg/pego:grid-cols-3 @4xl/pego:grid-cols-6">
        {metrics.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-medium tabular-nums">{countFormat.format(value)}</dd>
          </div>
        ))}
      </dl>
      {lastRead && (
        <p className="text-xs text-muted-foreground">
          {t('pegolotti.invoices.568d68ab1c1b', 'Latest local extraction ·')}{' '}
          {lastRead.durationMs < 1_000
            ? t('pegolotti.invoices.4f25fb148155', '{{value0}} ms', {
                value0: countFormat.format(lastRead.durationMs)
              })
            : `${secondsFormat.format(lastRead.durationMs / 1_000)} s`}{' '}
          · <time dateTime={lastRead.completedAt}>{formatPegolottiDate(lastRead.completedAt)}</time>
        </p>
      )}
      {backlog && (
        <div className="space-y-1 border-t border-border pt-2 text-xs">
          <p>
            {countFormat.format(backlog.waiting)}{' '}
            {t('pegolotti.invoices.72c616c33f11', 'to read ·')}{' '}
            {countFormat.format(backlog.reprocessing)}{' '}
            {t('pegolotti.invoices.61b3b1b1b0f3', 'to review ·')}{' '}
            {countFormat.format(backlog.parked)}{' '}
            {t('pegolotti.invoices.2ba01bf3fea7', 'to restart')}
          </p>
          {backlog.lastFailure && (
            <p className="text-muted-foreground">
              {analysisStage[backlog.lastFailure.stage]}{' '}
              {t('pegolotti.invoices.c47c74dc5c45', 'interrupted ·')}{' '}
              {formatPegolottiDate(backlog.lastFailure.failedAt)}
            </p>
          )}
        </div>
      )}
    </div>
  )
}

export function PegolottiInvoiceAnalysisRecovery({
  profileId,
  supplierId,
  reading = false
}: {
  profileId: string
  supplierId: PegolottiLiveSupplierId
  reading?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const [status, setStatus] = useState<'ready' | 'sending' | 'requested' | 'unavailable'>('ready')
  const resume = window.api?.pegolotti?.resumeSupplierInvoiceAnalysis
  if (!resume) {
    return null
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        size="sm"
        variant="outline"
        disabled={reading || status === 'sending' || status === 'requested'}
        onClick={() => {
          const state = useAppStore.getState()
          if (state.activeOrcaProfileId !== profileId || state.orcaProfileSwitching) {
            return
          }
          setStatus('sending')
          void resume({ profileId, supplierId }).then(
            (accepted) => setStatus(accepted ? 'requested' : 'unavailable'),
            () => setStatus('unavailable')
          )
        }}
      >
        {t('pegolotti.invoices.09c2feb0055a', 'Restart local analysis')}
      </Button>
      {!reading && status === 'ready' && (
        <p className="text-xs text-muted-foreground">
          {t('pegolotti.invoices.8cf463a7c5d7', 'Resume reading already saved PDFs.')}
        </p>
      )}
      {status === 'requested' && (
        <p role="status" className="text-xs">
          {t('pegolotti.invoices.d69b42036c4a', 'Retry requested.')}
        </p>
      )}
      {status === 'unavailable' && (
        <p role="status" className="text-xs">
          {t('pegolotti.invoices.10a77da23dd2', 'Retry is temporarily unavailable.')}
        </p>
      )}
    </div>
  )
}

type LoadInvoiceAnalysis = (
  id: PegolottiLiveSupplierId
) => Promise<PegolottiInvoiceAnalysisProgress>

export function usePegolottiInvoiceAnalysisProgress(
  supplierId: PegolottiLiveSupplierId,
  revision: number | undefined,
  load?: LoadInvoiceAnalysis
) {
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const [update, setUpdate] = useState<PegolottiInvoiceAnalysisUpdate | null>(null)
  const [result, setResult] = useState<{
    profileId: typeof profileId
    supplierId: PegolottiLiveSupplierId
    progress: PegolottiInvoiceAnalysisProgress | null
  }>()

  useEffect(() => {
    if (!load) {
      return
    }
    let active = true
    function finish(progress: PegolottiInvoiceAnalysisProgress | null): void {
      if (active && useAppStore.getState().activeOrcaProfileId === profileId) {
        setResult({
          profileId,
          supplierId,
          progress: progress?.supplierId === supplierId ? progress : null
        })
      }
    }
    void load(supplierId).then(finish, () => finish(null))
    return () => {
      active = false
    }
  }, [load, profileId, revision, supplierId])
  useEffect(() => {
    if (profileId && load) {
      return subscribeToInvoiceAnalysisActivity(profileId, setUpdate)
    }
    return undefined
  }, [load, profileId])

  const progress =
    result?.supplierId === supplierId && result.profileId === profileId
      ? result.progress
      : undefined
  const batch =
    update?.profileId === profileId && update?.activity?.supplierId === supplierId
      ? update.activity
      : null
  return { profileId, progress, batch }
}

export function PegolottiInvoiceAnalysisReport({
  supplierId,
  result: { profileId, progress, batch }
}: {
  supplierId: PegolottiLiveSupplierId
  result: ReturnType<typeof usePegolottiInvoiceAnalysisProgress>
}): React.JSX.Element {
  const t = useTranslate()
  const currentDocument = batch?.currentDocument
  return progress && progress.stored > 0 ? (
    <>
      {batch && (
        <p role="status" className="text-sm font-medium break-words">
          {currentDocument
            ? t(
                'pegolotti.invoices.9655c9d0b633',
                'Reading local PDF {{value0}} of {{value1}}{{value2}}',
                {
                  value0: countFormat.format(batch.completed + 1),
                  value1: countFormat.format(batch.total),
                  value2: currentDocument.title ? ` · ${currentDocument.title}` : ''
                }
              )
            : t(
                'pegolotti.invoices.934e3db78028',
                '{{value0}} PDFs processed out of {{value1}} in this batch',
                {
                  value0: countFormat.format(batch.completed),
                  value1: countFormat.format(batch.total)
                }
              )}
        </p>
      )}
      <PegolottiInvoiceAnalysisMetrics progress={progress} />
      {profileId && !!progress.backlog?.parked && (
        <PegolottiInvoiceAnalysisRecovery
          key={progress.backlog.lastFailure?.failedAt}
          profileId={profileId}
          supplierId={supplierId}
          reading={Boolean(batch)}
        />
      )}
    </>
  ) : (
    <p role="status" className="flex items-center gap-2 text-muted-foreground">
      {progress === undefined ? (
        <>
          <LoadingSpinner /> {t('pegolotti.invoices.a84624fe8617', 'Loading report…')}
        </>
      ) : progress === null ? (
        t('pegolotti.invoices.996c18fae1ad', 'The analysis report is temporarily unavailable.')
      ) : (
        t('pegolotti.invoices.e710849f1ac8', 'No invoices saved.')
      )}
    </p>
  )
}

export function PegolottiInvoiceAnalysisSummary({
  supplierId,
  supplierName,
  revision,
  load
}: {
  supplierId: PegolottiLiveSupplierId
  supplierName: string
  revision: number
  load: LoadInvoiceAnalysis
}): React.JSX.Element {
  const t = useTranslate()
  const result = usePegolottiInvoiceAnalysisProgress(supplierId, revision, load)
  const title = `Analyse des factures · ${supplierName}`

  return (
    <section
      aria-label={title}
      className="space-y-2 rounded-md border border-border bg-card px-4 py-3 text-sm"
    >
      <h3 className="font-semibold">{title}</h3>
      <p className="text-xs text-muted-foreground">
        {t('pegolotti.invoices.3f703c372320', 'All saved invoices for this supplier.')}
      </p>
      <PegolottiInvoiceAnalysisReport supplierId={supplierId} result={result} />
    </section>
  )
}
