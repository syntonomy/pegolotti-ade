import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { ShoppingBasket, Trash2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/class-names'
import { PEGOLOTTI_BASKET_MAX_NEEDS } from '../../../../shared/pegolotti-basket-draft-edit'
import type { PegolottiStoreProduct } from '../../../../shared/pegolotti-restaurant-store'
import type { OpenStoreProduct } from './PegolottiStoreProducts'
import { PegolottiStoreQuantity, type OpenStoreNeed } from './PegolottiStoreQuantity'
import { formatStoreQuantity } from './PegolottiStoreSelect'
import type { usePegolottiStorePreparation } from './use-pegolotti-store-preparation'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiStorePreparation({
  preparation,
  products,
  onOpenProduct,
  onOpenNeed,
  className
}: {
  products: readonly PegolottiStoreProduct[]
  preparation: ReturnType<typeof usePegolottiStorePreparation>
  onOpenProduct: OpenStoreProduct
  onOpenNeed: OpenStoreNeed
  className?: string
}) {
  const t = useTranslate()
  const { needs, draftCount, saving, error, invalidCount, tooMany, save, refresh, quantity } =
    preparation
  const byId = useMemo(() => new Map(products.map((product) => [product.id, product])), [products])
  const unavailable = !quantity || invalidCount > 0 || tooMany
  const [opening, setOpening] = useState(false)
  const pendingOpen = useRef(false)

  async function openPreparation(): Promise<void> {
    if (unavailable || pendingOpen.current) {
      return
    }
    pendingOpen.current = true
    setOpening(true)
    await finishPegolottiAction(
      async () => {
        if (await save()) {
          requestPegolottiNavigation({ destination: 'preparation' })
        }
      },
      () => {
        pendingOpen.current = false
        setOpening(false)
      }
    )
  }

  return (
    <aside
      aria-label={t('pegolotti.baskets.bde5adc005b2', 'Order preparation')}
      className={cn('flex min-h-0 min-w-0 flex-col', className)}
    >
      <Card size="sm" className="min-h-0 gap-0 overflow-hidden border-border py-0 shadow-xs">
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <ShoppingBasket aria-hidden="true" className="size-4 text-muted-foreground" />
            {t('pegolotti.baskets.bde5adc005b2', 'Order preparation')}
          </h2>
          <span role="status" className="text-xs text-muted-foreground">
            {saving
              ? t('pegolotti.baskets.687f0cdbbaa9', 'Saving…')
              : t('pegolotti.baskets.5079e87e488a', '{{count}} items', {
                  count: draftCount,
                  defaultValue_one: '{{count}} item'
                })}
          </span>
        </header>
        <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto">
          {(invalidCount > 0 || tooMany) && (
            <p role="alert" className="px-3 py-2 text-sm text-destructive">
              {tooMany
                ? t(
                    'pegolotti.baskets.9bb817eace39',
                    'Order preparation can contain {{value0}} items.',
                    { value0: PEGOLOTTI_BASKET_MAX_NEEDS }
                  )
                : t('pegolotti.baskets.bd75fb48c777', 'Check the stated quantities.')}
            </p>
          )}
          {error && (
            <div className="space-y-1 border-b border-border px-3 py-2">
              <p role="alert" className="text-sm text-destructive">
                {error === 'load'
                  ? t('pegolotti.baskets.8fe0d19081a4', 'The draft is unavailable.')
                  : error === 'conflict'
                    ? t(
                        'pegolotti.baskets.e4543a00d756',
                        'A quantity changed elsewhere. Review the draft.'
                      )
                    : t('pegolotti.baskets.1343cb52e3d8', 'Quantities could not be saved.')}
              </p>
              <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={refresh}>
                {error === 'save'
                  ? t('pegolotti.baskets.c1c86f9e2194', 'Retry')
                  : t('pegolotti.baskets.ed8323b34b9b', 'Review draft')}
              </Button>
            </div>
          )}
          {needs.length > 0 ? (
            <ul className="divide-y divide-border">
              {needs.map((need) => {
                const product = byId.get(need.productId)
                return (
                  <li key={need.productId} className="space-y-1.5 px-3 py-2.5">
                    {product ? (
                      <>
                        <button
                          type="button"
                          className="block max-w-full cursor-pointer rounded-sm text-left text-sm font-medium wrap-anywhere hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                          aria-haspopup="dialog"
                          onClick={(event) => onOpenProduct(product, event.currentTarget)}
                        >
                          {product.name}
                        </button>
                        <div className="flex flex-wrap items-center gap-2">
                          <PegolottiStoreQuantity
                            product={product}
                            state={quantity}
                            onOpen={onOpenNeed}
                          />
                          {need.packQuantity !== undefined && (
                            <span className="text-xs text-muted-foreground">
                              {t('pegolotti.baskets.352e7e626a69', 'Pack of')}{' '}
                              {formatStoreQuantity(need.packQuantity, product.unit)}
                            </span>
                          )}
                          <RemoveNeed
                            name={product.name}
                            disabled={!quantity || quantity.disabled}
                            onRemove={() => quantity?.onChange(product.id, '0', product.unit)}
                          />
                        </div>
                      </>
                    ) : (
                      <div className="flex items-center justify-between gap-2 text-sm">
                        <span>
                          {need.requiredReference?.offerName ??
                            t('pegolotti.baskets.de51fb2f5666', 'Item to find')}
                        </span>
                        <RemoveNeed
                          name={need.requiredReference?.offerName ?? 'cet article'}
                          disabled={!quantity || quantity.disabled}
                          onRemove={() => quantity?.onChange(need.productId, '0', 'piece')}
                        />
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          ) : (
            !error && (
              <p className="px-3 py-3 text-sm text-muted-foreground">
                {quantity
                  ? t('pegolotti.baskets.433e6e379911', 'Add items from the list.')
                  : t('pegolotti.baskets.38771685afb4', 'Loading draft…')}
              </p>
            )
          )}
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border px-3 py-2.5">
          <Button
            type="button"
            size="sm"
            disabled={unavailable || opening}
            onClick={() => void openPreparation()}
          >
            <ShoppingBasket aria-hidden="true" />{' '}
            {t('pegolotti.baskets.6d5048378a94', 'Prepare an order')}
          </Button>
        </div>
      </Card>
    </aside>
  )
}

function RemoveNeed({
  name,
  disabled,
  onRemove
}: {
  name: string
  disabled: boolean | undefined
  onRemove: () => void
}) {
  const t = useTranslate()
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="ml-auto text-muted-foreground hover:text-destructive"
      aria-label={t('pegolotti.baskets.2b912c78730b', 'Remove {{value0}} from order preparation', {
        value0: name
      })}
      disabled={disabled}
      onClick={onRemove}
    >
      <Trash2 aria-hidden="true" />
    </Button>
  )
}
