import { ChevronRight, Search } from 'lucide-react'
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
import { restaurantUnitLabels } from './PegolottiStoreSelect'
import {
  PegolottiStoreQuantity,
  type OpenStoreNeed,
  type PegolottiStoreQuantityState
} from './PegolottiStoreQuantity'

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
  agentAction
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
}) {
  const count = products?.length ?? 0

  return (
    <Card className="min-w-0 gap-0 overflow-hidden border-border py-0 shadow-xs">
      <CardHeader className="gap-3 border-b border-border px-4 py-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">
            {products === null ? 'Articles' : `${count} article${count === 1 ? '' : 's'}`}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {missingReferenceCount !== null && (
              <Button
                variant={onlyMissingReference ? 'secondary' : 'outline'}
                size="sm"
                aria-pressed={onlyMissingReference}
                onClick={() => onMissingReferenceChange(!onlyMissingReference)}
              >
                {missingReferenceCount.toLocaleString('fr-FR')} à rattacher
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
                  ? 'À examiner'
                  : `${pendingProposalCount.toLocaleString('fr-FR')} à examiner`}
              </Button>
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
            aria-label="Rechercher dans le magasin"
            placeholder="Rechercher un article…"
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
          aria-label="Unité des articles"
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
        {count > 0 && !error && (
          <div className="flex justify-between gap-2 border-b border-border bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground">
            <span>Article</span>
            <span className="text-right">Quantité à acheter</span>
          </div>
        )}
        {error ? (
          <p className="px-4 py-4 text-sm text-destructive" role="alert">
            Le magasin n’a pas pu être chargé.
          </p>
        ) : products === null ? (
          <p className="px-4 py-4 text-sm text-muted-foreground" role="status">
            Chargement…
          </p>
        ) : count === 0 ? (
          <p className="px-4 py-4 text-sm text-muted-foreground" role="status">
            {onlyPendingProposals && pendingProposalCount === null
              ? 'Les propositions sont momentanément indisponibles.'
              : onlyPendingProposals
                ? 'Aucune proposition à examiner dans cette sélection.'
                : query.trim() || unit !== 'all' || onlyMissingReference
                  ? 'Aucun article ne correspond aux filtres.'
                  : 'Les articles apparaîtront ici après l’import de tes commandes ou factures.'}
          </p>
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
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null)
  const [focusedId, setFocusedId] = useState<string>()
  return (
    <div
      ref={setScrollElement}
      role="list"
      aria-label="Articles du magasin"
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
              {product.pendingSupplierProposalCount === 1 ? 'proposition' : 'propositions'}
            </Badge>
          )}
        </span>
        <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </Button>
      <PegolottiStoreQuantity product={product} state={quantity} onOpen={onOpenNeed} />
    </div>
  )
})
