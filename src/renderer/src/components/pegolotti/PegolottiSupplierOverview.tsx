import { pegolottiCatalogueFormat } from '../../../../shared/pegolotti-product-measurements'
import { ArrowRight, BookOpen, ClipboardList, History, ReceiptText } from 'lucide-react'
import { useEffect, useState } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import {
  isPegolottiLiveSupplierId,
  type PegolottiInvoice,
  type PegolottiLiveSupplierId,
  type PegolottiSupplier
} from '../../../../shared/pegolotti'
import type { PegolottiSupplierOrderPreview } from '../../../../shared/pegolotti-supplier-records'
import type { PegolottiCatalogueProduct } from '../../../../shared/pegolotti-catalogue'
import { PegolottiCatalogueFreshness } from './PegolottiCatalogueFreshness'
import {
  formatPegolottiAmount,
  formatPegolottiDate,
  formatPegolottiInvoiceTitle
} from './pegolotti-format'
import { PegolottiOfferAvailability } from './PegolottiOfferAvailability'
import { PegolottiCataloguePrices } from './PegolottiCataloguePrices'
import { PegolottiOrderHistoryCoverage } from './PegolottiOrderHistoryCoverage'
import { useTranslate } from '@/i18n/use-translate'

const countFormat = new Intl.NumberFormat('fr-FR')
const recordPresentation = {
  orders: {
    name: 'Commandes',
    icon: ClipboardList,
    link: 'Voir les commandes',
    count: (value: number) => `${countFormat.format(value)} commande${value === 1 ? '' : 's'}`
  },
  invoices: {
    name: 'Factures',
    icon: ReceiptText,
    link: 'Voir les factures',
    count: (value: number) => `${countFormat.format(value)} facture${value === 1 ? '' : 's'}`
  }
} as const

export function SupplierCataloguePreview({
  supplierId
}: {
  supplierId: PegolottiLiveSupplierId
}): React.JSX.Element {
  const t = useTranslate()
  const api = window.api?.pegolotti
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const [result, setResult] = useState<{
    profileId: string
    supplierId: PegolottiLiveSupplierId
    products: PegolottiCatalogueProduct[] | null
  }>()

  useEffect(() => {
    if (!profileId || !api?.catalogueProducts) {
      return
    }
    let active = true
    let revision = 0
    const refresh = () => {
      const request = (revision += 1)
      const receive = (products: PegolottiCatalogueProduct[] | null) => {
        const current = useAppStore.getState()
        if (
          active &&
          request === revision &&
          !current.orcaProfileSwitching &&
          current.activeOrcaProfileId === profileId
        ) {
          setResult((previous) =>
            !products && previous?.profileId === profileId && previous.supplierId === supplierId
              ? previous
              : { profileId, supplierId, products }
          )
        }
      }
      void api.catalogueProducts(supplierId, { query: '', offset: 0, limit: 3 }).then(
        ({ products }) => receive(products),
        () => receive(null)
      )
    }
    const unsubscribe = api.onSupplierChange?.((id) => {
      if (id === supplierId) {
        refresh()
      }
    })
    refresh()
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [api, profileId, supplierId])

  const products =
    result?.profileId === profileId && result.supplierId === supplierId
      ? result.products
      : undefined

  return (
    <section
      aria-label={t('pegolotti.suppliers.38f8e629b0b7', 'Supplier catalogue')}
      className="space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{t('pegolotti.suppliers.81bc07b46068', 'Item preview')}</h3>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => requestPegolottiNavigation({ destination: 'catalogue', supplierId })}
        >
          {t('pegolotti.suppliers.30356cd2db73', 'View catalogue')}{' '}
          <ArrowRight aria-hidden="true" />
        </Button>
      </div>
      {products?.length ? (
        <div className="overflow-x-auto rounded-md border border-border">
          <table
            className="w-full text-sm"
            aria-label={t('pegolotti.suppliers.31b5e88f3301', 'Supplier catalogue preview')}
          >
            <thead className="bg-muted text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-semibold">
                  {t('pegolotti.suppliers.a26ad40a46b6', 'Item')}
                </th>
                <th scope="col" className="px-3 py-2 font-semibold">
                  {t('pegolotti.suppliers.a776904d9fd2', 'Pack size')}
                </th>
                <th scope="col" className="px-3 py-2 font-semibold whitespace-nowrap">
                  {t('pegolotti.suppliers.0675e6d5ed5a', 'Collected price')}
                </th>
                <th scope="col" className="px-3 py-2 font-semibold">
                  {t('pegolotti.suppliers.276666d01689', 'Availability')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {products.map((product) => (
                <tr key={product.id}>
                  <th scope="row" className="px-3 py-2.5 text-left font-medium wrap-anywhere">
                    {product.name}
                  </th>
                  <td className="px-3 py-2.5 text-muted-foreground">
                    {[
                      ...new Set([
                        pegolottiCatalogueFormat(product),
                        product.packaging,
                        product.unit
                      ])
                    ]
                      .filter(Boolean)
                      .join(' · ') || '—'}
                  </td>
                  <td className="px-3 py-2.5 tabular-nums whitespace-nowrap">
                    <PegolottiCataloguePrices product={product} />
                  </td>
                  <td className="px-3 py-2.5">
                    <PegolottiOfferAvailability availability={product.availability} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          {products === null || !profileId || !api?.catalogueProducts
            ? t('pegolotti.suppliers.f2e89f323446', 'The catalogue preview is unavailable.')
            : products
              ? t('pegolotti.suppliers.92e5f3b1cf4b', 'No product sheets saved.')
              : t('pegolotti.suppliers.da68e8fed3d0', 'Loading catalogue…')}
        </p>
      )}
    </section>
  )
}

type SupplierRecord = keyof typeof recordPresentation
type SupplierDataTab = 'catalogue' | SupplierRecord

export function PegolottiSupplierOverview({
  supplier,
  orderCount,
  invoiceCount,
  onOpenTab
}: {
  supplier: PegolottiSupplier
  orderCount: number
  invoiceCount: number
  onOpenTab: (tab: SupplierDataTab) => void
}): React.JSX.Element {
  const t = useTranslate()
  const catalogueAvailable =
    !supplier.connectorArchived && supplier.connector?.catalogue !== 'unavailable'
  const tabs = [
    {
      id: 'catalogue',
      name: 'Catalogue',
      icon: BookOpen,
      detail: 'Articles et prix relevés',
      available: catalogueAvailable
    },
    {
      id: 'orders',
      ...recordPresentation.orders,
      detail: recordPresentation.orders.count(orderCount),
      available: true
    },
    {
      id: 'invoices',
      ...recordPresentation.invoices,
      detail: recordPresentation.invoices.count(invoiceCount),
      available: true
    }
  ] as const

  return (
    <div className="@container/supplier space-y-4">
      {isPegolottiLiveSupplierId(supplier.id) && (
        <ul
          aria-label={t('pegolotti.suppliers.dca6b1e214e2', 'Supplier data')}
          className="grid gap-2 @xl/supplier:auto-cols-fr @xl/supplier:grid-flow-col"
        >
          {tabs
            .filter(({ available }) => available)
            .map(({ id, name, icon: Icon, detail }) => (
              <li key={id} className="min-w-0">
                <Button
                  type="button"
                  variant="outline"
                  className="h-full min-h-16 w-full justify-start gap-3 px-3 py-2.5 text-left whitespace-normal"
                  onClick={() => onOpenTab(id)}
                >
                  <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                    <Icon aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{name}</span>
                    <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                      {detail}
                    </span>
                  </span>
                  <ArrowRight aria-hidden="true" className="text-muted-foreground" />
                </Button>
              </li>
            ))}
        </ul>
      )}
      {supplier.lastSyncedAt && Number.isFinite(Date.parse(supplier.lastSyncedAt)) && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <History aria-hidden="true" className="size-4" />
          {t('pegolotti.suppliers.72f59f6736df', 'Last collection on')}{' '}
          <time dateTime={supplier.lastSyncedAt}>{formatPegolottiDate(supplier.lastSyncedAt)}</time>
        </p>
      )}
      {catalogueAvailable && (
        <PegolottiCatalogueFreshness observedAt={supplier.catalogueObservedAt} />
      )}
      <PegolottiOrderHistoryCoverage coverage={supplier.orderCoverage} />
    </div>
  )
}

export function PegolottiSupplierRecordPreview({
  supplierId,
  record,
  count,
  orderSource,
  records: documents
}: {
  supplierId: PegolottiLiveSupplierId
  record: SupplierRecord
  count: number
  orderSource?: PegolottiSupplier['orderSource']
  records?: readonly (PegolottiSupplierOrderPreview | PegolottiInvoice)[]
}): React.JSX.Element {
  const t = useTranslate()
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const { name, link, count: label } = recordPresentation[record]
  const recent = documents
    ?.flatMap<{ id: string; title: string; date: string | null; totalCents: number | null }>(
      (document) => {
        if (document.supplierId !== supplierId) {
          return []
        }
        if (record === 'orders' && 'reference' in document) {
          return [
            {
              id: document.id,
              title: document.reference,
              date: document.orderedOn ?? document.sourceInvoiceIssuedOn ?? null,
              totalCents: document.totalCents
            }
          ]
        }
        if (record === 'invoices' && 'issuedOn' in document) {
          return [
            {
              id: document.id,
              title: formatPegolottiInvoiceTitle(document),
              date: document.issuedOn,
              totalCents: document.totalCents
            }
          ]
        }
        return []
      }
    )
    .sort((left, right) => (right.date ?? '').localeCompare(left.date ?? ''))
    .slice(0, 3)

  function openDocument(id: string): void {
    const current = useAppStore.getState()
    if (!profileId || current.activeOrcaProfileId !== profileId || current.orcaProfileSwitching) {
      return
    }
    if (record === 'orders') {
      requestPegolottiNavigation({
        destination: 'orders',
        supplierId,
        orderFocus: { profileId, id }
      })
    } else {
      requestPegolottiNavigation({
        destination: 'invoices',
        supplierId,
        invoiceFocus: { profileId, id }
      })
    }
  }

  return (
    <section
      aria-label={t('pegolotti.suppliers.7c64ab90abe4', '{{value0}} from the supplier', {
        value0: name
      })}
      className="space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-1">
          <h3 className="font-semibold tabular-nums">{label(count)}</h3>
          {record === 'orders' && orderSource && count > 0 && (
            <p className="text-xs text-muted-foreground">
              {orderSource === 'invoice'
                ? t('pegolotti.suppliers.a9e2af5a6a33', 'Orders reconstructed from invoices.')
                : t('pegolotti.suppliers.7f6797982af9', 'Orders collected from the portal.')}
            </p>
          )}
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => requestPegolottiNavigation({ destination: record, supplierId })}
        >
          {link} <ArrowRight aria-hidden="true" />
        </Button>
      </div>
      {recent && recent.length > 0 && (
        <ul
          aria-label={t('pegolotti.suppliers.cc8e00e67cf5', '{{value0}} recent', { value0: name })}
          className="divide-y divide-border rounded-md border border-border"
        >
          {recent.map(({ id, title, date, totalCents }) => (
            <li key={id}>
              <Button
                type="button"
                variant="ghost"
                disabled={!profileId}
                className="h-auto min-h-12 w-full gap-3 px-3 py-2 text-left whitespace-normal"
                onClick={() => openDocument(id)}
              >
                <span className="min-w-0 flex-1 break-words">
                  <span className="block">{title}</span>
                  {date && Number.isFinite(Date.parse(date)) && (
                    <time
                      dateTime={date}
                      className="block text-xs font-normal text-muted-foreground"
                    >
                      {formatPegolottiDate(date)}
                    </time>
                  )}
                </span>
                {totalCents !== null && (
                  <span className="shrink-0 whitespace-nowrap tabular-nums">
                    {formatPegolottiAmount(totalCents)}
                  </span>
                )}
                <ArrowRight aria-hidden="true" className="text-muted-foreground" />
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
