import type {
  PegolottiCatalogueGraph,
  PegolottiCatalogueGraphEdge
} from '../../shared/pegolotti-catalogue-graph'
import { catalogueWords } from './catalogue-similarity'

const goldenAngle = Math.PI * (3 - Math.sqrt(5))
const spacing = 12

function propagateLabels(count: number, edges: readonly PegolottiCatalogueGraphEdge[]): number[] {
  const neighbours = Array.from({ length: count }, () => [] as [number, number][])
  for (const { source, target, score } of edges) {
    neighbours[source]!.push([target, score * score])
    neighbours[target]!.push([source, score * score])
  }
  const labels = Array.from({ length: count }, (_, index) => index)
  for (let round = 0; round < 20; round += 1) {
    let changed = 0
    for (let node = 0; node < count; node += 1) {
      const weights = new Map<number, number>()
      for (const [other, weight] of neighbours[node]!) {
        weights.set(labels[other]!, (weights.get(labels[other]!) ?? 0) + weight)
      }
      let best = labels[node]!
      let bestWeight = weights.get(best) ?? 0
      for (const [label, weight] of weights) {
        if (weight > bestWeight || (weight === bestWeight && label < best)) {
          best = label
          bestWeight = weight
        }
      }
      if (best !== labels[node]) {
        labels[node] = best
        changed += 1
      }
    }
    if (changed === 0) {
      break
    }
  }
  return labels
}

function communityLabel(names: readonly string[]): string {
  const counts = new Map<string, number>()
  for (const name of names) {
    for (const word of new Set(catalogueWords(name))) {
      counts.set(word, (counts.get(word) ?? 0) + 1)
    }
  }
  const [word] =
    [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? []
  return word ? word.charAt(0).toUpperCase() + word.slice(1) : ''
}

function sunflower(index: number, innerArea = 0): [number, number] {
  const radius = Math.sqrt(innerArea + (index + 0.5) * spacing * spacing)
  return [radius * Math.cos(index * goldenAngle), radius * Math.sin(index * goldenAngle)]
}

// Families are packed largest first on a sunflower of discs; nodes without neighbours ring the rest.
export function layoutCatalogueGraph(
  nodes: readonly Omit<PegolottiCatalogueGraph['nodes'][number], 'community' | 'x' | 'y'>[],
  edges: readonly PegolottiCatalogueGraphEdge[]
): Pick<PegolottiCatalogueGraph, 'nodes' | 'communities'> {
  const labels = propagateLabels(nodes.length, edges)
  const degree = Array.from({ length: nodes.length }, () => 0)
  for (const { source, target, score } of edges) {
    degree[source]! += score
    degree[target]! += score
  }
  const groups = new Map<number, number[]>()
  labels.forEach((label, node) => {
    const key = degree[node] ? label : -1
    const group = groups.get(key)
    if (group) {
      group.push(node)
    } else {
      groups.set(key, [node])
    }
  })
  const isolated = groups.get(-1) ?? []
  groups.delete(-1)
  const families = [...groups.values()].sort((a, b) => b.length - a.length || a[0]! - b[0]!)
  const placed = nodes.map((node) => ({ ...node, community: -1, x: 0, y: 0 }))
  const communities: PegolottiCatalogueGraph['communities'] = []
  let packedArea = 0
  let outer = 0
  families.forEach((members, id) => {
    const radius = Math.sqrt(members.length) * spacing + spacing * 2
    const area = Math.PI * radius * radius
    const distance = id === 0 ? 0 : Math.sqrt((packedArea + area / 2) / Math.PI) + radius / 2
    const cx = distance * Math.cos(id * goldenAngle)
    const cy = distance * Math.sin(id * goldenAngle)
    packedArea += area
    members.sort((a, b) => degree[b]! - degree[a]! || a - b)
    members.forEach((node, index) => {
      const [x, y] = sunflower(index)
      placed[node] = { ...placed[node]!, community: id, x: cx + x, y: cy + y }
      outer = Math.max(outer, Math.hypot(cx + x, cy + y))
    })
    communities.push({
      id,
      label: communityLabel(members.map((node) => nodes[node]!.name)),
      size: members.length,
      x: cx,
      y: cy
    })
  })
  const isolatedId = communities.length
  isolated.forEach((node, index) => {
    const [x, y] = sunflower(index, (outer + spacing * 4) ** 2)
    placed[node] = { ...placed[node]!, community: isolatedId, x, y }
  })
  if (isolated.length) {
    communities.push({ id: isolatedId, label: '', size: isolated.length, x: 0, y: 0 })
  }
  return { nodes: placed, communities }
}
