import { Search } from 'lucide-react'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { useTranslate } from '@/i18n/use-translate'
import {
  PEGOLOTTI_CATALOGUE_GRAPH_LINK_KINDS,
  type PegolottiCatalogueGraphLinkKind
} from '../../../../../shared/pegolotti-catalogue-graph'
import { catalogueLinkKindLabel } from './CatalogueGraphProductPanel'
import {
  CATALOGUE_GRAPH_SERIES,
  type CatalogueGraphColorBy,
  type CatalogueGraphLegend
} from './catalogue-graph-view'

export type CatalogueGraphFilters = {
  query: string
  supplierId: string | null
  colorBy: CatalogueGraphColorBy
  weakest: PegolottiCatalogueGraphLinkKind
}

export function CatalogueGraphToolbar({
  filters,
  onChange,
  suppliers,
  supplierName,
  legend
}: {
  filters: CatalogueGraphFilters
  onChange: (filters: CatalogueGraphFilters) => void
  suppliers: readonly string[]
  supplierName: (supplierId: string) => string
  legend: CatalogueGraphLegend
}): React.JSX.Element {
  const t = useTranslate()
  const legendLabel = (key: string, series: number) =>
    series === CATALOGUE_GRAPH_SERIES - 1
      ? t('pegolotti.catalogueGraph.others', 'Others')
      : filters.colorBy === 'supplier'
        ? supplierName(key)
        : key || t('pegolotti.catalogueGraph.noCategory', 'No category')
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={filters.query}
            onChange={(event) => onChange({ ...filters, query: event.target.value })}
            placeholder={t(
              'pegolotti.catalogueGraph.searchPlaceholder',
              'Search a product, brand, reference or EAN'
            )}
            aria-label={t('pegolotti.catalogueGraph.search', 'Search the catalogues')}
            className="pl-8"
          />
        </div>
        <Select
          value={filters.supplierId ?? 'all'}
          onValueChange={(value) =>
            onChange({ ...filters, supplierId: value === 'all' ? null : value })
          }
        >
          <SelectTrigger
            aria-label={t('pegolotti.catalogueGraph.supplier', 'Supplier')}
            className="max-w-56"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">
              {t('pegolotti.catalogueGraph.allSuppliers', 'All suppliers')}
            </SelectItem>
            {suppliers.map((supplierId) => (
              <SelectItem key={supplierId} value={supplierId}>
                {supplierName(supplierId)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={filters.weakest}
          onValueChange={(value) =>
            onChange({ ...filters, weakest: value as PegolottiCatalogueGraphLinkKind })
          }
        >
          <SelectTrigger
            aria-label={t('pegolotti.catalogueGraph.links', 'Links shown')}
            className="max-w-56"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PEGOLOTTI_CATALOGUE_GRAPH_LINK_KINDS.map((kind) => (
              <SelectItem key={kind} value={kind}>
                {t('pegolotti.catalogueGraph.linksFrom', 'Links: {{value0}} or closer', {
                  value0: catalogueLinkKindLabel(t, kind).toLocaleLowerCase('fr')
                })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ToggleGroup
          type="single"
          variant="outline"
          value={filters.colorBy}
          onValueChange={(value) =>
            value && onChange({ ...filters, colorBy: value as CatalogueGraphColorBy })
          }
          aria-label={t('pegolotti.catalogueGraph.colorBy', 'Colour by')}
        >
          <ToggleGroupItem value="supplier">
            {t('pegolotti.catalogueGraph.bySupplier', 'Supplier')}
          </ToggleGroupItem>
          <ToggleGroupItem value="category">
            {t('pegolotti.catalogueGraph.byCategory', 'Category')}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
      <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {legend.map(({ key, series, count }) => (
          <li key={`${series}:${key}`} className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="size-2.5 rounded-full"
              style={{ backgroundColor: `var(--graph-series-${series + 1})` }}
            />
            <span className="max-w-48 truncate">{legendLabel(key, series)}</span>
            <span>{count.toLocaleString('fr-FR')}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}
