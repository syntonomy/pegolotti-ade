import { Network } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiCatalogueGraph as Graph } from '../../../../../shared/pegolotti-catalogue-graph'
import { PegolottiPage, PegolottiPageHeader } from '../PegolottiPageHeader'
import { usePegolottiSupplierDirectoryState } from '../use-pegolotti-supplier-directory'
import { CatalogueGraphCanvas, type CatalogueGraphFocus } from './CatalogueGraphCanvas'
import { CatalogueGraphProductPanel } from './CatalogueGraphProductPanel'
import { CatalogueGraphResults } from './CatalogueGraphResults'
import { CatalogueGraphToolbar, type CatalogueGraphFilters } from './CatalogueGraphToolbar'
import {
  allowsCatalogueLink,
  catalogueGraphNeighbours,
  catalogueGraphSearchIndex,
  catalogueGraphSeries,
  searchCatalogueGraph
} from './catalogue-graph-view'
import { useCatalogueGraph } from './use-catalogue-graph'

type Api = NonNullable<Window['api']['pegolotti']>

function CatalogueGraphExplorer({
  graph,
  supplierName
}: {
  graph: Graph
  supplierName: (supplierId: string) => string
}): React.JSX.Element {
  const [filters, setFilters] = useState<CatalogueGraphFilters>({
    query: '',
    supplierId: null,
    colorBy: 'supplier',
    weakest: 'family'
  })
  const [selected, setSelected] = useState<number | null>(null)
  const [focus, setFocus] = useState<CatalogueGraphFocus | null>(null)
  const searchIndex = useMemo(() => catalogueGraphSearchIndex(graph), [graph])
  const results = useMemo(
    () => searchCatalogueGraph(graph, searchIndex, filters.query, filters.supplierId),
    [graph, searchIndex, filters.query, filters.supplierId]
  )
  const { series, legend } = useMemo(
    () => catalogueGraphSeries(graph, filters.colorBy),
    [graph, filters.colorBy]
  )
  const edges = useMemo(
    () => graph.edges.filter(({ kind }) => allowsCatalogueLink(kind, filters.weakest)),
    [graph, filters.weakest]
  )
  const filtering = filters.query.trim() !== '' || filters.supplierId !== null
  const scene = {
    graph,
    series,
    edges,
    matches: filtering ? new Set(results) : null,
    selected,
    neighbours: new Set(
      selected === null ? [] : catalogueGraphNeighbours(graph, selected).map(({ node }) => node)
    )
  }
  const select = (node: number | null, center = false) => {
    setSelected(node)
    if (center && node !== null) {
      setFocus({ node, request: (focus?.request ?? 0) + 1 })
    }
  }
  return (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 p-4 @3xl/pego:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="flex min-h-[28rem] min-w-0 flex-col gap-3">
        <CatalogueGraphToolbar
          filters={filters}
          onChange={setFilters}
          suppliers={[...new Set(graph.nodes.map(({ supplierId }) => supplierId))]}
          supplierName={supplierName}
          legend={legend}
        />
        <CatalogueGraphCanvas scene={scene} focus={focus} onSelect={(node) => select(node)} />
      </div>
      <aside className="flex min-h-0 flex-col rounded-md border border-border bg-card p-3">
        {selected === null ? (
          <CatalogueGraphResults
            graph={graph}
            results={results}
            filtering={filtering}
            supplierName={supplierName}
            onSelect={(node) => select(node, true)}
          />
        ) : (
          <CatalogueGraphProductPanel
            graph={graph}
            node={selected}
            supplierName={supplierName}
            onSelect={(node) => select(node, true)}
          />
        )}
      </aside>
    </div>
  )
}

export function PegolottiCatalogueGraph({
  api,
  profileId
}: {
  api: Api
  profileId: string
}): React.JSX.Element {
  const t = useTranslate()
  const state = useCatalogueGraph(api, profileId)
  const { suppliers } = usePegolottiSupplierDirectoryState(api)
  const names = new Map<string, string>(suppliers.map(({ id, name }) => [id, name]))
  const supplierName = (supplierId: string) => names.get(supplierId) ?? supplierId
  const graph = state.status === 'ready' ? state.graph : null
  return (
    <PegolottiPage className="flex flex-col overflow-hidden">
      <PegolottiPageHeader title={t('pegolotti.businessPages.graph', 'Graph')} icon={Network}>
        {graph && (
          <p className="text-sm text-muted-foreground">
            {t(
              'pegolotti.catalogueGraph.summary',
              '{{value0}} products · {{value1}} links · {{value2}} families',
              {
                value0: graph.nodes.length.toLocaleString('fr-FR'),
                value1: graph.edges.length.toLocaleString('fr-FR'),
                value2: graph.communities.filter(({ label }) => label).length
              }
            )}
          </p>
        )}
      </PegolottiPageHeader>
      {graph ? (
        graph.nodes.length ? (
          <CatalogueGraphExplorer graph={graph} supplierName={supplierName} />
        ) : (
          <p role="status" className="p-6 text-sm text-muted-foreground">
            {t(
              'pegolotti.catalogueGraph.empty',
              'No catalogue has been imported yet. Import a supplier catalogue to see its products here.'
            )}
          </p>
        )
      ) : (
        <p role="status" className="p-6 text-sm text-muted-foreground">
          {state.status === 'loading'
            ? t('pegolotti.catalogueGraph.loading', 'Linking the products of every catalogue…')
            : state.status === 'failed'
              ? t('pegolotti.catalogueGraph.failed', 'Could not build the product graph.')
              : t(
                  'pegolotti.catalogueGraph.unavailable',
                  'The product graph is available in the desktop application.'
                )}
        </p>
      )}
    </PegolottiPage>
  )
}
