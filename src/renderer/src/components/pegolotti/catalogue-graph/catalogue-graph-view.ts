import type {
  PegolottiCatalogueGraph,
  PegolottiCatalogueGraphEdge,
  PegolottiCatalogueGraphLinkKind,
  PegolottiCatalogueGraphNode
} from '../../../../../shared/pegolotti-catalogue-graph'
import { PEGOLOTTI_CATALOGUE_GRAPH_LINK_KINDS } from '../../../../../shared/pegolotti-catalogue-graph'
import { foldCatalogueText } from '../../../../../shared/pegolotti-catalogue-text'

export const CATALOGUE_GRAPH_SERIES = 8

export type CatalogueGraphColorBy = 'supplier' | 'category'

export type CatalogueGraphLegend = { key: string; series: number; count: number }[]

export function catalogueGraphSeries(
  graph: PegolottiCatalogueGraph,
  colorBy: CatalogueGraphColorBy
): { series: number[]; legend: CatalogueGraphLegend } {
  const keyOf = (node: PegolottiCatalogueGraphNode) =>
    colorBy === 'supplier' ? node.supplierId : (node.category ?? '')
  const counts = new Map<string, number>()
  for (const node of graph.nodes) {
    counts.set(keyOf(node), (counts.get(keyOf(node)) ?? 0) + 1)
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const other = CATALOGUE_GRAPH_SERIES - 1
  const seriesOf = new Map(ranked.map(([key], index) => [key, Math.min(index, other)]))
  const legend = ranked.slice(0, other).map(([key, count], series) => ({ key, series, count }))
  const rest = ranked.slice(other).reduce((sum, [, count]) => sum + count, 0)
  return {
    series: graph.nodes.map((node) => seriesOf.get(keyOf(node)) ?? other),
    legend: rest ? [...legend, { key: '', series: other, count: rest }] : legend
  }
}

export function allowsCatalogueLink(
  kind: PegolottiCatalogueGraphLinkKind,
  weakest: PegolottiCatalogueGraphLinkKind
): boolean {
  return (
    PEGOLOTTI_CATALOGUE_GRAPH_LINK_KINDS.indexOf(kind) <=
    PEGOLOTTI_CATALOGUE_GRAPH_LINK_KINDS.indexOf(weakest)
  )
}

export function catalogueGraphSearchIndex(graph: PegolottiCatalogueGraph): string[] {
  return graph.nodes.map((node) =>
    foldCatalogueText(
      [node.name, node.brand, node.reference, node.gtin, node.category].filter(Boolean).join(' ')
    )
  )
}

export function searchCatalogueGraph(
  graph: PegolottiCatalogueGraph,
  index: readonly string[],
  query: string,
  supplierId: string | null
): number[] {
  const words = foldCatalogueText(query).split(/\s+/).filter(Boolean)
  const matches: number[] = []
  graph.nodes.forEach((node, position) => {
    if (
      (!supplierId || node.supplierId === supplierId) &&
      words.every((word) => index[position]!.includes(word))
    ) {
      matches.push(position)
    }
  })
  return matches.sort((a, b) => graph.nodes[a]!.name.localeCompare(graph.nodes[b]!.name, 'fr'))
}

export function catalogueGraphNeighbours(
  graph: PegolottiCatalogueGraph,
  node: number
): { node: number; edge: PegolottiCatalogueGraphEdge }[] {
  return graph.edges
    .filter(({ source, target }) => source === node || target === node)
    .map((edge) => ({ node: edge.source === node ? edge.target : edge.source, edge }))
    .sort((a, b) => b.edge.score - a.edge.score || a.node - b.node)
}

export function catalogueGraphUnitPrice(
  node: PegolottiCatalogueGraphNode
): { cents: number; unit: 'kg' | 'l' | 'piece' } | null {
  return node.amountCents !== null && node.content && node.content.amount > 0
    ? { cents: node.amountCents / node.content.amount, unit: node.content.unit }
    : null
}
