import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useRef, useState } from 'react'
import { ReceiptText } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import {
  PegolottiInvoiceAnalysisMetrics,
  PegolottiInvoiceAnalysisRecovery
} from '@/components/pegolotti/PegolottiInvoiceAnalysisSummary'
import { PegolottiManualInvoiceImport } from '@/components/pegolotti/PegolottiManualInvoiceImport'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import type {
  PegolottiInvoiceAnalysisProgress,
  PegolottiManualInvoiceImportResult
} from '../../../../../shared/pegolotti'
import type { PegolottiInvoiceQueueCard } from '../../../../../shared/pegolotti-invoice-queue-card'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'
import { useTranslate } from '@/i18n/use-translate'

type InvoiceQueueApi = Pick<
  NonNullable<Window['api']['pegolotti']>,
  'importInvoices' | 'supplierInvoiceAnalysisProgress'
>

function importReceipt({ imported, duplicates, rejected }: PegolottiManualInvoiceImportResult) {
  const entries = [
    imported && `${imported} PDF ${imported === 1 ? 'importé' : 'importés'}`,
    duplicates && `${duplicates} ${duplicates === 1 ? 'déjà enregistré' : 'déjà enregistrés'}`,
    rejected && `${rejected} ${rejected === 1 ? 'fichier rejeté' : 'fichiers rejetés'}`
  ].filter(Boolean)
  return entries.length ? entries.join(' · ') : 'Aucun PDF enregistré.'
}

export function NativeChatPegolottiInvoiceQueueCard({
  result,
  api
}: {
  result: PegolottiInvoiceQueueCard
  api: InvoiceQueueApi
}): React.JSX.Element {
  const t = useTranslate()
  const { supplierId, supplierName, profileId } = result
  const owner = useNativeChatVisualOwner()
  const active = useAppStore(
    (state) => state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  )
  const [updated, setUpdated] = useState<PegolottiInvoiceAnalysisProgress>()
  const [receipt, setReceipt] = useState<PegolottiManualInvoiceImportResult>()
  const [importing, setImporting] = useState(false)
  const [failed, setFailed] = useState(false)
  const pending = useRef(false)
  const mounted = useMountedRef()
  const hasLocalOwner = owner?.target.kind === 'local'
  const progress = updated ?? result
  const current = () => {
    const state = useAppStore.getState()
    return (
      mounted.current &&
      hasLocalOwner &&
      state.activeOrcaProfileId === profileId &&
      !state.orcaProfileSwitching
    )
  }

  useEffect(() => {
    if (!active || !hasLocalOwner) {
      return
    }
    let current = true
    let revision = 0
    const refresh = () => {
      const reading = (revision += 1)
      void api.supplierInvoiceAnalysisProgress(supplierId).then(
        (progress) => {
          const state = useAppStore.getState()
          if (
            current &&
            reading === revision &&
            progress.supplierId === supplierId &&
            state.activeOrcaProfileId === profileId &&
            !state.orcaProfileSwitching
          ) {
            setUpdated(progress)
          }
        },
        () => {}
      )
    }
    const stop = window.api?.pegolotti?.onSupplierChange?.((changed) => {
      if (changed === supplierId) {
        refresh()
      }
    })
    refresh()
    return () => {
      current = false
      stop?.()
    }
  }, [active, api, hasLocalOwner, profileId, supplierId])

  async function importPdf(): Promise<void> {
    if (!current() || pending.current || result.invoiceImport !== 'manual') {
      return
    }
    pending.current = true
    setImporting(true)
    setFailed(false)
    await finishPegolottiAction(
      async () => {
        try {
          const operation = await api.importInvoices(supplierId, { profileId })
          if (current() && !operation.cancelled) {
            setReceipt(operation)
            const progress = await api.supplierInvoiceAnalysisProgress(supplierId).catch(() => null)
            if (current() && progress?.supplierId === supplierId) {
              setUpdated(progress)
            }
          }
        } catch {
          if (current()) {
            setFailed(true)
          }
        }
      },
      () => {
        pending.current = false
        if (mounted.current) {
          setImporting(false)
        }
      }
    )
  }

  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardHeader className="flex items-center gap-2.5 border-b px-4 py-3">
        <ReceiptText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="text-sm font-semibold wrap-anywhere">
          {t('pegolotti.invoices.27c5fa560278', 'Invoice analysis ·')} {supplierName}
        </h2>
      </CardHeader>
      <CardContent className="space-y-3 px-4 py-3">
        <PegolottiInvoiceAnalysisMetrics progress={progress} />
        {active && hasLocalOwner && (
          <div className="flex flex-wrap items-center gap-2">
            {result.invoiceImport === 'manual' && (
              <PegolottiManualInvoiceImport
                primary={false}
                importing={importing}
                disabled={importing}
                onImport={() => void importPdf()}
              />
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                if (current()) {
                  requestPegolottiNavigation({ destination: 'invoices', supplierId })
                }
              }}
            >
              {t('pegolotti.invoices.63e2f0c2d83f', 'View invoices for')} {supplierName}
            </Button>
          </div>
        )}
        {active && hasLocalOwner && !!progress.backlog?.parked && (
          <PegolottiInvoiceAnalysisRecovery
            key={progress.backlog.lastFailure?.failedAt}
            profileId={profileId}
            supplierId={supplierId}
          />
        )}
        {active && receipt && (
          <p role="status" className="text-xs">
            {importReceipt(receipt)}
          </p>
        )}
        {active && failed && (
          <p role="alert" className="text-xs text-destructive">
            {t('pegolotti.invoices.53f9ac5a9eff', 'The import of')} {supplierName}{' '}
            {t(
              'pegolotti.invoices.9d3871552258',
              'is unavailable. Check the supplier in Invoices.'
            )}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
