import { useRef, useState } from 'react'
import { ArrowRight, ListEnd } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import { useMountedRef } from '@/hooks/useMountedRef'
import {
  pegolottiSupplierName,
  type PegolottiSupplierDirectoryEntry
} from '../../../../shared/pegolotti'
import {
  PEGOLOTTI_STORE_RELATIONSHIP_LABELS,
  type PegolottiStoreProduct
} from '../../../../shared/pegolotti-restaurant-store'
import type {
  PegolottiStoreOfferComparison as Comparison,
  PegolottiStoreOfferComparisonTarget
} from '../../../../shared/pegolotti-store-offer-comparison'
import {
  formatPegolottiAmount,
  formatPegolottiDate,
  formatPegolottiUnitPrice
} from './pegolotti-format'
import { PegolottiOfferAvailability } from './PegolottiOfferAvailability'
import { restaurantUnitLabels } from './PegolottiStoreSelect'

type Reading = { status: 'loading' | 'unavailable' } | { status: 'ready'; comparison: Comparison }

export function PegolottiStoreOfferComparison({
  product,
  profileId,
  suppliers,
  read,
  singleReference
}: {
  product: PegolottiStoreProduct
  profileId: string
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  read: (target: PegolottiStoreOfferComparisonTarget) => Promise<Comparison>
  singleReference?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [reading, setReading] = useState<Reading>({ status: 'loading' })
  const mounted = useMountedRef()
  const request = useRef(0)

  function changeOpen(next: boolean): void {
    if (!next) {
      request.current++
    }
    setOpen(next)
  }

  async function compare(): Promise<void> {
    const current = ++request.current
    changeOpen(true)
    setReading({ status: 'loading' })
    try {
      const comparison = await read({ profileId, productId: product.id })
      if (mounted.current && request.current === current) {
        setReading({ status: 'ready', comparison })
      }
    } catch {
      if (mounted.current && request.current === current) {
        setReading({ status: 'unavailable' })
      }
    }
  }

  const unit = restaurantUnitLabels[product.unit]
  const title = singleReference ? 'Vérifier la référence' : 'Comparer les références'
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? void compare() : changeOpen(false))}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm">
          <ListEnd aria-hidden="true" /> {title}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85vh] overflow-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {product.name}
            {reading.status === 'ready' && (
              <> · Comparaison du {formatPegolottiDate(reading.comparison.asOf)}</>
            )}
          </DialogDescription>
        </DialogHeader>
        {reading.status === 'loading' && <p role="status">Vérification des offres en cours…</p>}
        {reading.status === 'unavailable' && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status">Comparaison indisponible pour cet article.</p>
            <Button type="button" variant="outline" onClick={() => void compare()}>
              Réessayer
            </Button>
          </div>
        )}
        {reading.status === 'ready' && reading.comparison.rows.length === 0 && (
          <p role="status">Aucune référence active à comparer.</p>
        )}
        {reading.status === 'ready' && reading.comparison.rows.length > 0 && (
          <div className="scrollbar-sleek overflow-x-auto">
            <table
              className="w-full whitespace-nowrap text-left text-sm"
              aria-label="Références comparées"
            >
              <thead className="border-b border-border bg-muted text-xs text-muted-foreground">
                <tr>
                  {[
                    'Référence',
                    'Conditionnement',
                    'Prix relevé',
                    `Prix par ${unit}`,
                    'Disponibilité'
                  ].map((label) => (
                    <th key={label} scope="col" className="px-4 py-2 font-medium">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {reading.comparison.rows.map((offer) => (
                  <tr key={offer.id}>
                    <th scope="row" className="min-w-44 px-4 py-2 whitespace-normal font-normal">
                      <p className="font-medium">{offer.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {pegolottiSupplierName(offer.supplierId, suppliers)} ·{' '}
                        {offer.defaultReference
                          ? 'Référence par défaut'
                          : offer.relationship
                            ? PEGOLOTTI_STORE_RELATIONSHIP_LABELS[offer.relationship]
                            : 'Référence approuvée'}
                        {offer.reference && <> · Réf. {offer.reference}</>}
                      </p>
                      {offer.usageComment && (
                        <p className="mt-1 text-xs text-muted-foreground">{offer.usageComment}</p>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className="mt-1 -ml-2"
                        onClick={() => {
                          changeOpen(false)
                          requestPegolottiNavigation({
                            destination: 'catalogue',
                            supplierId: offer.supplierId,
                            productId: offer.supplierProductId
                          })
                        }}
                      >
                        Fiche catalogue <ArrowRight aria-hidden="true" />
                      </Button>
                      {offer.selection && (
                        <Button
                          type="button"
                          variant="outline"
                          size="xs"
                          className="mt-1"
                          onClick={() => {
                            if (
                              offer.selection &&
                              requestPegolottiNavigation({
                                destination: 'store',
                                basketDraftChange: { ...offer.selection, profileId }
                              })
                            ) {
                              changeOpen(false)
                            }
                          }}
                        >
                          Utiliser cette référence
                        </Button>
                      )}
                    </th>
                    <td className="min-w-28 px-4 py-2 whitespace-normal">
                      {offer.packaging ?? 'À vérifier'}
                      {offer.packQuantity !== null && (
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {offer.packQuantity.toLocaleString('fr-FR')} {unit} par unité vendue
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-2 tabular-nums">
                      {offer.observedAmountCents === null
                        ? 'Inconnu'
                        : formatPegolottiAmount(offer.observedAmountCents)}{' '}
                      {offer.taxBasis}
                      <p className="text-xs text-muted-foreground">
                        {Number.isFinite(Date.parse(offer.observedAt))
                          ? formatPegolottiDate(offer.observedAt)
                          : 'Date non renseignée'}
                      </p>
                    </td>
                    <td className="px-4 py-2 tabular-nums">
                      {offer.unitPrice === null ? (
                        <span className="text-muted-foreground">À vérifier</span>
                      ) : (
                        `${formatPegolottiUnitPrice(offer.unitPrice * 1_000_000)} ${offer.taxBasis}`
                      )}
                    </td>
                    <td className="min-w-32 px-4 py-2 whitespace-normal">
                      <PegolottiOfferAvailability availability={offer.availability} />
                      {offer.missing.length > 0 && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {offer.missing.join(', ')}
                        </p>
                      )}
                      {offer.kind === 'alternative' && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          Autorise les alternatives dans le besoin pour inclure cette référence.
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
