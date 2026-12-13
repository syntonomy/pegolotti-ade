import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type {
  PegolottiCatalogueGraphEdge,
  PegolottiCatalogueGraphLinkKind,
  PegolottiCatalogueGraphNode
} from '../../shared/pegolotti-catalogue-graph'
import { recordedMetroCatalogueIdentity } from './metro-catalogue-identity'
import { foldCatalogueText } from './supplier-catalogue'
import { catalogueProductGtins } from './supplier-catalogue-gtins'
import {
  globalGtin,
  normalizeCatalogueIdentity,
  readCataloguePack
} from './supplier-catalogue-identity'

type CatalogueNode = Omit<PegolottiCatalogueGraphNode, 'community' | 'x' | 'y'>

const stopWords = new Set(
  'de du des la le les et en au aux pour avec sans sur par un une pc pcs colis carton pack lot env ou'.split(
    ' '
  )
)
const neighbourLimit = 6
const candidateLimit = 24
const thresholds: [PegolottiCatalogueGraphLinkKind, number][] = [
  ['equivalent', 0.6],
  ['substitute', 0.45],
  ['family', 0.25]
]

export function catalogueWords(text: string): string[] {
  return foldCatalogueText(text)
    .replace(/\d+(?:[.,]\d+)?\s*(?:kg|mg|g|ml|cl|dl|l|pcs?|x)?(?![a-z])/g, ' ')
    .split(/[^a-z]+/)
    .filter((word) => word.length >= 2 && !stopWords.has(word))
    .map((word) => (word.length > 3 && word.endsWith('s') ? word.slice(0, -1) : word))
}

function productGtins(product: PegolottiCatalogueProduct): string[] {
  const identity = normalizeCatalogueIdentity(
    product.identity ?? recordedMetroCatalogueIdentity(product)
  )
  const codes = [
    identity?.tradeItemGtin,
    identity?.containedUnitGtin,
    ...catalogueProductGtins(product)
  ]
  return [...new Set(codes.map(globalGtin).filter((code): code is string => code !== undefined))]
}

function productContent(product: PegolottiCatalogueProduct): CatalogueNode['content'] {
  const { measurement, units } = readCataloguePack(product)
  if (measurement) {
    const amount = Math.round(measurement.amount * (units ?? 1) * 1_000_000) / 1_000_000
    return { unit: measurement.unit === 'kg' ? 'kg' : 'l', amount }
  }
  return units ? { unit: 'piece', amount: units } : null
}

export function catalogueGraphNode(product: PegolottiCatalogueProduct): CatalogueNode {
  return {
    supplierId: product.supplierId,
    productId: product.id,
    name: product.name,
    reference: product.reference ?? null,
    brand: product.brand?.trim() || null,
    category: product.category?.trim() || null,
    gtin: productGtins(product)[0] ?? null,
    amountCents: product.amountCents ?? null,
    taxBasis: product.taxBasis ?? null,
    content: productContent(product)
  }
}

function sameContent(a: CatalogueNode['content'], b: CatalogueNode['content']): boolean {
  return Boolean(a && b && a.unit === b.unit && Math.abs(a.amount - b.amount) <= a.amount * 0.01)
}

function linkKind(score: number, a: CatalogueNode, b: CatalogueNode) {
  if (score >= 0.85 && sameContent(a.content, b.content)) {
    return 'same'
  }
  const compatible = !a.content || !b.content || a.content.unit === b.content.unit
  return thresholds.find(([kind, min]) => score >= min && (compatible || kind === 'family'))?.[0]
}

export function catalogueSimilarityEdges(
  products: readonly PegolottiCatalogueProduct[],
  nodes: readonly CatalogueNode[]
): PegolottiCatalogueGraphEdge[] {
  const vectors = products.map(
    ({ name, brand }) => new Set(catalogueWords(`${name} ${brand ?? ''}`))
  )
  const frequency = new Map<string, number[]>()
  vectors.forEach((words, index) => {
    for (const word of words) {
      const postings = frequency.get(word)
      if (postings) {
        postings.push(index)
      } else {
        frequency.set(word, [index])
      }
    }
  })
  const count = products.length
  const weight = (word: string) => Math.log(1 + count / (frequency.get(word)?.length ?? 1))
  const totals = vectors.map((words) => [...words].reduce((sum, word) => sum + weight(word), 0))
  const heads = products.map(({ name }) => catalogueWords(name)[0])
  const candidateCap = Math.max(20, Math.min(400, count * 0.08))
  const edges = new Map<string, PegolottiCatalogueGraphEdge>()
  const keep = (edge: PegolottiCatalogueGraphEdge) => {
    const key = `${Math.min(edge.source, edge.target)}:${Math.max(edge.source, edge.target)}`
    if ((edges.get(key)?.score ?? -1) < edge.score) {
      edges.set(key, edge)
    }
  }

  const byGtin = new Map<string, number[]>()
  products.forEach((product, index) => {
    for (const gtin of productGtins(product)) {
      const group = byGtin.get(gtin)
      if (group) {
        group.push(index)
      } else {
        byGtin.set(gtin, [index])
      }
    }
  })
  for (const group of byGtin.values()) {
    for (const [offset, source] of group.slice(0, 20).entries()) {
      for (const target of group.slice(offset + 1, 20)) {
        keep({ source, target, score: 1, kind: 'same', reason: 'gtin' })
      }
    }
  }

  vectors.forEach((words, source) => {
    const partial = new Map<number, number>()
    for (const word of words) {
      const postings = frequency.get(word) ?? []
      if (postings.length > 1 && postings.length <= candidateCap) {
        for (const target of postings) {
          if (target !== source) {
            partial.set(target, (partial.get(target) ?? 0) + weight(word))
          }
        }
      }
    }
    const scored = [...partial.entries()]
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, candidateLimit)
      .map(([target]) => {
        const other = vectors[target]!
        const shared = [...words].filter((word) => other.has(word))
        const common = shared.reduce((sum, word) => sum + weight(word), 0)
        const a = nodes[source]!
        const b = nodes[target]!
        const sameBrand =
          a.brand && b.brand && foldCatalogueText(a.brand) === foldCatalogueText(b.brand)
        const sameCategory = a.category && a.category === b.category
        const sameHead = heads[source] === heads[target]
        const overlap = common / (totals[source]! + totals[target]! - common || 1)
        const score = Math.min(
          1,
          overlap * (sameHead ? 1 : 0.75) + (sameBrand ? 0.05 : 0) + (sameCategory ? 0.03 : 0)
        )
        return { target, score: Math.round(score * 1000) / 1000, kind: linkKind(score, a, b) }
      })
      .filter((edge) => edge.kind !== undefined)
      .sort((a, b) => b.score - a.score || a.target - b.target)
      .slice(0, neighbourLimit)
    for (const { target, score, kind } of scored) {
      keep({ source, target, score, kind: kind!, reason: 'text' })
    }
  })
  return [...edges.values()]
}
