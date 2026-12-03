import { useEffect, useRef, useState } from 'react'
import { FileText, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { PegolottiRecords } from '@/components/pegolotti/PegolottiRecords'
import { formatPegolottiDate } from '@/components/pegolotti/pegolotti-format'
import type {
  PegolottiInvoice,
  PegolottiLiveSupplierId,
  PegolottiPrice,
  PegolottiSupplierDirectoryEntry
} from '../../../../shared/pegolotti'
import type { WebRuntimeClient } from '../runtime/client/web-runtime-client'
import { downloadSupplierInvoice } from './supplier-invoice-download'
import { useSupplierWebRecords, type SupplierWebView } from './use-supplier-web-records'
import { useTranslate } from '@/i18n/use-translate'

function searchable(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
}

function useWebInvoice(client: WebRuntimeClient, supplierId: PegolottiLiveSupplierId) {
  const [file, setFile] = useState<{ id: string; url: string } | null>(null)
  const [opening, setOpening] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const inFlight = useRef<AbortController | null>(null)

  useEffect(() => () => inFlight.current?.abort(), [client])
  useEffect(() => {
    if (file) {
      return () => URL.revokeObjectURL(file.url)
    }
    return undefined
  }, [file])

  const open = (id: string): void => {
    if (inFlight.current) {
      return
    }
    const controller = new AbortController()
    inFlight.current = controller
    setOpening(id)
    setError(null)
    setFile(null)
    void downloadSupplierInvoice(client, supplierId, id, controller.signal)
      .then(({ pdf }) => {
        if (!controller.signal.aborted) {
          setFile({ id, url: URL.createObjectURL(pdf) })
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError('Le PDF est indisponible. Réessayez depuis cette facture.')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          inFlight.current = null
          setOpening(null)
        }
      })
  }
  return { file, opening, error, open }
}

export default function WebSupplierDocuments({
  client,
  view,
  suppliers,
  initialSupplierId
}: {
  client: WebRuntimeClient
  view: SupplierWebView
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  initialSupplierId?: PegolottiLiveSupplierId
}): React.JSX.Element {
  const t = useTranslate()
  const [supplierId, setSupplierId] = useState(initialSupplierId)
  const supplier = suppliers.find((entry) => entry.id === supplierId) ?? suppliers[0]
  return (
    <section className="@container/pego mx-auto w-full max-w-2xl space-y-4 p-4 sm:p-6">
      {supplier && (
        <>
          <Select
            value={supplier.id}
            onValueChange={(id) => {
              const entry = suppliers.find((supplier) => supplier.id === id)
              if (entry) {
                setSupplierId(entry.id)
              }
            }}
          >
            <SelectTrigger
              aria-label={t('pegolotti.suppliers.6ae3e3a7adf9', 'Supplier')}
              className="min-h-11"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {suppliers.map(({ id, name }) => (
                <SelectItem key={id} value={id}>
                  {name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <SupplierDocuments key={supplier.id} supplier={supplier} client={client} view={view} />
        </>
      )}
    </section>
  )
}

function SupplierDocuments({
  client,
  view,
  supplier
}: {
  client: WebRuntimeClient
  view: SupplierWebView
  supplier: PegolottiSupplierDirectoryEntry
}): React.JSX.Element {
  const t = useTranslate()
  const { id: supplierId } = supplier
  const { page, error, loading, refresh, loadMore } = useSupplierWebRecords(client, supplierId)
  const [query, setQuery] = useState('')
  const invoiceFile = useWebInvoice(client, supplierId)
  const search = searchable(query.trim())
  const prices: PegolottiPrice[] = (page?.prices ?? [])
    .filter((price) => searchable(`${price.name} ${price.reference}`).includes(search))
    .map((price) => ({ ...price, supplierId }))
  const invoices: PegolottiInvoice[] = (page?.invoices ?? []).map((invoice) => ({
    ...invoice,
    supplierId
  }))
  const next = view === 'prices' ? page?.nextPriceOffset : page?.nextInvoiceOffset

  function renderInvoiceAction(invoice: PegolottiInvoice): React.JSX.Element {
    if (invoiceFile.file?.id === invoice.id) {
      return (
        <Button asChild variant="outline" className="min-h-11">
          <a href={invoiceFile.file.url} target="_blank" rel="noopener noreferrer">
            {t('pegolotti.suppliers.45ecc214a2f7', 'Open PDF')}
            <span className="sr-only">
              {' '}
              {t('pegolotti.suppliers.4d00fee38272', 'of the invoice')} {invoice.number}
            </span>
          </a>
        </Button>
      )
    }
    return (
      <Button
        variant="outline"
        className="min-h-11"
        disabled={invoiceFile.opening !== null}
        onClick={() => invoiceFile.open(invoice.id)}
        aria-label={t('pegolotti.suppliers.3c4bdaeaade6', 'Prepare PDF for invoice {{value0}}', {
          value0: invoice.number
        })}
      >
        {invoiceFile.opening === invoice.id ? <LoadingSpinner /> : <FileText aria-hidden="true" />}
        {t('pegolotti.suppliers.c9f6e4280fd4', 'PDF')}
      </Button>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">
            {view === 'prices'
              ? t('pegolotti.suppliers.5329c5a32d5c', 'Price tracking')
              : t('pegolotti.suppliers.a837ca4a6804', 'Invoices')}{' '}
            · {supplier.name}
          </h1>
          {page?.lastSyncedAt ? (
            <p className="text-sm text-muted-foreground">
              {t('pegolotti.suppliers.1f6f7f629c0d', 'Last collection on')}{' '}
              <time dateTime={page.lastSyncedAt}>{formatPegolottiDate(page.lastSyncedAt)}</time>
            </p>
          ) : null}
        </div>
        <Button
          variant="outline"
          size="icon"
          className="min-h-11 min-w-11"
          aria-label={t('pegolotti.suppliers.f2e82f99ce55', 'Refresh')}
          disabled={loading}
          onClick={refresh}
        >
          {loading ? <LoadingSpinner /> : <RefreshCw aria-hidden="true" />}
        </Button>
      </div>
      {page && view === 'prices' ? (
        <Input
          type="search"
          className="min-h-11 text-base"
          aria-label={t(
            'pegolotti.suppliers.a332ddf25313',
            'Search prices by product or reference'
          )}
          placeholder={t('pegolotti.suppliers.ff102c0cc0a5', 'Product or reference')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {t(
            'pegolotti.suppliers.655f2e0ddcb1',
            "Could not read this supplier's data. Check that Pegolotti is open on the computer, then refresh."
          )}
        </p>
      ) : null}
      {!page && loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('pegolotti.suppliers.b142213fa87e', 'Loading…')}
        </p>
      ) : null}
      {page ? (
        <PegolottiRecords
          view={view}
          suppliers={[supplier]}
          prices={prices}
          invoices={invoices}
          openInvoice={invoiceFile.open}
          openingInvoice={invoiceFile.opening}
          invoiceError={invoiceFile.error}
          renderInvoiceAction={renderInvoiceAction}
        />
      ) : null}
      {next != null ? (
        <Button
          variant="outline"
          className="min-h-11 w-full"
          disabled={loading}
          onClick={() => loadMore(view, next)}
        >
          {view === 'prices'
            ? t('pegolotti.suppliers.35fd4c92dcd9', 'Load more prices')
            : t('pegolotti.suppliers.8fe90c67e2c3', 'Load more invoices')}
        </Button>
      ) : null}
    </div>
  )
}
