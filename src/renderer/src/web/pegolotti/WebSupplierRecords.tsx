import { useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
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
import { formatPegolottiAmount, formatPegolottiDate } from '@/components/pegolotti/pegolotti-format'
import {
  pegolottiSupplierName,
  type PegolottiLiveSupplierId,
  type PegolottiSupplierDirectoryEntry
} from '../../../../shared/pegolotti'
import {
  PEGOLOTTI_WEB_RECORD_PAGE_SIZE,
  PegolottiWebCatalogueSchema,
  PegolottiWebOrdersSchema,
  type PegolottiWebCatalogue,
  type PegolottiWebOrders
} from '../../../../shared/pegolotti-web-records'
import type { WebRuntimeClient } from '../runtime/client/web-runtime-client'
import { callPegolottiWeb } from './pegolotti-web-rpc'
import { useTranslate } from '@/i18n/use-translate'

type View = 'orders' | 'catalogue'
type Page =
  | { view: 'orders'; data: PegolottiWebOrders }
  | { view: 'catalogue'; data: PegolottiWebCatalogue }

const matchLabel = {
  matched: 'Article retrouvé dans le catalogue',
  unmatched: 'Article à rapprocher',
  ambiguous: 'Plusieurs références possibles'
}
const quantityFormat = new Intl.NumberFormat('fr-FR')

function OrderRow({
  order,
  supplierName
}: {
  order: PegolottiWebOrders['rows'][number]
  supplierName: string
}): React.JSX.Element {
  const t = useTranslate()
  const date = order.date && Number.isFinite(Date.parse(order.date)) ? order.date : null
  return (
    <li className="space-y-2 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words font-medium">{order.reference}</h2>
          <p className="text-sm text-muted-foreground">
            {supplierName}
            {date ? ` · ${formatPegolottiDate(date)}` : ''}
          </p>
        </div>
        {order.amountCents !== null ? (
          <span className="shrink-0 font-medium tabular-nums">
            {formatPegolottiAmount(order.amountCents)}
          </span>
        ) : null}
      </div>
      <p className="text-sm text-muted-foreground">
        {order.source === 'invoice'
          ? t('pegolotti.suppliers.a3183b0cf65b', 'Reconstructed from the invoice')
          : t('pegolotti.suppliers.2e576f702966', 'Supplier history')}
        {order.status ? ` · ${order.status}` : ''}
      </p>
      {order.lines.length ? (
        <details>
          <summary className="cursor-pointer rounded-md py-2 text-sm font-medium">
            {order.lineCount}{' '}
            {order.lineCount === 1
              ? t('pegolotti.suppliers.5222f7a879a2', 'item')
              : t('pegolotti.suppliers.926a34640252', 'items')}
          </summary>
          <ul className="divide-y rounded-md border">
            {order.lines.map((line, index) => (
              <li key={index} className="flex justify-between gap-3 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="break-words">{line.name}</p>
                  <p className="text-xs text-muted-foreground">{matchLabel[line.catalogueMatch]}</p>
                </div>
                {line.quantity !== null ? (
                  <span className="shrink-0 tabular-nums">
                    × {quantityFormat.format(line.quantity)}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
          {order.lineCount > order.lines.length ? (
            <p className="pt-2 text-xs text-muted-foreground">
              {order.lines.length}{' '}
              {t('pegolotti.suppliers.fadb0d453f6d', 'first items. View details on the computer.')}
            </p>
          ) : null}
        </details>
      ) : order.detailsStatus === 'unavailable' ? (
        <p className="text-sm text-muted-foreground">
          {t('pegolotti.suppliers.1ea9b91f34bf', 'Item details unavailable')}
        </p>
      ) : null}
    </li>
  )
}

function ProductRow({
  product
}: {
  product: PegolottiWebCatalogue['rows'][number]
}): React.JSX.Element {
  const t = useTranslate()
  const details = [product.brand, product.category, product.packaging, product.variant].filter(
    Boolean
  )
  const observedAt = Number.isFinite(Date.parse(product.observedAt))
    ? formatPegolottiDate(product.observedAt)
    : null
  return (
    <li className="flex items-start justify-between gap-3 p-4">
      <div className="min-w-0 space-y-1">
        <h2 className="break-words font-medium">{product.name}</h2>
        {details.length ? (
          <p className="text-sm text-muted-foreground">{details.join(' · ')}</p>
        ) : null}
        {product.reference ? (
          <p className="text-sm text-muted-foreground">
            {t('pegolotti.suppliers.8a58754d8afb', 'Ref.')} {product.reference}
          </p>
        ) : null}
      </div>
      <div className="max-w-[45%] shrink-0 text-right text-sm">
        {product.amountCents == null ? (
          <p className="text-muted-foreground">
            {t('pegolotti.suppliers.5373c5988990', 'Price unavailable')}
          </p>
        ) : (
          <p className="font-medium tabular-nums">
            {[formatPegolottiAmount(product.amountCents), product.taxBasis]
              .filter(Boolean)
              .join(' ')}
            {product.unit ? (
              <span className="block text-muted-foreground">{product.unit}</span>
            ) : null}
          </p>
        )}
        {product.promotion === 'active' ? (
          <p className="text-muted-foreground">
            {t('pegolotti.suppliers.32633bc54585', 'Promotion')}
          </p>
        ) : null}
        {product.availability === 'unavailable' ? (
          <p className="text-muted-foreground">
            {t('pegolotti.suppliers.9c7a20e7c6e8', 'Unavailable')}
          </p>
        ) : null}
        {observedAt ? (
          <p className="text-xs text-muted-foreground">
            {t('pegolotti.suppliers.77ff4dc9e721', 'Collected on')} {observedAt}
          </p>
        ) : null}
      </div>
    </li>
  )
}

export default function WebSupplierRecords({
  client,
  view,
  suppliers,
  initialSupplierId
}: {
  client: WebRuntimeClient
  view: View
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  initialSupplierId?: PegolottiLiveSupplierId
}): React.JSX.Element {
  const t = useTranslate()
  const [selectedSupplier, selectSupplier] = useState<PegolottiLiveSupplierId | null>(
    initialSupplierId ?? null
  )
  const supplier =
    selectedSupplier === 'all' && view === 'orders'
      ? 'all'
      : (suppliers.find(({ id }) => id === selectedSupplier)?.id ??
        (view === 'orders' ? 'all' : suppliers[0]?.id))
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [offset, setOffset] = useState(0)
  const [revision, setRevision] = useState(0)
  const [page, setPage] = useState<Page | null>(null)
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(true)
  const top = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!supplier) {
      return
    }
    const controller = new AbortController()
    const orders = view === 'orders'
    setPage(null)
    setLoading(true)
    setError(false)
    void callPegolottiWeb(
      client,
      orders ? 'pegolotti.web.orders' : 'pegolotti.web.catalogue',
      {
        ...(supplier === 'all' ? {} : { supplierId: supplier }),
        offset,
        ...(orders ? {} : { query })
      },
      controller.signal
    )
      .then((result): Page =>
        orders
          ? { view, data: PegolottiWebOrdersSchema.parse(result) }
          : { view, data: PegolottiWebCatalogueSchema.parse(result) }
      )
      .then((result) => {
        if (!controller.signal.aborted) {
          setPage(result)
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setError(true)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [client, view, supplier, query, offset, revision])

  function goTo(offset: number): void {
    setOffset(offset)
    top.current?.scrollIntoView({ block: 'start' })
  }

  const next = page?.data.nextOffset
  return (
    <section ref={top} className="mx-auto w-full max-w-2xl space-y-4 p-4 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <h1 className="text-lg font-semibold">
          {view === 'orders'
            ? t('pegolotti.suppliers.f7f1b8e21af2', 'Orders')
            : t('pegolotti.suppliers.abb27d554fcb', 'Catalogue')}
        </h1>
        <Button
          variant="outline"
          size="icon"
          className="min-h-11 min-w-11"
          aria-label={t('pegolotti.suppliers.89e044c6c5de', 'Refresh')}
          disabled={loading}
          onClick={() => setRevision((value) => value + 1)}
        >
          {loading ? <LoadingSpinner /> : <RefreshCw aria-hidden="true" />}
        </Button>
      </div>
      <Select
        value={supplier}
        onValueChange={(value) => {
          const choice =
            value === 'all' && view === 'orders'
              ? 'all'
              : suppliers.find(({ id }) => id === value)?.id
          if (choice) {
            selectSupplier(choice)
            setOffset(0)
          }
        }}
      >
        <SelectTrigger
          className="min-h-11 w-full"
          aria-label={t('pegolotti.suppliers.7db2e133d6cf', 'Supplier')}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {view === 'orders' ? (
            <SelectItem value="all">
              {t('pegolotti.suppliers.363a421c15a7', 'All suppliers')}
            </SelectItem>
          ) : null}
          {suppliers.map(({ id, name }) => (
            <SelectItem key={id} value={id}>
              {name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {view === 'catalogue' ? (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            setQuery(input.trim())
            setOffset(0)
          }}
        >
          <Input
            aria-label={t('pegolotti.suppliers.4817418c2248', 'Product or reference')}
            type="search"
            placeholder={t('pegolotti.suppliers.4817418c2248', 'Product or reference')}
            maxLength={120}
            value={input}
            onChange={(event) => setInput(event.target.value)}
            className="min-h-11 text-base"
          />
          <Button type="submit" variant="secondary" className="min-h-11">
            {t('pegolotti.suppliers.c89d2974097f', 'Search')}
          </Button>
        </form>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {t(
            'pegolotti.suppliers.4597936ec0ae',
            'Could not read data. Check that Pegolotti is open on the computer, then refresh.'
          )}
        </p>
      ) : null}
      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t('pegolotti.suppliers.d195afd7e4b1', 'Loading…')}
        </p>
      ) : null}
      {page?.view === 'catalogue' && page.data.total > 0 ? (
        <p className="text-sm text-muted-foreground">
          {quantityFormat.format(page.data.total)}{' '}
          {page.data.total === 1
            ? t('pegolotti.suppliers.c1629be31fb4', 'product')
            : t('pegolotti.suppliers.12c884125769', 'products')}
        </p>
      ) : null}
      {page?.data.rows.length ? (
        <ul className="divide-y rounded-lg border">
          {page.view === 'orders'
            ? page.data.rows.map((order) => (
                <OrderRow
                  key={`${order.supplierId}:${order.id}`}
                  order={order}
                  supplierName={pegolottiSupplierName(order.supplierId, suppliers)}
                />
              ))
            : page.data.rows.map((product) => <ProductRow key={product.id} product={product} />)}
        </ul>
      ) : page ? (
        <p className="rounded-lg border p-4 text-sm text-muted-foreground">
          {view === 'orders'
            ? t('pegolotti.suppliers.4bc2918ee918', 'No orders saved.')
            : t('pegolotti.suppliers.aa98e2662ae6', 'No matching products in the saved catalogue.')}
        </p>
      ) : null}
      {offset > 0 || next != null ? (
        <nav
          aria-label={t('pegolotti.suppliers.9207be27443c', 'Result pages')}
          className="flex justify-between gap-3"
        >
          <Button
            variant="outline"
            className="min-h-11"
            disabled={loading || offset === 0}
            onClick={() => goTo(Math.max(0, offset - PEGOLOTTI_WEB_RECORD_PAGE_SIZE))}
          >
            {t('pegolotti.suppliers.c430538c0f0c', 'Previous')}
          </Button>
          <Button
            variant="outline"
            className="min-h-11"
            disabled={loading || next == null}
            onClick={() => {
              if (next != null) {
                goTo(next)
              }
            }}
          >
            {t('pegolotti.suppliers.d8a1f7e3f623', 'Next')}
          </Button>
        </nav>
      ) : null}
    </section>
  )
}
