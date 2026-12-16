import { ChevronRight, LayoutGrid, List, Search } from 'lucide-react'
import { memo, useState, type ReactNode } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { VirtualizedList } from '@/components/ui/virtualized-list'
import type {
  PegolottiStoreProduct,
  PegolottiStoreUnit
} from '../../../../shared/pegolotti-restaurant-store'
import { PegolottiStoreGallery, type PegolottiStoreGallerySource } from './PegolottiStoreGallery'
import { restaurantUnitLabels } from './PegolottiStoreSelect'
import {
  PegolottiStoreQuantity,
  type OpenStoreNeed,
  type PegolottiStoreQuantityState
} from './PegolottiStoreQuantity'
import { useTranslate } from '@/i18n/use-translate'

export type StoreUnitFilter = 'all' | PegolottiStoreUnit

const unitFilters = {
  all: 'Tous',
  piece: 'En pièces',
  kg: 'Au poids',
  l: 'Au volume'
} satisfies Record<StoreUnitFilter, string>

export function PegolottiStoreProducts({
  products,
  error,
  query,
  appliedSearch,
  onQueryChange,
  unit,
  onUnitChange,
  missingReferenceCount,
  onlyMissingReference,
  onMissingReferenceChange,
  pendingProposalCount,
  onlyPendingProposals,
  onPendingProposalsChange,
  activeId,
  onSelect,
  onOpenNeed,
  quantity,
  agentAction,
  gallery
}: {
  products: readonly PegolottiStoreProduct[] | null
  error: boolean
  query: string
  appliedSearch: string
  onQueryChange: (value: string) => void
  unit: StoreUnitFilter
  onUnitChange: (value: StoreUnitFilter) => void
  missingReferenceCount: number | null
  onlyMissingReference: boolean
  onMissingReferenceChange: (show: boolean) => void
  pendingProposalCount: number | null
  onlyPendingProposals: boolean
  onPendingProposalsChange: (show: boolean) => void
  activeId: string | null
  onSelect: OpenStoreProduct
  onOpenNeed: OpenStoreNeed
  quantity: PegolottiStoreQuantityState
  agentAction?: ReactNode
  /** Given where articles show as pictures by default; the person can still switch to the list. */
  gallery?: PegolottiStoreGallerySource
}) {
  const t = useTranslate()
  const count = products?.length ?? 0
  const [view, setView] = useState<'list' | 'gallery'>('gallery')
  const pictures = gallery && view === 'gallery' ? gallery : undefined

  return (
    <Card className="min-w-0 gap-0 overflow-hidden border-border py-0 shadow-xs">
      <CardHeader className="gap-3 border-b border-border px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">
            {products === null
              ? t('pegolotti.products.b8e69fa4f664', 'Items')
              : t('pegolotti.products.b13934e55c47', '{{count}} items', {
                  count: count,
                  defaultValue_one: '{{count}} item'
                })}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {missingReferenceCount !== null && (
              <Button
                variant={onlyMissingReference ? 'secondary' : 'outline'}
                size="sm"
                aria-pressed={onlyMissingReference}
                onClick={() => onMissingReferenceChange(!onlyMissingReference)}
              >
                {missingReferenceCount.toLocaleString('fr-FR')}{' '}
                {t('pegolotti.products.751c4191c793', 'to link')}
              </Button>
            )}
            {(pendingProposalCount !== null || onlyPendingProposals) && (
              <Button
                variant={onlyPendingProposals ? 'secondary' : 'outline'}
                size="sm"
                aria-pressed={onlyPendingProposals}
                onClick={() => onPendingProposalsChange(!onlyPendingProposals)}
              >
                {pendingProposalCount === null
                  ? t('pegolotti.products.00f2cd1f57ba', 'Review')
                  : t('pegolotti.products.d848ea0dadd1', '{{value0}} to review', {
                      value0: pendingProposalCount.toLocaleString('fr-FR')
                    })}
              </Button>
            )}
            {gallery && (
              <ToggleGroup
                type="single"
                size="sm"
                variant="outline"
                value={view}
                onValueChange={(next) => (next === 'list' || next === 'gallery') && setView(next)}
              >
                <ToggleGroupItem
                  value="list"
                  aria-label={t('pegolotti.conversations.storeView.list', 'List')}
                >
                  <List aria-hidden="true" />
                </ToggleGroupItem>
                <ToggleGroupItem
                  value="gallery"
                  aria-label={t('pegolotti.conversations.storeView.gallery', 'Gallery')}
                >
                  <LayoutGrid aria-hidden="true" />
                </ToggleGroupItem>
              </ToggleGroup>
            )}
            {agentAction}
          </div>
        </div>
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            aria-label={t('pegolotti.products.05a3acb00232', 'Search the store')}
            placeholder={t('pegolotti.products.2b16e55806d1', 'Search for an item…')}
            maxLength={150}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            className="pl-9"
          />
        </div>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={1}
          className="w-full flex-wrap"
          value={unit}
          aria-label={t('pegolotti.products.4fe647fd08f6', 'Item unit')}
          onValueChange={(value) => {
            if (value && Object.hasOwn(unitFilters, value)) {
              onUnitChange(value as StoreUnitFilter)
            }
          }}
        >
          {Object.entries(unitFilters).map(([id, label]) => (
            <ToggleGroupItem
              key={id}
              value={id}
              className="px-2.5 data-[state=on]:bg-foreground data-[state=on]:text-background"
            >
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </CardHeader>
      <CardContent className="p-0">
        {count > 0 && !error && !pictures && (
          <div className="flex justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground">
            <span>{t('pegolotti.products.6415100495c7', 'Item')}</span>
            <span className="text-right">
              {t('pegolotti.products.cab1b8f562af', 'Quantity to purchase')}
            </span>
          </div>
        )}
        {error ? (
          <p className="px-4 py-4 text-sm text-destructive" role="alert">
            {t('pegolotti.products.54ba803de6f2', 'The store could not be loaded.')}
          </p>
        ) : products === null ? (
          <p className="px-4 py-4 text-sm text-muted-foreground" role="status">
            {t('pegolotti.products.d68291ad8a5d', 'Loading…')}
          </p>
        ) : count === 0 ? (
          <p className="px-4 py-4 text-sm text-muted-foreground" role="status">
            {onlyPendingProposals && pendingProposalCount === null
              ? t('pegolotti.products.3de5f002b609', 'Proposals are temporarily unavailable.')
              : onlyPendingProposals
                ? t('pegolotti.products.57afc4da8eac', 'No proposals to review in this selection.')
                : query.trim() || unit !== 'all' || onlyMissingReference
                  ? t('pegolotti.products.734263e0e2d9', 'No items match the filters.')
                  : t(
                      'pegolotti.products.d3e2dfd65bea',
                      'Items will appear here after importing your orders or invoices.'
                    )}
          </p>
        ) : pictures ? (
          <PegolottiStoreGallery
            products={products}
            source={pictures}
            onSelect={onSelect}
            onOpenNeed={onOpenNeed}
            quantity={quantity}
          />
        ) : (
          <StoreProductRows
            key={JSON.stringify([appliedSearch, unit, onlyMissingReference, onlyPendingProposals])}
            products={products}
            activeId={activeId}
            onSelect={onSelect}
            onOpenNeed={onOpenNeed}
            quantity={quantity}
          />
        )}
      </CardContent>
    </Card>
  )
}

export type OpenStoreProduct = (product: PegolottiStoreProduct, trigger: HTMLButtonElement) => void

type StoreProductActions = {
  onSelect: OpenStoreProduct
  onOpenNeed: OpenStoreNeed
  quantity: PegolottiStoreQuantityState
}

const productKey = (product: PegolottiStoreProduct): string => product.id

const StoreProductRows = memo(function StoreProductRows({
  products,
  activeId,
  onSelect,
  onOpenNeed,
  quantity
}: StoreProductActions & { products: readonly PegolottiStoreProduct[]; activeId: string | null }) {
  const t = useTranslate()
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null)
  const [focusedId, setFocusedId] = useState<string>()
  return (
    <div
      ref={setScrollElement}
      role="list"
      aria-label={t('pegolotti.products.68bbb7d23689', 'Store items')}
      onFocus={(event) =>
        setFocusedId(
          event.target.closest<HTMLElement>('[data-store-product]')?.dataset.storeProduct
        )
      }
      className="scrollbar-sleek max-h-[min(55dvh,44rem)] overflow-y-auto p-1 [scrollbar-gutter:stable]"
    >
      <VirtualizedList
        rows={products}
        scrollElement={scrollElement}
        estimateRowHeightPx={56}
        getRowKey={productKey}
        retainedRowKey={focusedId}
        renderRow={(product, index) => (
          <StoreProductRow
            key={product.id}
            product={product}
            position={index + 1}
            count={products.length}
            active={product.id === activeId}
            onSelect={onSelect}
            onOpenNeed={onOpenNeed}
            quantity={quantity}
          />
        )}
      />
    </div>
  )
})

const StoreProductRow = memo(function StoreProductRow({
  product,
  position,
  count,
  active,
  onSelect,
  onOpenNeed,
  quantity
}: StoreProductActions & {
  product: PegolottiStoreProduct
  position: number
  count: number
  active: boolean
}) {
  const t = useTranslate()
  return (
    <div
      role="listitem"
      aria-posinset={position}
      aria-setsize={count}
      data-store-product={product.id}
      className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-t border-border px-2 py-1 hover:bg-accent/30 aria-[posinset=1]:border-t-0"
    >
      <Button
        variant="ghost"
        type="button"
        className="h-auto min-h-11 w-full min-w-0 justify-start gap-2 px-2 py-1.5 text-left whitespace-normal transition-colors"
        aria-label={product.name}
        aria-haspopup="dialog"
        aria-expanded={active}
        onClick={(event) => onSelect(product, event.currentTarget)}
      >
        <span className="min-w-0 flex-1">
          <span className="block leading-snug font-medium wrap-anywhere">{product.name}</span>
          <span className="block text-xs font-normal text-muted-foreground">
            {restaurantUnitLabels[product.unit]}
          </span>
          {!!product.pendingSupplierProposalCount && (
            <Badge
              variant="secondary"
              className="mt-1 max-w-full font-normal wrap-anywhere whitespace-normal"
            >
              {product.pendingSupplierProposalCount.toLocaleString('fr-FR')}{' '}
              {product.pendingSupplierProposalCount === 1
                ? t('pegolotti.products.c94e248d16e2', 'proposal')
                : t('pegolotti.products.0bd618a0bc34', 'proposals')}
            </Badge>
          )}
        </span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </Button>
      <PegolottiStoreQuantity product={product} state={quantity} onOpen={onOpenNeed} />
    </div>
  )
})
