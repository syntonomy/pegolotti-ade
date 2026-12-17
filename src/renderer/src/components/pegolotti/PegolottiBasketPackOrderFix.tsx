import { CircleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiStoreProduct } from '../../../../shared/pegolotti-restaurant-store'
import { formatStoreQuantity } from './PegolottiStoreSelect'

/** A need smaller than the pack it is sold in is raised to whole packs in one click. */
export function PegolottiBasketPackOrderFix({
  product,
  quantity,
  maximum,
  onResize
}: {
  product: PegolottiStoreProduct
  quantity: number
  maximum: number
  onResize: (quantity: number) => void
}) {
  const t = useTranslate()
  const [pack, setPack] = useState<{ size: number; offerName: string } | null>(null)
  const store = window.api?.pegolotti?.restaurantStore
  useEffect(() => {
    let active = true
    void store?.product(product.id).then(
      (record) => {
        const links = record?.offers.filter(
          (link) => link.endedAt === null && link.kind === 'exact' && !link.packagingChanged
        )
        const link =
          links?.find(({ id }) => id === record?.defaultOfferLinkId) ??
          (links?.length === 1 ? links[0] : undefined)
        if (active && link?.quantityPerPack && link.offer) {
          setPack({ size: link.quantityPerPack, offerName: link.offer.name })
        }
      },
      () => undefined
    )
    return () => {
      active = false
    }
  }, [store, product.id])
  if (!pack || !(quantity > 0)) {
    return null
  }
  const packs = Math.max(1, Math.ceil(quantity / pack.size - 1e-9))
  const amount = Math.round(packs * pack.size * 1_000_000) / 1_000_000
  if (amount <= maximum + 1e-9) {
    return null
  }
  return (
    <div className="flex flex-wrap items-start gap-x-2 gap-y-1.5 text-sm">
      <span className="flex min-w-0 flex-1 items-start gap-2">
        <CircleAlert
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-status-warning-text"
        />
        <span className="min-w-0 wrap-anywhere">
          {t(
            'pegolotti.baskets.packOrder.reason',
            '{{offer}} is sold by packs of {{pack}}: {{asked}} cannot be ordered as it is.',
            {
              offer: pack.offerName,
              pack: formatStoreQuantity(pack.size, product.unit),
              asked: formatStoreQuantity(quantity, product.unit)
            }
          )}
        </span>
      </span>
      <Button type="button" size="xs" onClick={() => onResize(amount)}>
        {t('pegolotti.baskets.packOrder.action', 'Order {{count}} packs · {{amount}}', {
          count: packs,
          amount: formatStoreQuantity(amount, product.unit),
          defaultValue_one: 'Order {{count}} pack · {{amount}}'
        })}
      </Button>
    </div>
  )
}
