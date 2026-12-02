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
    try {
      await onSave({ intervalSeconds, maxPerHour })
    } catch {
      if (mounted.current) {
        setFailed(true)
      }
    } finally {
      inFlight.current = false
      if (mounted.current) {
        setSaving(false)
      }
    }
  }

  return (
    <form className="space-y-3" onSubmit={(event) => void submit(event)}>
      <div className="grid gap-3 @sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${id}-interval`}>Délai entre deux PDF (secondes)</Label>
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
            Minimum {cadence.minimumIntervalSeconds} s. Maximum{' '}
            {PEGOLOTTI_MAX_INVOICE_INTERVAL_SECONDS.toLocaleString('fr-FR')} s.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-limit`}>Plafond de PDF par heure</Label>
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
            De 1 à {cadence.maximumPerHour} PDF par heure.
          </p>
        </div>
      </div>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          Impossible d’enregistrer la cadence. Réessayez.
        </p>
      )}
      <Button type="submit" size="sm" variant="outline" disabled={!canSave}>
        {saving && <LoadingSpinner />}
        Enregistrer la cadence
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
      toast.success('Cadence de téléchargement enregistrée.')
      void readCadence()
    }
  }

  if (!cadence) {
    return loadFailed && expertMode ? (
      <div className="flex flex-wrap items-center gap-3 border-t border-border/60 pt-3">
        <p className="text-sm text-destructive" role="alert">
          La cadence des factures est indisponible.
        </p>
        <Button size="sm" variant="outline" onClick={() => void readCadence()}>
          Réessayer
        </Button>
      </div>
    ) : null
  }

  return (
    <div className="space-y-2 border-t border-border/60 pt-3">
      <h4 className="text-sm font-medium">
        {planned ? 'Cadence prévue pour l’import automatique' : 'Téléchargement des factures'}
      </h4>
      {planned && (
        <p className="text-sm text-muted-foreground">
          Import automatique indisponible. Les PDF s’ajoutent manuellement.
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
          Au moins {cadence.intervalSeconds} s entre deux PDF, jusqu’à {cadence.maxPerHour} PDF par
          heure.
        </p>
      )}
      {cadence.nextDownloadAt && (
        <p className="text-xs text-muted-foreground">
          Prochain téléchargement possible le{' '}
          <time dateTime={cadence.nextDownloadAt}>
            {formatPegolottiDate(cadence.nextDownloadAt)}
          </time>
        </p>
      )}
    </div>
  )
}
