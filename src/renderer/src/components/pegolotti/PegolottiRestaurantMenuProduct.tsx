import { ExternalLink, Utensils } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { cn } from '@/lib/class-names'
import type { PegolottiRestaurantMenu } from '../../../../shared/pegolotti-restaurant-menu'
import { PegolottiDetailDialog } from './PegolottiDetailDialog'

type MenuCategory = PegolottiRestaurantMenu['categories'][number]
export type RestaurantMenuProduct = MenuCategory['items'][number]
type MenuOptionGroup = RestaurantMenuProduct['optionGroups'][number]

export const restaurantMenuPlatformLabels: Record<PegolottiRestaurantMenu['platform'], string> = {
  'uber-eats': 'Uber Eats',
  deliveroo: 'Deliveroo'
}

export function restaurantMenuPrice(cents: number | null, currency: string | null): string | null {
  if (cents === null || !currency || !/^[A-Z]{3}$/u.test(currency)) {
    return null
  }
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency }).format(cents / 100)
}

export function RestaurantMenuPhoto({
  url,
  className
}: {
  url: string | null
  className?: string
}): React.JSX.Element {
  const [failedUrl, setFailedUrl] = useState<string>()
  return (
    <span className={cn('grid place-items-center overflow-hidden bg-muted', className)}>
      {url?.startsWith('https://') && url !== failedUrl ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          className="size-full object-cover"
          onError={() => setFailedUrl(url)}
        />
      ) : (
        <Utensils aria-hidden="true" className="size-5 text-muted-foreground" />
      )}
    </span>
  )
}

export function RestaurantMenuSourceButton({
  url,
  label,
  openSource
}: {
  url: string
  label: string
  openSource?: () => Promise<void>
}): React.JSX.Element {
  const [opening, setOpening] = useState(false)
  if (!openSource) {
    return (
      <Button variant="outline" size="sm" asChild>
        <a href={url} target="_blank" rel="noreferrer">
          <ExternalLink aria-hidden="true" /> {label}
        </a>
      </Button>
    )
  }
  async function openPortal(): Promise<void> {
    if (!openSource || opening) {
      return
    }
    setOpening(true)
    try {
      await openSource()
    } catch {
      toast.error('Le portail n’a pas pu s’ouvrir. Réessaie.')
    } finally {
      setOpening(false)
    }
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={opening}
      onClick={() => void openPortal()}
    >
      {opening ? <LoadingSpinner /> : <ExternalLink aria-hidden="true" />} {label}
    </Button>
  )
}

function selectionCount(min: number | null, max: number | null): string | undefined {
  if (min !== null && min > 0 && min === max) {
    return `${min} choix requis`
  }
  if (min !== null && min > 0) {
    return max === null ? `${min} choix minimum` : `De ${min} à ${max} choix`
  }
  if (max !== null) {
    return `Jusqu’à ${max} choix`
  }
  return min === 0 ? 'Facultatif' : undefined
}

function RestaurantMenuOptions({
  groups,
  currency,
  nested = false
}: {
  groups: MenuOptionGroup[]
  currency: string | null
  nested?: boolean
}): React.JSX.Element {
  return (
    <ul className={nested ? 'space-y-2' : 'grid gap-3 @lg/menu-detail:grid-cols-2'}>
      {groups.map((group) => {
        const count = selectionCount(group.min, group.max)
        return (
          <li key={group.id} className="min-w-0 rounded-lg border border-border p-3">
            <p className="wrap-anywhere font-medium">{group.name}</p>
            {count && <p className="text-xs text-muted-foreground">{count}</p>}
            <ul className="mt-2 divide-y divide-border">
              {group.options.map((option) => {
                const supplement = restaurantMenuPrice(option.priceCents, currency)
                return (
                  <li key={option.id} className="space-y-1.5 py-1.5">
                    <div className="flex justify-between gap-2">
                      <span className="min-w-0 wrap-anywhere">{option.name}</span>
                      {supplement && (
                        <span className="shrink-0 text-muted-foreground tabular-nums">
                          {option.priceCents !== null && option.priceCents > 0 ? '+' : ''}
                          {supplement}
                        </span>
                      )}
                    </div>
                    {option.optionGroups && option.optionGroups.length > 0 && (
                      <RestaurantMenuOptions
                        groups={option.optionGroups}
                        currency={currency}
                        nested
                      />
                    )}
                  </li>
                )
              })}
            </ul>
          </li>
        )
      })}
    </ul>
  )
}

export function RestaurantMenuProductDialog({
  menu,
  product,
  category,
  openSource,
  onClose,
  onCloseAutoFocus
}: {
  menu: PegolottiRestaurantMenu
  product: RestaurantMenuProduct
  category: string
  openSource?: () => Promise<void>
  onClose: () => void
  onCloseAutoFocus: (event: Event) => void
}): React.JSX.Element {
  const platform = restaurantMenuPlatformLabels[menu.platform]
  const price = restaurantMenuPrice(product.priceCents, product.currency)
  const partial = menu.coverage === 'partial'
  return (
    <PegolottiDetailDialog
      scrollable
      phoneSheet
      className="@container/menu-detail sm:max-w-3xl"
      onClose={onClose}
      onCloseAutoFocus={onCloseAutoFocus}
    >
      <DialogHeader className="pr-6">
        <DialogTitle className="wrap-anywhere">{product.name}</DialogTitle>
        <DialogDescription>
          {[menu.restaurantName, category, platform].join(' · ')}
        </DialogDescription>
      </DialogHeader>
      <div className="grid items-start gap-4 @lg/menu-detail:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <RestaurantMenuPhoto url={product.photoUrl} className="aspect-video w-full rounded-md" />
        <section aria-label="Composition annoncée" className="min-w-0 space-y-2 text-sm">
          {price && <p className="font-semibold tabular-nums">{price}</p>}
          <h3 className="font-medium">Composition annoncée</h3>
          {product.description && (
            <p className="wrap-anywhere whitespace-pre-line text-muted-foreground">
              {product.description}
            </p>
          )}
          {product.ingredients.length > 0 && (
            <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
              {product.ingredients.map((ingredient, index) => (
                <li key={index} className="wrap-anywhere">
                  {ingredient}
                </li>
              ))}
            </ul>
          )}
          {!product.description && product.ingredients.length === 0 && (
            <p className="text-muted-foreground">
              {partial
                ? 'Composition non relevée lors de cet import.'
                : 'La source n’indique pas la composition de cet article.'}
            </p>
          )}
          <RestaurantMenuSourceButton
            url={menu.url}
            label={`Voir sur ${platform}`}
            openSource={openSource}
          />
        </section>
      </div>
      <section
        className="space-y-3 border-t border-border pt-3 text-sm"
        aria-label="Variantes et options"
      >
        <h3 className="font-semibold">Variantes et options</h3>
        {product.optionGroups.length ? (
          <RestaurantMenuOptions groups={product.optionGroups} currency={product.currency} />
        ) : (
          <p className="text-muted-foreground">
            {partial
              ? 'Options non relevées lors de cet import.'
              : 'Aucune option n’a été relevée dans la source.'}
          </p>
        )}
      </section>
    </PegolottiDetailDialog>
  )
}
