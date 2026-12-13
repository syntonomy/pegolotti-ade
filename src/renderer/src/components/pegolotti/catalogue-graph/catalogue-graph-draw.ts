import type {
  PegolottiCatalogueGraph,
  PegolottiCatalogueGraphEdge
} from '../../../../../shared/pegolotti-catalogue-graph'
import { CATALOGUE_GRAPH_SERIES } from './catalogue-graph-view'

export type CatalogueGraphViewport = { x: number; y: number; scale: number }

export type CatalogueGraphScene = {
  graph: PegolottiCatalogueGraph
  series: readonly number[]
  edges: readonly PegolottiCatalogueGraphEdge[]
  matches: ReadonlySet<number> | null
  selected: number | null
  neighbours: ReadonlySet<number>
}

export const CATALOGUE_NODE_RADIUS = 4

function token(style: CSSStyleDeclaration, name: string): string {
  return style.getPropertyValue(name).trim() || 'gray'
}

export function fitCatalogueGraph(
  graph: PegolottiCatalogueGraph,
  width: number,
  height: number
): CatalogueGraphViewport {
  if (!graph.nodes.length) {
    return { x: 0, y: 0, scale: 1 }
  }
  const xs = graph.nodes.map(({ x }) => x)
  const ys = graph.nodes.map(({ y }) => y)
  const [minX, maxX, minY, maxY] = [
    Math.min(...xs),
    Math.max(...xs),
    Math.min(...ys),
    Math.max(...ys)
  ]
  const scale = Math.min(width / (maxX - minX + 40), height / (maxY - minY + 40))
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2, scale: Math.max(0.02, Math.min(scale, 4)) }
}

export function drawCatalogueGraph(
  canvas: HTMLCanvasElement,
  scene: CatalogueGraphScene,
  view: CatalogueGraphViewport
): void {
  const context = canvas.getContext('2d')
  if (!context) {
    return
  }
  const ratio = window.devicePixelRatio || 1
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
  }
  const style = getComputedStyle(canvas)
  const colors = Array.from({ length: CATALOGUE_GRAPH_SERIES }, (_, index) =>
    token(style, `--graph-series-${index + 1}`)
  )
  const { graph, series, edges, matches, selected, neighbours } = scene
  const { scale } = view
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.setTransform(
    ratio * scale,
    0,
    0,
    ratio * scale,
    ratio * (width / 2 - view.x * scale),
    ratio * (height / 2 - view.y * scale)
  )
  const dimmed = (node: number) =>
    (matches !== null && !matches.has(node)) ||
    (selected !== null && node !== selected && !neighbours.has(node))

  context.strokeStyle = token(style, '--muted-foreground')
  for (const edge of edges) {
    const focused = selected !== null && (edge.source === selected || edge.target === selected)
    context.globalAlpha = focused ? 0.9 : dimmed(edge.source) && dimmed(edge.target) ? 0.06 : 0.3
    context.lineWidth = (0.4 + edge.score * 2.6) / scale
    const source = graph.nodes[edge.source]!
    const target = graph.nodes[edge.target]!
    context.beginPath()
    context.moveTo(source.x, source.y)
    context.lineTo(target.x, target.y)
    context.stroke()
  }

  const radius = Math.max(CATALOGUE_NODE_RADIUS, 1.5 / scale)
  for (const faded of [true, false]) {
    context.globalAlpha = faded ? 0.18 : 1
    colors.forEach((color, colorIndex) => {
      context.fillStyle = color
      context.beginPath()
      graph.nodes.forEach((node, index) => {
        if (series[index] === colorIndex && dimmed(index) === faded) {
          context.moveTo(node.x + radius, node.y)
          context.arc(node.x, node.y, radius, 0, Math.PI * 2)
        }
      })
      context.fill()
    })
  }

  context.globalAlpha = 1
  if (selected !== null) {
    const node = graph.nodes[selected]!
    context.strokeStyle = token(style, '--ring')
    context.lineWidth = 3 / scale
    context.beginPath()
    context.arc(node.x, node.y, radius + 4 / scale, 0, Math.PI * 2)
    context.stroke()
  }

  context.fillStyle = token(style, '--foreground')
  context.textAlign = 'center'
  if (scale >= 1.6) {
    context.font = `${11 / scale}px ${style.fontFamily}`
    const left = view.x - width / 2 / scale
    const top = view.y - height / 2 / scale
    let drawn = 0
    graph.nodes.forEach((node, index) => {
      const inside =
        node.x > left &&
        node.x < left + width / scale &&
        node.y > top &&
        node.y < top + height / scale
      if (inside && !dimmed(index) && drawn < 400) {
        context.fillText(node.name.slice(0, 40), node.x, node.y - radius - 3 / scale)
        drawn += 1
      }
    })
  } else {
    context.font = `600 ${12 / scale}px ${style.fontFamily}`
    for (const community of graph.communities) {
      if (community.label && community.size >= 6) {
        context.fillText(community.label, community.x, community.y)
      }
    }
  }
}

export function nodeAtPoint(
  graph: PegolottiCatalogueGraph,
  view: CatalogueGraphViewport,
  offsetX: number,
  offsetY: number,
  width: number,
  height: number
): number | null {
  const x = view.x + (offsetX - width / 2) / view.scale
  const y = view.y + (offsetY - height / 2) / view.scale
  const reach = Math.max(CATALOGUE_NODE_RADIUS * 1.5, 8 / view.scale)
  let best: number | null = null
  let bestDistance = reach
  graph.nodes.forEach((node, index) => {
    const distance = Math.hypot(node.x - x, node.y - y)
    if (distance <= bestDistance) {
      best = index
      bestDistance = distance
    }
  })
  return best
}
