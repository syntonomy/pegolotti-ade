import { memo, useMemo } from 'react'
import { usePegolottiConversationsMode } from '@/app-shell/use-pegolotti-conversations-mode'
import type { PegolottiSupplierDirectoryEntry } from '../../../../shared/pegolotti'
import type { PegolottiStoreProduct } from '../../../../shared/pegolotti-restaurant-store'
import { PegolottiCatalogueImage } from './PegolottiCatalogueImage'
import { formatPegolottiAmount } from './pegolotti-format'
import { restaurantUnitLabels } from './PegolottiStoreSelect'
import {
  PegolottiStoreQuantity,
  type OpenStoreNeed,
  type PegolottiStoreQuantityState
} from './PegolottiStoreQuantity'
import { useTranslate } from '@/i18n/use-translate'

export type PegolottiStoreGallerySource = {
  supplierNames: ReadonlyMap<string, string>
  readImage: NonNullable<Window['api']['pegolotti']>['catalogueProductImage']
}

/** Set in the conversations interface, where the store shows as pictures. */
export function usePegolottiStoreGallerySource(
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
): PegolottiStoreGallerySource | undefined {
  const { conversations } = usePegolottiConversationsMode()
  const readImage = window.api?.pegolotti?.catalogueProductImage
  return useMemo(
    () =>
      conversations && readImage
        ? { supplierNames: new Map(suppliers.map(({ id, name }) => [id, name])), readImage }
        : undefined,
    [conversations, readImage, suppliers]
  )
}

/** The store as pictures: each article shows its main supplier reference's photo and price. */
export const PegolottiStoreGallery = memo(function PegolottiStoreGallery({
  products,
  source,
  onSelect,
  onOpenNeed,
  quantity
}: {
  products: readonly PegolottiStoreProduct[]
  source: PegolottiStoreGallerySource
  onSelect: (product: PegolottiStoreProduct, trigger: HTMLButtonElement) => void
  onOpenNeed: OpenStoreNeed
  quantity: PegolottiStoreQuantityState
}) {
  const t = useTranslate()
  return (
    <ul
      aria-label={t('pegolotti.products.68bbb7d23689', 'Store items')}
      className="grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-4 p-4"
    >
      {products.map((product) => {
        const offer = product.mainOffer
        const supplier = offer && source.supplierNames.get(offer.supplierId)
        // A card has room for one price: the reference's own, else the first its supplier publishes.
        const price = offer?.amountCents == null ? offer?.prices?.[0] : offer
        return (
          <li
            key={product.id}
            className="relative flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card"
          >
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={(event) => onSelect(product, event.currentTarget)}
              className="flex min-w-0 flex-1 flex-col text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              {offer ? (
                <PegolottiCatalogueImage
                  key={offer.imageUrl}
                  product={offer}
                  gallery
                  readImage={source.readImage}
                />
              ) : (
                <span className="aspect-[4/3] w-full bg-muted" />
              )}
              <span className="flex min-w-0 flex-1 flex-col gap-1 px-3 pt-2.5 pb-3">
                <span className="text-sm leading-5 font-bold wrap-anywhere">{product.name}</span>
                <span className="text-xs text-muted-foreground">
                  {[supplier, restaurantUnitLabels[product.unit]].filter(Boolean).join(' · ')}
                </span>
                {price?.amountCents != null && (
                  <span className="mt-1 text-sm font-semibold tabular-nums">
                    {[formatPegolottiAmount(price.amountCents), price.taxBasis]
                      .filter(Boolean)
                      .join(' ')}
                  </span>
                )}
              </span>
            </button>
            <span className="absolute top-2 right-2 rounded-lg bg-card shadow-xs">
              <PegolottiStoreQuantity product={product} state={quantity} onOpen={onOpenNeed} />
            </span>
          </li>
        )
      })}
    </ul>
  )
})
