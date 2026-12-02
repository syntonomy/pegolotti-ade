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
  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-3">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        className="w-fit max-w-full flex-wrap"
        aria-label="Produits du catalogue"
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
          Tous les produits
        </ToggleGroupItem>
        <ToggleGroupItem
          value="promotions"
          className="data-[state=on]:bg-foreground data-[state=on]:text-background"
        >
          Promotions
        </ToggleGroupItem>
        <ToggleGroupItem
          value="history"
          className="data-[state=on]:bg-foreground data-[state=on]:text-background"
        >
          Historique des promotions
        </ToggleGroupItem>
      </ToggleGroup>
      <div className="flex flex-wrap gap-2">
        <Select
          value={supplier}
          onValueChange={(value) => isPegolottiLiveSupplierId(value) && chooseSupplier(value)}
        >
          <SelectTrigger aria-label="Fournisseur du catalogue">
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
            aria-label="Rechercher un produit"
            placeholder="Produit, référence ou catégorie"
            value={query}
            maxLength={200}
            className="pl-9"
            onChange={(event) => onQueryChange(event.target.value)}
          />
        </div>
        {onShowAll && (
          <Button variant="outline" onClick={onShowAll}>
            Voir tout le catalogue
          </Button>
        )}
        <ToggleGroup
          type="single"
          value={view}
          aria-label="Présentation du catalogue"
          variant="outline"
          onValueChange={(value) => {
            if (value === 'list' || value === 'gallery') {
              onViewChange(value)
            }
          }}
        >
          <ToggleGroupItem value="list">
            <List aria-hidden="true" /> Liste
          </ToggleGroupItem>
          <ToggleGroupItem value="gallery">
            <LayoutGrid aria-hidden="true" /> Galerie
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      {facets && (
        <div className="flex flex-wrap items-center gap-2">
          {(facets.categories.length > 0 || filters.category) && (
            <CatalogueFacet
              label="Catégorie"
              all="Toutes les catégories"
              values={facets.categories}
              value={filters.category}
              choose={(category) => onFiltersChange({ ...filters, category })}
            />
          )}
          {(facets.brands.length > 0 || filters.brand) && (
            <CatalogueFacet
              label="Marque"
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
            <SelectTrigger aria-label="Disponibilité">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Toutes les disponibilités</SelectItem>
              <SelectItem value="available">Disponibles</SelectItem>
              <SelectItem value="unavailable">Indisponibles</SelectItem>
              <SelectItem value="unknown">Disponibilité inconnue</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={filters.sort ?? 'name'}
            onValueChange={(value) =>
              onFiltersChange({ ...filters, sort: value as PegolottiCatalogueFilters['sort'] })
            }
          >
            <SelectTrigger aria-label="Trier les produits">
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
