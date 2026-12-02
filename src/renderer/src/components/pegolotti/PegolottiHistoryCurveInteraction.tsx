import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { cn } from '@/lib/class-names'

type PlotPoint = { observedAt: string; x: number; y: number | null }

export type HistoryCurveInteraction = {
  selection?: string
  onSelect: (observedAt: string) => void
  describe: (observedAt: string) => string
  details: (observedAt: string) => ReactNode
}

function keyboardDestination(key: string, index: number, pointCount: number): number | null {
  switch (key) {
    case 'ArrowLeft':
      return Math.max(0, index - 1)
    case 'ArrowRight':
      return Math.min(pointCount - 1, index + 1)
    case 'Home':
      return 0
    case 'End':
      return pointCount - 1
    default:
      return null
  }
}

export function PegolottiHistoryCurveInteraction({
  points,
  interaction
}: {
  points: readonly PlotPoint[]
  interaction: HistoryCurveInteraction
}) {
  const [hovered, setHovered] = useState<string>()
  const [focused, setFocused] = useState<string>()
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const active = points.find(
    ({ observedAt }) => observedAt === (hovered ?? focused ?? interaction.selection)
  )
  const keyboardPoint =
    points.find(({ observedAt }) => observedAt === (focused ?? interaction.selection)) ??
    points.at(-1)

  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const destination = keyboardDestination(event.key, index, points.length)
    if (destination === null) {
      return
    }
    event.preventDefault()
    setHovered(undefined)
    buttons.current.get(points[destination].observedAt)?.focus()
  }

  return (
    <div className="absolute inset-0" onPointerLeave={() => setHovered(undefined)}>
      {active && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 border-l border-dashed border-muted-foreground"
          style={{ left: `${active.x}%` }}
        />
      )}
      {active && active.y !== null && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-ring"
          style={{ left: `${active.x}%`, top: `${active.y}%` }}
        />
      )}
      {points.map(({ observedAt, x }, index) => {
        const previous = points[index - 1]
        const next = points[index + 1]
        const left = previous ? (previous.x + x) / 2 : 0
        const right = next ? (x + next.x) / 2 : 100
        return (
          <button
            key={observedAt}
            ref={(node) => {
              if (node) {
                buttons.current.set(observedAt, node)
              } else {
                buttons.current.delete(observedAt)
              }
            }}
            type="button"
            aria-label={interaction.describe(observedAt)}
            aria-pressed={interaction.selection === observedAt}
            tabIndex={keyboardPoint?.observedAt === observedAt ? 0 : -1}
            className="absolute -inset-y-1 cursor-pointer rounded-sm outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            style={{
              left: previous ? `${left}%` : '-4px',
              width: `calc(${right - left}% + ${(previous ? 0 : 4) + (next ? 0 : 4)}px)`
            }}
            onPointerEnter={() => setHovered(observedAt)}
            onFocus={() => setFocused(observedAt)}
            onBlur={() => setFocused(undefined)}
            onKeyDown={(event) => moveFocus(event, index)}
            onClick={() => interaction.onSelect(observedAt)}
          />
        )
      })}
      {active && (
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute z-20 max-w-full rounded-md border border-border bg-popover p-2 text-xs text-popover-foreground shadow-floating',
            active.y !== null && active.y > 50 ? 'top-0' : 'bottom-0'
          )}
          style={{ left: `${active.x}%`, transform: `translateX(-${active.x}%)` }}
        >
          {interaction.details(active.observedAt)}
        </div>
      )}
    </div>
  )
}
