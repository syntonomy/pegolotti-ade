import { pegolottiCatalogueFormat } from '../../../../shared/pegolotti-product-measurements'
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
import { formatPegolottiDate, formatPegolottiUnitPrice } from './pegolotti-format'
import { PegolottiCataloguePrices } from './PegolottiCataloguePrices'
import { PegolottiOfferAvailability } from './PegolottiOfferAvailability'
import { restaurantUnitLabels } from './PegolottiStoreSelect'
import { useTranslate } from '@/i18n/use-translate'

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
  const t = useTranslate()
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
      <DialogContent scrollable className="max-h-[85vh] sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {product.name}
            {reading.status === 'ready' && (
              <>
                {' '}
                {t('pegolotti.desktop.b30f0c3ae1ab', '· Comparison on')}{' '}
                {formatPegolottiDate(reading.comparison.asOf)}
              </>
            )}
          </DialogDescription>
        </DialogHeader>
        {reading.status === 'loading' && (
          <p role="status">{t('pegolotti.desktop.c46b2831e106', 'Checking offers…')}</p>
        )}
        {reading.status === 'unavailable' && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="status">
              {t('pegolotti.desktop.377a862ce4da', 'Comparison unavailable for this item.')}
            </p>
            <Button type="button" variant="outline" onClick={() => void compare()}>
              {t('pegolotti.desktop.6ba020e7a88d', 'Retry')}
            </Button>
          </div>
        )}
        {reading.status === 'ready' && reading.comparison.rows.length === 0 && (
          <p role="status">
            {t('pegolotti.desktop.b4cd84a3993b', 'No active references to compare.')}
          </p>
        )}
        {reading.status === 'ready' && reading.comparison.rows.length > 0 && (
          <div className="scrollbar-sleek overflow-x-auto">
            <table
              className="w-full whitespace-nowrap text-left text-sm"
              aria-label={t('pegolotti.desktop.a17f0388d732', 'Compared references')}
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
                          ? t('pegolotti.desktop.4b8b76b831e6', 'Default reference')
                          : offer.relationship
                            ? PEGOLOTTI_STORE_RELATIONSHIP_LABELS[offer.relationship]
                            : t('pegolotti.desktop.52e7fd1bc3c6', 'Approved reference')}
                        {offer.reference && (
                          <>
                            {' '}
                            {t('pegolotti.desktop.8e1e320cb347', '· Ref.')} {offer.reference}
                          </>
                        )}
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
                        {t('pegolotti.desktop.cf68655d77ef', 'Catalogue sheet')}{' '}
                        <ArrowRight aria-hidden="true" />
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
                          {t('pegolotti.desktop.8623e5f5a34a', 'Use this reference')}
                        </Button>
                      )}
                    </th>
                    <td className="min-w-28 px-4 py-2 whitespace-normal">
                      {offer.packaging ?? t('pegolotti.desktop.869850b5cc13', 'To verify')}
                      {pegolottiCatalogueFormat(offer) && (
                        <p className="text-xs text-muted-foreground">
                          {t('pegolotti.products.format', 'Format')} ·{' '}
                          {pegolottiCatalogueFormat(offer)}
                        </p>
                      )}
                      {offer.packQuantity !== null && (
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {offer.packQuantity.toLocaleString('fr-FR')} {unit}{' '}
                          {t('pegolotti.desktop.7130875baa81', 'per unit sold')}
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-2 tabular-nums">
                      <PegolottiCataloguePrices
                        product={{
                          amountCents: offer.observedAmountCents,
                          taxBasis: offer.taxBasis,
                          prices: offer.prices,
                          fulfillment: offer.fulfillment,
                          priceBasis: offer.priceBasis
                        }}
                      />
                      <p className="text-xs text-muted-foreground">
                        {Number.isFinite(Date.parse(offer.observedAt))
                          ? formatPegolottiDate(offer.observedAt)
                          : t('pegolotti.desktop.5cf178302bdc', 'Date not provided')}
                      </p>
                    </td>
                    <td className="px-4 py-2 tabular-nums">
                      {offer.unitPrice === null ? (
                        <span className="text-muted-foreground">
                          {t('pegolotti.desktop.869850b5cc13', 'To verify')}
                        </span>
                      ) : (
                        `${formatPegolottiUnitPrice(offer.unitPrice * 1_000_000)} ${offer.taxBasis}`
                      )}
                      {offer.fulfillment && (
                        <p className="text-xs text-muted-foreground">
                          {offer.fulfillment === 'delivery'
                            ? t('pegolotti.catalogue.1fbb01d4b2a4', 'Delivery')
                            : t('pegolotti.catalogue.423d6a94396a', 'Withdrawal')}
                        </p>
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
                          {t(
                            'pegolotti.desktop.c6083d63534e',
                            'Allow alternatives in the requirement to include this reference.'
                          )}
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
