import { useState } from 'react'
import { Activity } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { PegolottiMetroInvoiceProgress } from '@/components/pegolotti/PegolottiMetroInvoiceProgress'
import { formatPegolottiPromotionCheck } from '@/components/pegolotti/pegolotti-format'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type { PegolottiWebActivity } from '../../../../shared/pegolotti-mobile'
import {
  supplierWorkKindLabel,
  supplierWorkPhase
} from '../../../../shared/pegolotti-supplier-collection-activity'
import type { WebRuntimeClient } from '../runtime/client/web-runtime-client'
import { usePegolottiWebActivity } from './use-pegolotti-web-activity'
import { useTranslate } from '@/i18n/use-translate'

const number = new Intl.NumberFormat('fr-FR')
type ActivityRecord = 'catalogue' | 'invoices' | 'orders'
type OpenActivityRecord = (route: ActivityRecord, supplierId?: PegolottiLiveSupplierId) => void
const workRoutes: Partial<
  Record<'collection' | 'catalogue' | 'promotions' | 'invoices' | 'orders', ActivityRecord>
> = {
  catalogue: 'catalogue',
  promotions: 'catalogue',
  invoices: 'invoices',
  orders: 'orders'
}
const recordLabels: Record<ActivityRecord, string> = {
  catalogue: 'Ouvrir le catalogue',
  invoices: 'Ouvrir les factures',
  orders: 'Ouvrir les commandes'
}

function WebActivitySnapshot({
  data,
  live,
  onOpenRecord
}: {
  data: PegolottiWebActivity
  live: boolean
  onOpenRecord?: OpenActivityRecord
}) {
  const t = useTranslate()
  const { metro, supplierWork, promotionResults, invoiceAnalysis, productReview } = data
  const products =
    productReview &&
    (productReview.discovered > 0 ||
      productReview.ordersExamined > 0 ||
      productReview.ordersToCheck > 0 ||
      productReview.ordersWaitingForCatalogue > 0)
      ? productReview
      : null
  const knownOrders =
    products &&
    products.ordersExamined + products.ordersToCheck + products.ordersWaitingForCatalogue
  return (
    <div className="space-y-4 text-sm" data-activity-live={live || undefined}>
      {metro && (
        <div className="space-y-2">
          <PegolottiMetroInvoiceProgress backfill={metro} />
          {onOpenRecord && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-11"
              onClick={() => onOpenRecord('invoices', 'metro')}
            >
              {t('pegolotti.web.b7b36feba4f8', 'Open METRO invoices')}
            </Button>
          )}
        </div>
      )}
      {supplierWork?.map((work) => {
        const route = workRoutes[work.kind]
        return (
          <section key={`${work.supplierId}:${work.kind}`}>
            <h3 className="font-medium">
              {work.supplierName} · {supplierWorkKindLabel(work.kind)}
            </h3>
            <p>{supplierWorkPhase(work)}</p>
            {work.progress && (
              <p>
                {number.format(work.progress.count)}
                {work.progress.total !== null &&
                  t('pegolotti.web.2b5d22d48eea', ' out of {{value0}}', {
                    value0: number.format(work.progress.total)
                  })}
                {work.progress.unit === 'pdf'
                  ? t('pegolotti.web.3090d11fc01b', ' Saved PDFs')
                  : work.progress.count === 1
                    ? t('pegolotti.web.79e53cef7327', ' reference browsed')
                    : t('pegolotti.web.66181c5c81cb', ' references browsed')}
              </p>
            )}
            {route && onOpenRecord && (
              <Button
                type="button"
                variant="link"
                className="min-h-11 px-0"
                onClick={() => onOpenRecord(route, work.supplierId)}
              >
                {recordLabels[route]}
              </Button>
            )}
          </section>
        )
      })}
      {invoiceAnalysis && (
        <section>
          <h3 className="font-medium">
            {t('pegolotti.web.45a41adaa792', 'Invoice Agent ·')} {invoiceAnalysis.supplierName}
          </h3>
          <p>
            {number.format(invoiceAnalysis.completed)} {t('pegolotti.web.d0d4c469f602', 'out of')}{' '}
            {number.format(invoiceAnalysis.total)}{' '}
            {t('pegolotti.web.a6ef1fb0fcdd', 'PDFs analyzed')}
          </p>
          {onOpenRecord && invoiceAnalysis.supplierId && (
            <Button
              type="button"
              variant="link"
              className="min-h-11 px-0"
              onClick={() => onOpenRecord('invoices', invoiceAnalysis.supplierId)}
            >
              {t('pegolotti.web.50e6388ec652', 'Open invoices for')} {invoiceAnalysis.supplierName}
            </Button>
          )}
        </section>
      )}
      {products && (
        <section>
          <h3 className="font-medium">{t('pegolotti.web.5558f729fad7', 'Product Agent')}</h3>
          {products.discovered > 0 && (
            <p>
              {number.format(products.concluded)} {t('pegolotti.web.d0d4c469f602', 'out of')}{' '}
              {number.format(products.discovered)}{' '}
              {t('pegolotti.web.e55bbadc9cff', 'completed cases')}
            </p>
          )}
          {products.incomplete > 0 && (
            <p>
              {number.format(products.incomplete)} {t('pegolotti.web.1f88462be3f3', 'unresolved')}
            </p>
          )}
          {knownOrders !== null && knownOrders > 0 && (
            <p>
              {t('pegolotti.web.17c20ff7852f', 'Reviewed orders ·')}{' '}
              {number.format(products.ordersExamined)} {t('pegolotti.web.d0d4c469f602', 'out of')}{' '}
              {number.format(knownOrders)}
            </p>
          )}
          {products.ordersWaitingForCatalogue > 0 && (
            <p>
              {number.format(products.ordersWaitingForCatalogue)}{' '}
              {t('pegolotti.web.b91d3d2e599c', 'orders are awaiting their catalogue')}
            </p>
          )}
          {onOpenRecord && (
            <Button
              type="button"
              variant="link"
              className="min-h-11 px-0"
              onClick={() => onOpenRecord('orders')}
            >
              {t('pegolotti.web.be7073231d06', 'Open orders')}
            </Button>
          )}
        </section>
      )}
      {!!promotionResults?.length && (
        <section>
          <h3 className="font-medium">
            {t('pegolotti.web.7782d43f938d', 'Latest promotion collections')}
          </h3>
          <ul className="mt-1 divide-y divide-border">
            {promotionResults.map(({ supplierId, supplierName, check }) => (
              <li key={supplierId} className="py-2">
                <p>{supplierName}</p>
                <p className="text-muted-foreground">{formatPegolottiPromotionCheck(check)}</p>
                {onOpenRecord && (
                  <Button
                    type="button"
                    variant="link"
                    className="min-h-11 px-0"
                    onClick={() => onOpenRecord('catalogue', supplierId)}
                  >
                    {t('pegolotti.web.0bb3fa367302', 'Open catalogue for')} {supplierName}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
      {!metro &&
        !supplierWork?.length &&
        !promotionResults?.length &&
        !invoiceAnalysis &&
        !products && <p>{t('pegolotti.web.f8c1cd081e7c', 'No processing shown yet.')}</p>}
    </div>
  )
}

export function PegolottiWebActivityButton({
  client,
  onOpenRecord
}: {
  client: WebRuntimeClient
  onOpenRecord?: OpenActivityRecord
}) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const { data, offline, live } = usePegolottiWebActivity(client, open)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" className="min-h-11 hover:bg-white/10 hover:text-white">
          <Activity aria-hidden="true" /> {t('pegolotti.web.4e2fa2387e69', 'Activity')}
        </Button>
      </DialogTrigger>
      <DialogContent scrollable className="max-h-[80dvh]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('pegolotti.web.ca829b40837a', 'Desktop activity')}</DialogTitle>
        </DialogHeader>
        {offline && (
          <p role="status">
            {data
              ? t(
                  'pegolotti.web.7aa5f578c1a8',
                  'Last figures received. The desktop is no longer responding.'
                )
              : t('pegolotti.web.7777838986d7', 'The desktop is no longer responding.')}
          </p>
        )}
        {!offline && data === undefined && (
          <p role="status">{t('pegolotti.web.6aee2c4ea812', 'Loading processing…')}</p>
        )}
        {!offline && data === null && (
          <p role="status">
            {t('pegolotti.web.f8489157ca34', 'Activity tracking is unavailable on this desktop.')}
          </p>
        )}
        {data && (
          <WebActivitySnapshot
            data={data}
            live={live}
            onOpenRecord={
              onOpenRecord &&
              ((route, supplierId) => {
                setOpen(false)
                onOpenRecord(route, supplierId)
              })
            }
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
