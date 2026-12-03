import { ChevronRight } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { cn } from '@/lib/class-names'
import { useAppStore } from '@/store'
import type {
  PegolottiCatalogueProduct,
  PegolottiCatalogueProductScope,
  PegolottiStockObservation
} from '../../../../shared/pegolotti-catalogue'
import { formatPegolottiDate } from './pegolotti-format'
import { PegolottiHistoryCurve } from './PegolottiHistoryCurve'
import { useTranslate } from '@/i18n/use-translate'

const wholeNumber = new Intl.NumberFormat('fr-FR')
const decimalTick = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 })

type Props = {
  product: Pick<PegolottiCatalogueProduct, 'id' | 'supplierId'>
  observedAt: string
  read: (input: PegolottiCatalogueProductScope) => Promise<PegolottiStockObservation[] | null>
  inline?: boolean
}

function formatStockTick(value: number, range: number): string {
  return range >= 2 ? wholeNumber.format(Math.round(value)) : decimalTick.format(value)
}

function orderPermission(value: boolean | null): string {
  return value === null ? 'À confirmer' : value ? 'Autorisée' : 'Bloquée'
}

function SupplierStockObservations({
  points,
  inline
}: {
  points: PegolottiStockObservation[]
  inline?: boolean
}) {
  const t = useTranslate()
  return (
    <>
      <PegolottiHistoryCurve
        points={points.map(({ reportedQuantity, ...point }) => ({
          ...point,
          value: reportedQuantity
        }))}
        label={t(
          'pegolotti.stocks.70617be15f0a',
          'History of the quantity declared by the supplier'
        )}
        formatTick={formatStockTick}
        minimumPadding={1}
        step
      />
      <div
        className={cn(
          'overflow-auto scrollbar-sleek',
          inline ? 'rounded-md border border-border' : 'max-h-72'
        )}
      >
        <table
          className="w-full text-left text-sm"
          aria-label={t('pegolotti.stocks.9eae4bf7a14b', 'Supplier stock collections')}
        >
          <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                {t('pegolotti.stocks.e4273560ccb4', 'Collection date')}
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                {t('pegolotti.stocks.4293f4c5881d', 'Declared quantity')}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t('pegolotti.stocks.f7bb29e0bba0', 'Order')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {points.toReversed().map((point) => (
              <tr key={point.observedAt}>
                <td className="px-3 py-2 align-top">
                  <time dateTime={point.observedAt}>{formatPegolottiDate(point.observedAt)}</time>
                  {point.lastSeenAt !== point.observedAt && (
                    <span className="block text-xs text-muted-foreground">
                      {t('pegolotti.stocks.206f04c63a07', 'Confirmed on')}{' '}
                      <time dateTime={point.lastSeenAt}>
                        {formatPegolottiDate(point.lastSeenAt)}
                      </time>
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 text-right align-top font-medium tabular-nums">
                  {wholeNumber.format(point.reportedQuantity)}
                </td>
                <td className="px-3 py-2 align-top">
                  {orderPermission(point.orderAllowed)}
                  {point.outOfStockOrderAllowed !== null && (
                    <span className="block text-xs text-muted-foreground">
                      {t('pegolotti.stocks.f26fc185b0b1', 'Out of stock')}{' '}
                      {point.outOfStockOrderAllowed
                        ? t('pegolotti.stocks.080c32615d8c', 'allowed')
                        : t('pegolotti.stocks.a6c1b0266ef3', 'blocked')}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

function CatalogueStockHistoryContent({ product, observedAt, read, inline }: Props) {
  const t = useTranslate()
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const { id: productId, supplierId } = product
  const [retry, setRetry] = useState(0)
  const scope = JSON.stringify([profileId, supplierId, productId, observedAt, retry])
  const [loaded, setLoaded] = useState<{
    scope: string
    points: PegolottiStockObservation[] | null
  }>()
  useEffect(() => {
    if (!profileId) {
      return
    }
    let current = true
    const finish = (points: PegolottiStockObservation[] | null) => {
      if (current) {
        setLoaded({ scope, points })
      }
    }
    void read({ profileId, supplierId, productId }).then(finish, () => finish(null))
    return () => {
      current = false
    }
  }, [profileId, productId, read, scope, supplierId])

  const points = loaded?.scope === scope ? loaded.points : undefined
  if (profileId && points?.length) {
    return <SupplierStockObservations points={points} inline={inline} />
  }
  if (!profileId || points === null) {
    return (
      <div className={cn('flex flex-wrap items-center gap-2', !inline && 'px-3 pb-3')}>
        <p role="status" className="text-xs text-muted-foreground">
          {t('pegolotti.stocks.5c67969e9fd5', 'Stock history is unavailable.')}
        </p>
        {profileId && (
          <Button size="xs" variant="outline" onClick={() => setRetry((attempt) => attempt + 1)}>
            {t('pegolotti.stocks.f3bd24d6c452', 'Retry')}
          </Button>
        )}
      </div>
    )
  }
  return (
    <p role="status" className={cn('text-xs text-muted-foreground', !inline && 'px-3 pb-3')}>
      {points === undefined
        ? t('pegolotti.stocks.261e27ce15ce', 'Loading collections…')
        : t('pegolotti.stocks.499f9563d652', 'No stock quantity collected for this reference.')}
    </p>
  )
}

export function PegolottiCatalogueStockHistory(props: Props) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  if (props.inline) {
    return <CatalogueStockHistoryContent {...props} />
  }
  return (
    <Collapsible
      className="group/product-stock rounded-md border border-border"
      open={open}
      onOpenChange={setOpen}
    >
      <CollapsibleTrigger variant="summary" className="justify-start">
        <ChevronRight
          aria-hidden="true"
          className="size-4 group-data-[state=open]/product-stock:rotate-90"
        />
        {t('pegolotti.stocks.b9bbd009ef44', 'Supplier stock history')}
      </CollapsibleTrigger>
      <CollapsibleContent>{open && <CatalogueStockHistoryContent {...props} />}</CollapsibleContent>
    </Collapsible>
  )
}
