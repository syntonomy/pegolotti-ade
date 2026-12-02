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
    try {
      if (await save()) {
        requestPegolottiNavigation({ destination: 'preparation' })
      }
    } finally {
      pendingOpen.current = false
      setOpening(false)
    }
  }

  return (
    <aside aria-label="Préparation" className={cn('flex min-h-0 min-w-0 flex-col', className)}>
      <Card size="sm" className="min-h-0 gap-0 overflow-hidden border-border py-0 shadow-xs">
        <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <ShoppingBasket aria-hidden="true" className="size-4 text-muted-foreground" />
            Préparation
          </h2>
          <span role="status" className="text-xs text-muted-foreground">
            {saving ? 'Enregistrement…' : `${draftCount} article${draftCount === 1 ? '' : 's'}`}
          </span>
        </header>
        <div className="scrollbar-sleek min-h-0 flex-1 overflow-y-auto">
          {(invalidCount > 0 || tooMany) && (
            <p role="alert" className="px-3 py-2 text-sm text-destructive">
              {tooMany
                ? `La préparation peut contenir ${PEGOLOTTI_BASKET_MAX_NEEDS} articles.`
                : 'Vérifie les quantités indiquées.'}
            </p>
          )}
          {error && (
            <div className="space-y-1 border-b border-border px-3 py-2">
              <p role="alert" className="text-sm text-destructive">
                {error === 'load'
                  ? 'Le brouillon est indisponible.'
                  : error === 'conflict'
                    ? 'Une quantité a changé ailleurs. Relis le brouillon.'
                    : 'Les quantités n’ont pas pu être enregistrées.'}
              </p>
              <Button type="button" size="sm" variant="ghost" disabled={saving} onClick={refresh}>
                {error === 'save' ? 'Réessayer' : 'Relire le brouillon'}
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
                              Colis de {formatStoreQuantity(need.packQuantity, product.unit)}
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
                        <span>{need.requiredReference?.offerName ?? 'Article à retrouver'}</span>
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
                {quantity ? 'Ajoute des articles depuis la liste.' : 'Chargement du brouillon…'}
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
            <ShoppingBasket aria-hidden="true" /> Préparer une commande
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
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-sm"
      className="ml-auto text-muted-foreground hover:text-destructive"
      aria-label={`Retirer ${name} de la préparation`}
      disabled={disabled}
      onClick={onRemove}
    >
      <Trash2 aria-hidden="true" />
    </Button>
  )
}
