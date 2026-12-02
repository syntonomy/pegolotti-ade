import { useEffect, useState } from 'react'
import {
  PegolottiSupplierOverviewSchema,
  type PegolottiSupplierOverview
} from '../../../../shared/pegolotti-mobile'
import type { WebRuntimeClient } from '../runtime/client/web-runtime-client'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import { callPegolottiWeb } from './pegolotti-web-rpc'

export type SupplierWebView = 'prices' | 'invoices'
type PageRequest = {
  view?: SupplierWebView
  offset?: number
}

function appendPage<T>(existing: T[], incoming: T[], key: (row: T) => string): T[] {
  return [...new Map([...existing, ...incoming].map((row) => [key(row), row])).values()]
}

function combinePage(
  existing: PegolottiSupplierOverview | null,
  page: PegolottiSupplierOverview,
  view?: SupplierWebView
): PegolottiSupplierOverview {
  if (!existing || !view) {
    return page
  }
  return view === 'prices'
    ? {
        ...page,
        prices: appendPage(existing.prices, page.prices, (row) => row.reference),
        invoices: existing.invoices,
        nextInvoiceOffset: existing.nextInvoiceOffset
      }
    : {
        ...page,
        prices: existing.prices,
        nextPriceOffset: existing.nextPriceOffset,
        invoices: appendPage(existing.invoices, page.invoices, (row) => row.id)
      }
}

export function useSupplierWebRecords(
  client: WebRuntimeClient,
  supplierId: PegolottiLiveSupplierId
) {
  const [page, setPage] = useState<PegolottiSupplierOverview | null>(null)
  const [error, setError] = useState(false)
  const [loading, setLoading] = useState(true)
  const [request, setRequest] = useState<PageRequest>({})

  useEffect(() => {
    const controller = new AbortController()
    const { view, offset } = request
    const params =
      view === 'prices'
        ? { priceOffset: offset }
        : view === 'invoices'
          ? { invoiceOffset: offset }
          : {}
    setLoading(true)
    setError(false)
    void callPegolottiWeb(
      client,
      'pegolotti.web.supplier.overview',
      { supplierId, ...params },
      controller.signal
    )
      .then((result) => PegolottiSupplierOverviewSchema.parse(result))
      .then((result) => {
        if (!controller.signal.aborted) {
          setPage((previous) => combinePage(previous, result, view))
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
  }, [client, request, supplierId])

  return {
    page,
    error,
    loading,
    refresh: () => setRequest({}),
    loadMore: (view: SupplierWebView, offset: number) => setRequest({ view, offset })
  }
}
