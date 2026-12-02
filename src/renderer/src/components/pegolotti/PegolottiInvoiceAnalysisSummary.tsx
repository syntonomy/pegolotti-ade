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
          Dernière extraction locale ·{' '}
          {lastRead.durationMs < 1_000
            ? `${countFormat.format(lastRead.durationMs)} ms`
            : `${secondsFormat.format(lastRead.durationMs / 1_000)} s`}{' '}
          · <time dateTime={lastRead.completedAt}>{formatPegolottiDate(lastRead.completedAt)}</time>
        </p>
      )}
      {backlog && (
        <div className="space-y-1 border-t border-border pt-2 text-xs">
          <p>
            {countFormat.format(backlog.waiting)} à lire ·{' '}
            {countFormat.format(backlog.reprocessing)} à relire ·{' '}
            {countFormat.format(backlog.parked)} à relancer
          </p>
          {backlog.lastFailure && (
            <p className="text-muted-foreground">
              {analysisStage[backlog.lastFailure.stage]} interrompue ·{' '}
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
        Relancer l’analyse locale
      </Button>
      {!reading && status === 'ready' && (
        <p className="text-xs text-muted-foreground">
          Reprend la lecture des PDF déjà enregistrés.
        </p>
      )}
      {status === 'requested' && (
        <p role="status" className="text-xs">
          Relance demandée.
        </p>
      )}
      {status === 'unavailable' && (
        <p role="status" className="text-xs">
          La relance est momentanément indisponible.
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
  const currentDocument = batch?.currentDocument
  return progress && progress.stored > 0 ? (
    <>
      {batch && (
        <p role="status" className="text-sm font-medium break-words">
          {currentDocument
            ? `Lecture locale du PDF ${countFormat.format(batch.completed + 1)} sur ${countFormat.format(batch.total)}${currentDocument.title ? ` · ${currentDocument.title}` : ''}`
            : `${countFormat.format(batch.completed)} PDF traités sur ${countFormat.format(batch.total)} dans ce lot`}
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
          <LoadingSpinner /> Chargement du bilan…
        </>
      ) : progress === null ? (
        'Le bilan des analyses est momentanément indisponible.'
      ) : (
        'Aucune facture enregistrée.'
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
  const result = usePegolottiInvoiceAnalysisProgress(supplierId, revision, load)
  const title = `Analyse des factures · ${supplierName}`

  return (
    <section
      aria-label={title}
      className="space-y-2 rounded-md border border-border bg-card px-4 py-3 text-sm"
    >
      <h3 className="font-semibold">{title}</h3>
      <p className="text-xs text-muted-foreground">
        Toutes les factures enregistrées pour ce fournisseur.
      </p>
      <PegolottiInvoiceAnalysisReport supplierId={supplierId} result={result} />
    </section>
  )
}
