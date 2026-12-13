import { Maximize2, Minus, Plus } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import {
  drawCatalogueGraph,
  fitCatalogueGraph,
  nodeAtPoint,
  type CatalogueGraphScene,
  type CatalogueGraphViewport
} from './catalogue-graph-draw'

export type CatalogueGraphFocus = { node: number; request: number }

export function CatalogueGraphCanvas({
  scene,
  focus,
  onSelect
}: {
  scene: CatalogueGraphScene
  focus: CatalogueGraphFocus | null
  onSelect: (node: number | null) => void
}): React.JSX.Element {
  const t = useTranslate()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const viewRef = useRef<CatalogueGraphViewport | null>(null)
  const sceneRef = useRef(scene)
  const frameRef = useRef<number | null>(null)
  const dragRef = useRef<{ x: number; y: number; moved: boolean } | null>(null)

  const schedule = () => {
    if (frameRef.current !== null) {
      return
    }
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null
      const canvas = canvasRef.current
      if (!canvas || !canvas.clientWidth) {
        return
      }
      const view =
        viewRef.current ??
        fitCatalogueGraph(sceneRef.current.graph, canvas.clientWidth, canvas.clientHeight)
      viewRef.current = view
      drawCatalogueGraph(canvas, sceneRef.current, view)
    })
  }

  const zoom = (factor: number, offsetX?: number, offsetY?: number) => {
    const canvas = canvasRef.current
    const view = viewRef.current
    if (!canvas || !view) {
      return
    }
    const dx = (offsetX ?? canvas.clientWidth / 2) - canvas.clientWidth / 2
    const dy = (offsetY ?? canvas.clientHeight / 2) - canvas.clientHeight / 2
    const scale = Math.max(0.02, Math.min(view.scale * factor, 12))
    viewRef.current = {
      x: view.x + dx / view.scale - dx / scale,
      y: view.y + dy / view.scale - dy / scale,
      scale
    }
    schedule()
  }

  const fit = () => {
    viewRef.current = null
    schedule()
  }

  useEffect(() => {
    sceneRef.current = scene
    schedule()
  })

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) {
      return
    }
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      zoom(Math.exp(-event.deltaY * 0.0015), event.offsetX, event.offsetY)
    }
    const observer = new ResizeObserver(() => schedule())
    observer.observe(canvas)
    canvas.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      observer.disconnect()
      canvas.removeEventListener('wheel', onWheel)
      if (frameRef.current !== null) {
        cancelAnimationFrame(frameRef.current)
        frameRef.current = null
      }
    }
  }, [])

  useEffect(() => {
    const node = focus && sceneRef.current.graph.nodes[focus.node]
    if (node) {
      viewRef.current = { x: node.x, y: node.y, scale: Math.max(viewRef.current?.scale ?? 1, 2.5) }
      schedule()
    }
  }, [focus])

  return (
    <div className="relative min-h-0 flex-1 overflow-hidden rounded-md border border-border bg-card">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={t(
          'pegolotti.catalogueGraph.canvasLabel',
          'Similarity graph of the products in every supplier catalogue'
        )}
        className="size-full cursor-grab touch-none active:cursor-grabbing"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          dragRef.current = { x: event.clientX, y: event.clientY, moved: false }
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current
          const view = viewRef.current
          if (!drag || !view) {
            return
          }
          const dx = event.clientX - drag.x
          const dy = event.clientY - drag.y
          if (drag.moved || Math.hypot(dx, dy) > 4) {
            viewRef.current = { ...view, x: view.x - dx / view.scale, y: view.y - dy / view.scale }
            dragRef.current = { x: event.clientX, y: event.clientY, moved: true }
            schedule()
          }
        }}
        onPointerUp={(event) => {
          const drag = dragRef.current
          const view = viewRef.current
          dragRef.current = null
          if (drag && !drag.moved && view) {
            const canvas = event.currentTarget
            onSelect(
              nodeAtPoint(
                sceneRef.current.graph,
                view,
                event.nativeEvent.offsetX,
                event.nativeEvent.offsetY,
                canvas.clientWidth,
                canvas.clientHeight
              )
            )
          }
        }}
        onPointerCancel={() => {
          dragRef.current = null
        }}
      />
      <div className="absolute right-2 bottom-2 flex flex-col gap-1">
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label={t('pegolotti.catalogueGraph.zoomIn', 'Zoom in')}
          onClick={() => zoom(1.4)}
        >
          <Plus />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label={t('pegolotti.catalogueGraph.zoomOut', 'Zoom out')}
          onClick={() => zoom(1 / 1.4)}
        >
          <Minus />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="icon-sm"
          aria-label={t('pegolotti.catalogueGraph.fit', 'Show the whole graph')}
          onClick={fit}
        >
          <Maximize2 />
        </Button>
      </div>
    </div>
  )
}
