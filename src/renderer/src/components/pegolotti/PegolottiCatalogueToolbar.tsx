import { LayoutGrid, List, Search } from 'lucide-react'
import { useMemo } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import {
  isPegolottiLiveSupplierId,
  type PegolottiSupplierDirectoryEntry,
  type PegolottiLiveSupplierId
} from '../../../../shared/pegolotti'
import type {
  PegolottiCatalogueFilters,
  PegolottiCataloguePage
} from '../../../../shared/pegolotti-catalogue'
import { useTranslate } from '@/i18n/use-translate'

export type PegolottiCatalogueView = 'list' | 'gallery'

const sortOptions = {
  name: 'Nom du produit',
  recent: 'Derniers relevés',
  'price-asc': 'Prix affiché croissant',
  'price-desc': 'Prix affiché décroissant'
} satisfies Record<NonNullable<PegolottiCatalogueFilters['sort']>, string>

function CatalogueFacet({
  label,
  all,
  values,
  value,
  choose
}: {
  label: string
  all: string
  values: string[]
  value?: string
  choose: (value?: string) => void
}): React.JSX.Element {
  const choices = useMemo(() => {
    const entries = value && !values.includes(value) ? [value, ...values] : values
    return entries.map((entry) => (
      <SelectItem key={entry} value={`facet:${entry}`}>
        {entry}
      </SelectItem>
    ))
  }, [values, value])
  return (
    <Select
      value={value ? `facet:${value}` : 'all'}
      onValueChange={(next) => choose(next === 'all' ? undefined : next.slice(6))}
    >
      <SelectTrigger aria-label={label} className="max-w-64">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{all}</SelectItem>
        {choices}
      </SelectContent>
    </Select>
  )
}

export function PegolottiCatalogueToolbar({
  supplier,
  suppliers,
  chooseSupplier,
  query,
  onQueryChange,
  filters,
  facets,
  onFiltersChange,
  view,
  onViewChange,
  onShowAll
}: {
  supplier: PegolottiLiveSupplierId
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  chooseSupplier: (id: PegolottiLiveSupplierId) => void
  query: string
  onQueryChange: (value: string) => void
  filters: PegolottiCatalogueFilters
  facets?: PegolottiCataloguePage['facets']
  onFiltersChange: (filters: PegolottiCatalogueFilters) => void
  view: PegolottiCatalogueView
  onViewChange: (view: PegolottiCatalogueView) => void
  onShowAll?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-3">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        className="w-fit max-w-full flex-wrap"
        aria-label={t('pegolotti.catalogue.f908f6f196fb', 'Catalogue products')}
        value={filters.promotionHistory ? 'history' : filters.promotionOnly ? 'promotions' : 'all'}
        onValueChange={(value) => {
          if (value === 'all' || value === 'promotions' || value === 'history') {
            onFiltersChange({
              ...filters,
              promotionOnly: value === 'promotions',
              promotionHistory: value === 'history'
            })
          }
        }}
      >
        <ToggleGroupItem
          value="all"
          className="data-[state=on]:bg-foreground data-[state=on]:text-background"
        >
          {t('pegolotti.catalogue.71574e3ed9b9', 'All products')}
        </ToggleGroupItem>
        <ToggleGroupItem
          value="promotions"
          className="data-[state=on]:bg-foreground data-[state=on]:text-background"
        >
          {t('pegolotti.catalogue.81939c934b7c', 'Promotions')}
        </ToggleGroupItem>
        <ToggleGroupItem
          value="history"
          className="data-[state=on]:bg-foreground data-[state=on]:text-background"
        >
          {t('pegolotti.catalogue.8acbcb611eb6', 'Promotion history')}
        </ToggleGroupItem>
      </ToggleGroup>
      <div className="flex flex-wrap gap-2">
        <Select
          value={supplier}
          onValueChange={(value) => isPegolottiLiveSupplierId(value) && chooseSupplier(value)}
        >
          <SelectTrigger aria-label={t('pegolotti.catalogue.cc1dc2325649', 'Catalogue supplier')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            {suppliers.map(({ id, name }) => (
              <SelectItem key={id} value={id}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="relative min-w-48 flex-1">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            type="search"
            aria-label={t('pegolotti.catalogue.eee0ddb39e77', 'Search for a product')}
            placeholder={t('pegolotti.catalogue.6e1dd7126088', 'Product, reference or category')}
            value={query}
            maxLength={200}
            className="pl-9"
            onChange={(event) => onQueryChange(event.target.value)}
          />
        </div>
        {onShowAll && (
          <Button variant="outline" onClick={onShowAll}>
            {t('pegolotti.catalogue.609385628a6c', 'View entire catalogue')}
          </Button>
        )}
        <ToggleGroup
          type="single"
          value={view}
          aria-label={t('pegolotti.catalogue.298853a28d10', 'Catalogue presentation')}
          variant="outline"
          onValueChange={(value) => {
            if (value === 'list' || value === 'gallery') {
              onViewChange(value)
            }
          }}
        >
          <ToggleGroupItem value="list">
            <List aria-hidden="true" /> {t('pegolotti.catalogue.da444b874510', 'List')}
          </ToggleGroupItem>
          <ToggleGroupItem value="gallery">
            <LayoutGrid aria-hidden="true" /> {t('pegolotti.catalogue.4d464a2f081a', 'Gallery')}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      {facets && (
        <div className="flex flex-wrap items-center gap-2">
          {(facets.categories.length > 0 || filters.category) && (
            <CatalogueFacet
              label={t('pegolotti.catalogue.0d9a581636f8', 'Category')}
              all="Toutes les catégories"
              values={facets.categories}
              value={filters.category}
              choose={(category) => onFiltersChange({ ...filters, category })}
            />
          )}
          {(facets.brands.length > 0 || filters.brand) && (
            <CatalogueFacet
              label={t('pegolotti.catalogue.310d13faa370', 'Brand')}
              all="Toutes les marques"
              values={facets.brands}
              value={filters.brand}
              choose={(brand) => onFiltersChange({ ...filters, brand })}
            />
          )}
          <Select
            value={filters.availability ?? 'all'}
            onValueChange={(value) =>
              onFiltersChange({
                ...filters,
                availability:
                  value === 'all' ? undefined : (value as PegolottiCatalogueFilters['availability'])
              })
            }
          >
            <SelectTrigger aria-label={t('pegolotti.catalogue.345a36b01c37', 'Availability')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">
                {t('pegolotti.catalogue.9964428f68c0', 'All availability')}
              </SelectItem>
              <SelectItem value="available">
                {t('pegolotti.catalogue.70639a62c425', 'Available')}
              </SelectItem>
              <SelectItem value="unavailable">
                {t('pegolotti.catalogue.8f73f2bf0b33', 'Unavailable')}
              </SelectItem>
              <SelectItem value="unknown">
                {t('pegolotti.catalogue.459182a6134d', 'Unknown availability')}
              </SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={filters.sort ?? 'name'}
            onValueChange={(value) =>
              onFiltersChange({ ...filters, sort: value as PegolottiCatalogueFilters['sort'] })
            }
          >
            <SelectTrigger aria-label={t('pegolotti.catalogue.a51715733fa0', 'Sort products')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(sortOptions).map(([id, label]) => (
                <SelectItem key={id} value={id}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </div>
  )
}
