import { Search, Utensils } from 'lucide-react'
import { useMemo, useRef, useState, type MouseEvent } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type {
  PegolottiRestaurantMenu as Menu,
  PegolottiRestaurantMenuApi
} from '../../../../shared/pegolotti-restaurant-menu'
import { formatPegolottiDate } from './pegolotti-format'
import { PegolottiRestaurantMenuImport } from './PegolottiRestaurantMenuImport'
import {
  RestaurantMenuPhoto,
  RestaurantMenuProductDialog,
  RestaurantMenuSourceButton,
  restaurantMenuPlatformLabels,
  restaurantMenuPrice,
  type RestaurantMenuProduct
} from './PegolottiRestaurantMenuProduct'
import { usePegolottiRecordRead } from './usePegolottiRecordRead'
import { useTranslate } from '@/i18n/use-translate'

type MenuItem = { key: string; product: RestaurantMenuProduct; category: string }
const PAGE_SIZE = 24

function searchText(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr-FR')
}

function RestaurantMenuItems({
  menu,
  openSource,
  initialQuery = '',
  initialCategory
}: {
  menu: Menu
  openSource?: () => Promise<void>
  initialQuery?: string
  initialCategory?: string
}): React.JSX.Element {
  const t = useTranslate()
  const requestedCategory =
    initialCategory &&
    menu.categories.find(
      (category) =>
        category.id === initialCategory || searchText(category.name) === searchText(initialCategory)
    )
  const missingCategory = initialCategory && !requestedCategory ? initialCategory : undefined
  const [query, setQuery] = useState(initialQuery)
  const [categoryId, setCategoryId] = useState(
    requestedCategory ? `category:${requestedCategory.id}` : missingCategory ? 'requested' : 'all'
  )
  const [limit, setLimit] = useState(PAGE_SIZE)
  const [selected, setSelected] = useState<MenuItem>()
  const openingCard = useRef<HTMLButtonElement>(null)
  const term = searchText(query.trim())
  const items = useMemo(
    () =>
      menu.categories.flatMap((category) => {
        if (categoryId !== 'all' && `category:${category.id}` !== categoryId) {
          return []
        }
        return category.items
          .filter(
            (product) =>
              !term ||
              searchText(
                [product.name, category.name, product.description, ...product.ingredients].join(' ')
              ).includes(term)
          )
          .map((product): MenuItem => ({
            key: `${category.id}:${product.id}`,
            product,
            category: category.name
          }))
      }),
    [categoryId, menu.categories, term]
  )

  function select(event: MouseEvent<HTMLButtonElement>, item: MenuItem): void {
    openingCard.current = event.currentTarget
    setSelected(item)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative min-w-44 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-3 my-auto size-4 text-muted-foreground"
          />
          <Input
            type="search"
            aria-label={t('pegolotti.menu.0e828465cde9', 'Search the menu')}
            placeholder={t('pegolotti.menu.f34038f92ce2', 'Search for a dish, a drink…')}
            value={query}
            className="pl-9"
            onChange={(event) => {
              setQuery(event.target.value)
              setLimit(PAGE_SIZE)
            }}
          />
        </div>
        <Select
          value={categoryId}
          onValueChange={(value) => {
            setCategoryId(value)
            setLimit(PAGE_SIZE)
          }}
        >
          <SelectTrigger
            aria-label={t('pegolotti.menu.154d05f240c1', 'Category')}
            className="max-w-full"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">
              {t('pegolotti.menu.8314d572850b', 'All categories')}
            </SelectItem>
            {missingCategory && <SelectItem value="requested">{missingCategory}</SelectItem>}
            {menu.categories.map((category) => (
              <SelectItem key={category.id} value={`category:${category.id}`}>
                {category.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p role="status" className="text-xs whitespace-nowrap text-muted-foreground">
          {items.length}{' '}
          {items.length === 1
            ? t('pegolotti.menu.cda0f50be0f0', 'item')
            : t('pegolotti.menu.86483b5714bc', 'items')}
        </p>
      </div>
      {items.length ? (
        <ul className="grid grid-cols-1 gap-3 @sm/pego:grid-cols-2 @3xl/pego:grid-cols-3 @6xl/pego:grid-cols-4">
          {items.slice(0, limit).map((item) => {
            const { product, category } = item
            const price = restaurantMenuPrice(product.priceCents, product.currency)
            return (
              <li key={item.key} className="min-w-0">
                <Card className="h-full gap-0 py-0">
                  <button
                    type="button"
                    className="flex h-full w-full min-w-0 flex-col rounded-xl text-left outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={(event) => select(event, item)}
                  >
                    <RestaurantMenuPhoto
                      url={product.photoUrl}
                      className="aspect-video w-full rounded-t-xl"
                    />
                    <span className="flex w-full min-w-0 flex-1 flex-col gap-1.5 px-3 py-3 text-sm">
                      <span className="text-xs text-muted-foreground wrap-anywhere">
                        {category}
                      </span>
                      <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                        <span className="font-semibold wrap-anywhere">{product.name}</span>
                        {price && <span className="font-medium tabular-nums">{price}</span>}
                      </span>
                      {product.description && (
                        <span className="line-clamp-2 text-muted-foreground wrap-anywhere">
                          {product.description}
                        </span>
                      )}
                      {product.optionGroups.length > 0 && (
                        <span className="mt-auto pt-1 text-xs text-muted-foreground">
                          {t('pegolotti.menu.9d59d8bfde25', 'With options')}
                        </span>
                      )}
                    </span>
                  </button>
                </Card>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
          {t('pegolotti.menu.372e12b038e8', 'No items match these filters.')}
        </p>
      )}
      {items.length > limit && (
        <Button type="button" variant="outline" onClick={() => setLimit(limit + PAGE_SIZE)}>
          {t('pegolotti.menu.e592707d3d5d', 'Show more items')}
        </Button>
      )}
      {selected && (
        <RestaurantMenuProductDialog
          menu={menu}
          product={selected.product}
          category={selected.category}
          openSource={openSource}
          onClose={() => setSelected(undefined)}
          onCloseAutoFocus={(event) => {
            if (openingCard.current?.isConnected) {
              event.preventDefault()
              openingCard.current.focus()
            }
          }}
        />
      )}
    </div>
  )
}

export function PegolottiRestaurantMenu({
  list,
  importApi,
  profileId,
  revision,
  savedMenuId,
  initialQuery,
  initialCategory
}: {
  list: (profileId: string) => Promise<Menu[]>
  importApi?: Pick<PegolottiRestaurantMenuApi, 'startImport' | 'openSource'>
  profileId: string
  revision: number
  savedMenuId?: string
  initialQuery?: string
  initialCategory?: string
}): React.JSX.Element {
  const t = useTranslate()
  const [retry, setRetry] = useState(0)
  const [selection, setSelection] = useState<{ revision: number; id: string }>()
  const menus = usePegolottiRecordRead(list, profileId, revision + retry)

  if (!menus) {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <LoadingSpinner className="size-4" /> {t('pegolotti.menu.4c229e9c68af', 'Reading menu…')}
      </p>
    )
  }
  if (!Array.isArray(menus)) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
        <p role="alert" className="text-sm text-destructive">
          {t('pegolotti.menu.76f80f8a4f38', 'The menus could not be read.')}
        </p>
        <Button type="button" variant="outline" size="sm" onClick={() => setRetry(retry + 1)}>
          {t('pegolotti.menu.8f512172e675', 'Retry')}
        </Button>
      </div>
    )
  }
  const selectedId = selection?.revision === revision ? selection.id : savedMenuId
  const menu = menus.find(({ id }) => id === selectedId) ?? menus[0]
  if (!menu) {
    return (
      <Card className="items-center gap-2 px-4 py-10 text-center">
        <Utensils aria-hidden="true" className="size-7 text-muted-foreground" />
        <h2 className="font-semibold">{t('pegolotti.menu.4d2752b20e18', 'No menu imported')}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            'pegolotti.menu.2534757f8fbf',
            "Import your restaurant's Uber Eats or Deliveroo link."
          )}
        </p>
      </Card>
    )
  }
  const platform = restaurantMenuPlatformLabels[menu.platform]
  const partial = menu.coverage === 'partial'
  const openSource =
    partial && importApi ? () => importApi.openSource({ profileId, url: menu.url }) : undefined
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold wrap-anywhere">{menu.restaurantName}</h2>
            {partial && (
              <Badge variant="outline">{t('pegolotti.menu.115bdd87e020', 'Partial menu')}</Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {platform} {t('pegolotti.menu.31e4389bd6b1', '· Collected on')}{' '}
            {formatPegolottiDate(menu.capturedAt)}
          </p>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          {menus.length > 1 && (
            <Select value={menu.id} onValueChange={(id) => setSelection({ revision, id })}>
              <SelectTrigger
                aria-label={t('pegolotti.menu.0a1c0f4bc8e8', 'Menu imported')}
                className="max-w-full"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {menus.map((entry) => (
                  <SelectItem key={entry.id} value={entry.id}>
                    {entry.restaurantName} · {restaurantMenuPlatformLabels[entry.platform]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <RestaurantMenuSourceButton
            url={menu.url}
            label={t('pegolotti.menu.e061ca05dcd9', 'View source')}
            openSource={openSource}
          />
          {partial && importApi && (
            <PegolottiRestaurantMenuImport
              key={menu.url}
              api={importApi}
              profileId={profileId}
              initialUrl={menu.url}
            />
          )}
        </div>
      </div>
      {partial && menu.notices.length > 0 && (
        <details className="rounded-md border border-border bg-card px-3 py-2 text-sm">
          <summary className="cursor-pointer">
            {t('pegolotti.menu.aa47af20ea73', 'Coverage details')}
          </summary>
          <ul className="mt-2 space-y-1 text-muted-foreground">
            {menu.notices.map((notice, index) => (
              <li key={index}>{notice}</li>
            ))}
          </ul>
        </details>
      )}
      <RestaurantMenuItems
        key={menu.id}
        menu={menu}
        openSource={openSource}
        initialQuery={initialQuery}
        initialCategory={initialCategory}
      />
    </div>
  )
}
