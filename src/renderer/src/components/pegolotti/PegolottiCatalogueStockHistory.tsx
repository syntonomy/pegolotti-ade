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
  return (
    <>
      <PegolottiHistoryCurve
        points={points.map(({ reportedQuantity, ...point }) => ({
          ...point,
          value: reportedQuantity
        }))}
        label="Évolution de la quantité déclarée par le fournisseur"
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
        <table className="w-full text-left text-sm" aria-label="Relevés de stock fournisseur">
          <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">
                Date du relevé
              </th>
              <th scope="col" className="px-3 py-2 text-right font-medium">
                Quantité déclarée
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                Commande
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
                      Confirmée le{' '}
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
                      Hors stock {point.outOfStockOrderAllowed ? 'autorisée' : 'bloquée'}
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
          L’historique du stock est indisponible.
        </p>
        {profileId && (
          <Button size="xs" variant="outline" onClick={() => setRetry((attempt) => attempt + 1)}>
            Réessayer
          </Button>
        )}
      </div>
    )
  }
  return (
    <p role="status" className={cn('text-xs text-muted-foreground', !inline && 'px-3 pb-3')}>
      {points === undefined
        ? 'Chargement des relevés…'
        : 'Aucune quantité de stock relevée pour cette référence.'}
    </p>
  )
}

export function PegolottiCatalogueStockHistory(props: Props) {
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
        Historique du stock fournisseur
      </CollapsibleTrigger>
      <CollapsibleContent>{open && <CatalogueStockHistoryContent {...props} />}</CollapsibleContent>
    </Collapsible>
  )
}
