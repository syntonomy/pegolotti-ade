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
              Ouvrir les factures METRO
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
                {work.progress.total !== null && ` sur ${number.format(work.progress.total)}`}
                {work.progress.unit === 'pdf'
                  ? ' PDF enregistrés'
                  : work.progress.count === 1
                    ? ' référence parcourue'
                    : ' références parcourues'}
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
          <h3 className="font-medium">Agent Factures · {invoiceAnalysis.supplierName}</h3>
          <p>
            {number.format(invoiceAnalysis.completed)} sur {number.format(invoiceAnalysis.total)}{' '}
            PDF analysés
          </p>
          {onOpenRecord && invoiceAnalysis.supplierId && (
            <Button
              type="button"
              variant="link"
              className="min-h-11 px-0"
              onClick={() => onOpenRecord('invoices', invoiceAnalysis.supplierId)}
            >
              Ouvrir les factures de {invoiceAnalysis.supplierName}
            </Button>
          )}
        </section>
      )}
      {products && (
        <section>
          <h3 className="font-medium">Agent Produits</h3>
          {products.discovered > 0 && (
            <p>
              {number.format(products.concluded)} sur {number.format(products.discovered)} dossiers
              conclus
            </p>
          )}
          {products.incomplete > 0 && <p>{number.format(products.incomplete)} sans conclusion</p>}
          {knownOrders !== null && knownOrders > 0 && (
            <p>
              Commandes examinées · {number.format(products.ordersExamined)} sur{' '}
              {number.format(knownOrders)}
            </p>
          )}
          {products.ordersWaitingForCatalogue > 0 && (
            <p>
              {number.format(products.ordersWaitingForCatalogue)} commandes attendent leur catalogue
            </p>
          )}
          {onOpenRecord && (
            <Button
              type="button"
              variant="link"
              className="min-h-11 px-0"
              onClick={() => onOpenRecord('orders')}
            >
              Ouvrir les commandes
            </Button>
          )}
        </section>
      )}
      {!!promotionResults?.length && (
        <section>
          <h3 className="font-medium">Derniers relevés de promotions</h3>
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
                    Ouvrir le catalogue de {supplierName}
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
        !products && <p>Aucun traitement affiché pour le moment.</p>}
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
  const [open, setOpen] = useState(false)
  const { data, offline, live } = usePegolottiWebActivity(client, open)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" className="min-h-11 hover:bg-white/10 hover:text-white">
          <Activity aria-hidden="true" /> Activité
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[80dvh] overflow-y-auto" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Activité du bureau</DialogTitle>
        </DialogHeader>
        {offline && (
          <p role="status">
            {data
              ? 'Derniers chiffres reçus. Le bureau ne répond plus.'
              : 'Le bureau ne répond plus.'}
          </p>
        )}
        {!offline && data === undefined && <p role="status">Chargement des traitements…</p>}
        {!offline && data === null && (
          <p role="status">Le suivi d’activité est indisponible sur ce bureau.</p>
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
