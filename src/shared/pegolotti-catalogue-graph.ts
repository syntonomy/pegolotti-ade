import type { PegolottiLiveSupplierId } from './pegolotti'

export type PegolottiCatalogueGraphLinkKind = 'same' | 'equivalent' | 'substitute' | 'family'

export const PEGOLOTTI_CATALOGUE_GRAPH_LINK_KINDS: readonly PegolottiCatalogueGraphLinkKind[] = [
  'same',
  'equivalent',
  'substitute',
  'family'
]

export type PegolottiCatalogueGraphNode = {
  supplierId: PegolottiLiveSupplierId
  productId: string
  name: string
  reference: string | null
  brand: string | null
  category: string | null
  gtin: string | null
  amountCents: number | null
  taxBasis: 'HT' | 'TTC' | null
  content: { unit: 'kg' | 'l' | 'piece'; amount: number } | null
  community: number
  x: number
  y: number
}

export type PegolottiCatalogueGraphEdge = {
  source: number
  target: number
  score: number
  kind: PegolottiCatalogueGraphLinkKind
  reason: 'gtin' | 'text'
}

export type PegolottiCatalogueGraph = {
  nodes: PegolottiCatalogueGraphNode[]
  edges: PegolottiCatalogueGraphEdge[]
  communities: { id: number; label: string; size: number; x: number; y: number }[]
  computedAt: string
}
