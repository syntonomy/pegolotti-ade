import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { formatPegolottiDate } from '@/components/pegolotti/pegolotti-format'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import {
  PEGOLOTTI_MAX_INVOICE_INTERVAL_SECONDS,
  type PegolottiInvoiceCadence,
  type PegolottiInvoiceCadenceSettings,
  type PegolottiLiveSupplierId
} from '../../../../../shared/pegolotti'
import { useTranslate } from '@/i18n/use-translate'

type CadenceApi = Pick<
  NonNullable<Window['api']['pegolotti']>,
  'invoiceCadence' | 'setInvoiceCadence' | 'onSupplierChange'
>

function InvoiceCadenceForm({
  cadence,
  onSave
}: {
  cadence: PegolottiInvoiceCadence
  onSave: (settings: PegolottiInvoiceCadenceSettings) => Promise<void>
}): React.JSX.Element {
  const t = useTranslate()
  const mounted = useMountedRef()
  const id = useId()
  const [interval, setIntervalInput] = useState(String(cadence.intervalSeconds))
  const [limit, setLimit] = useState(String(cadence.maxPerHour))
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const inFlight = useRef(false)
  const intervalSeconds = Number(interval)
  const maxPerHour = Number(limit)
  const validInterval =
    Number.isInteger(intervalSeconds) &&
    intervalSeconds >= cadence.minimumIntervalSeconds &&
    intervalSeconds <= PEGOLOTTI_MAX_INVOICE_INTERVAL_SECONDS
  const validLimit =
    Number.isInteger(maxPerHour) && maxPerHour >= 1 && maxPerHour <= cadence.maximumPerHour
  const changed = intervalSeconds !== cadence.intervalSeconds || maxPerHour !== cadence.maxPerHour
  const canSave = validInterval && validLimit && changed && !saving

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (!canSave || inFlight.current) {
      return
    }
    inFlight.current = true
    setSaving(true)
    setFailed(false)
    await finishPegolottiAction(
      async () => {
        try {
          await onSave({ intervalSeconds, maxPerHour })
        } catch {
          if (mounted.current) {
            setFailed(true)
          }
        }
      },
      () => {
        inFlight.current = false
        if (mounted.current) {
          setSaving(false)
        }
      }
    )
  }

  return (
    <form className="space-y-3" onSubmit={(event) => void submit(event)}>
      <div className="grid gap-3 @sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${id}-interval`}>
            {t('pegolotti.invoices.a601147d5e01', 'Delay between PDFs (seconds)')}
          </Label>
          <Input
            id={`${id}-interval`}
            aria-describedby={`${id}-interval-limits`}
            aria-invalid={!validInterval || undefined}
            type="number"
            min={cadence.minimumIntervalSeconds}
            max={PEGOLOTTI_MAX_INVOICE_INTERVAL_SECONDS}
            step={1}
            required
            value={interval}
            disabled={saving}
            onChange={(event) => setIntervalInput(event.target.value)}
          />
          <p id={`${id}-interval-limits`} className="text-xs text-muted-foreground">
            {t('pegolotti.invoices.b9ad5be3553d', 'Minimum')} {cadence.minimumIntervalSeconds}{' '}
            {t('pegolotti.invoices.d59d8e3f05cc', 's. Maximum')}{' '}
            {PEGOLOTTI_MAX_INVOICE_INTERVAL_SECONDS.toLocaleString('fr-FR')}{' '}
            {t('pegolotti.invoices.ff5d9d67a2c2', 's.')}
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-limit`}>
            {t('pegolotti.invoices.003198aef30f', 'Maximum PDFs per hour')}
          </Label>
          <Input
            id={`${id}-limit`}
            aria-describedby={`${id}-hourly-limit`}
            aria-invalid={!validLimit || undefined}
            type="number"
            min={1}
            max={cadence.maximumPerHour}
            step={1}
            required
            value={limit}
            disabled={saving}
            onChange={(event) => setLimit(event.target.value)}
          />
          <p id={`${id}-hourly-limit`} className="text-xs text-muted-foreground">
            {t('pegolotti.invoices.cdd2fa9b4e78', 'From 1 to')} {cadence.maximumPerHour}{' '}
            {t('pegolotti.invoices.d78aea802af8', 'PDFs per hour.')}
          </p>
        </div>
      </div>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {t('pegolotti.invoices.5691dadb6dd5', 'Could not save the frequency. Try again.')}
        </p>
      )}
      <Button type="submit" size="sm" variant="outline" disabled={!canSave}>
        {saving && <LoadingSpinner />}
        {t('pegolotti.invoices.43d20ddc8dca', 'Save frequency')}
      </Button>
    </form>
  )
}

export function SupplierInvoiceCadence({
  api,
  supplierId,
  expertMode,
  planned = false
}: {
  api: CadenceApi
  supplierId: PegolottiLiveSupplierId
  expertMode: boolean
  planned?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const mounted = useMountedRef()
  const revision = useRef(0)
  const [cadence, setCadence] = useState<PegolottiInvoiceCadence | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)

  const readCadence = useCallback(async () => {
    const request = ++revision.current
    try {
      const result = await api.invoiceCadence(supplierId)
      if (revision.current === request) {
        setCadence(result)
        setLoadFailed(false)
      }
    } catch {
      if (revision.current === request) {
        setLoadFailed(true)
      }
    }
  }, [api, supplierId])

  useEffect(() => {
    const unsubscribe = api.onSupplierChange((id) => {
      if (id === supplierId) {
        void readCadence()
      }
    })
    void readCadence()
    return () => {
      revision.current += 1
      unsubscribe()
    }
  }, [api, readCadence, supplierId])

  async function saveCadence(settings: PegolottiInvoiceCadenceSettings): Promise<void> {
    const latest = await api.setInvoiceCadence(supplierId, settings)
    if (mounted.current) {
      revision.current += 1
      setCadence(latest)
      setLoadFailed(false)
      toast.success(t('pegolotti.invoices.555819c94c47', 'Download frequency saved.'))
      void readCadence()
    }
  }

  if (!cadence) {
    return loadFailed && expertMode ? (
      <div className="flex flex-wrap items-center gap-3 border-t border-border/60 pt-3">
        <p className="text-sm text-destructive" role="alert">
          {t('pegolotti.invoices.fd4f9b736313', 'The invoice frequency is unavailable.')}
        </p>
        <Button size="sm" variant="outline" onClick={() => void readCadence()}>
          {t('pegolotti.invoices.b1ee417e5663', 'Retry')}
        </Button>
      </div>
    ) : null
  }

  return (
    <div className="space-y-2 border-t border-border/60 pt-3">
      <h4 className="text-sm font-medium">
        {planned
          ? t('pegolotti.invoices.62e10ae25f5a', 'Scheduled automatic import frequency')
          : t('pegolotti.invoices.58a868702d1f', 'Invoice download')}
      </h4>
      {planned && (
        <p className="text-sm text-muted-foreground">
          {t('pegolotti.invoices.d14bcafca580', 'Automatic import unavailable. Add PDFs manually.')}
        </p>
      )}
      {expertMode ? (
        <InvoiceCadenceForm
          key={`${cadence.intervalSeconds}:${cadence.maxPerHour}`}
          cadence={cadence}
          onSave={saveCadence}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          {t('pegolotti.invoices.d8588aa5034b', 'At least')} {cadence.intervalSeconds}{' '}
          {t('pegolotti.invoices.7f5280ee66ea', 's between PDFs, up to')} {cadence.maxPerHour}{' '}
          {t('pegolotti.invoices.d78aea802af8', 'PDFs per hour.')}
        </p>
      )}
      {cadence.nextDownloadAt && (
        <p className="text-xs text-muted-foreground">
          {t('pegolotti.invoices.5f7fed56c16f', 'Next possible download on')}{' '}
          <time dateTime={cadence.nextDownloadAt}>
            {formatPegolottiDate(cadence.nextDownloadAt)}
          </time>
        </p>
      )}
    </div>
  )
}
