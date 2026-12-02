import { formatPegolottiDate } from './pegolotti-format'
import {
  PegolottiHistoryCurveInteraction,
  type HistoryCurveInteraction
} from './PegolottiHistoryCurveInteraction'

const shortDate = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium' })

function historyDay(value: string): string {
  return value.length === 10 ? formatPegolottiDate(value) : shortDate.format(new Date(value))
}

export function PegolottiHistoryCurve({
  points,
  label,
  formatTick,
  minimumPadding,
  minimum,
  axisRange,
  interaction,
  integerScale = false,
  step = false
}: {
  points: readonly {
    observedAt: string
    value: number | null
    lastSeenAt?: string
    selected?: boolean
    partial?: boolean
  }[]
  label: string
  formatTick: (value: number, range: number) => string
  minimumPadding: number
  minimum?: number
  axisRange?: { from: string; through: string }
  interaction?: HistoryCurveInteraction
  integerScale?: boolean
  step?: boolean
}): React.JSX.Element | null {
  const firstPoint = points.at(0)
  const lastPoint = points.at(-1)
  if (!firstPoint || !lastPoint) {
    return null
  }
  const end = lastPoint.lastSeenAt ?? lastPoint.observedAt
  const first = Date.parse(firstPoint.observedAt)
  const span = Date.parse(end) - first
  const { low, high } = points.reduce(
    (range, { value }) =>
      value === null
        ? range
        : { low: Math.min(range.low, value), high: Math.max(range.high, value) },
    { low: Infinity, high: -Infinity }
  )
  const hasValues = Number.isFinite(low) && Number.isFinite(high)
  if (!hasValues && !interaction) {
    return null
  }
  const padding = hasValues
    ? (high - low) * 0.15 || Math.max(minimumPadding, Math.abs(high) * 0.05)
    : 0
  const floor = hasValues ? Math.max(minimum ?? -Infinity, low - padding) : 0
  const ceiling = hasValues ? high + padding : 1
  const bottom = integerScale ? Math.floor(floor) : floor
  const top = integerScale ? bottom + 2 * Math.max(1, Math.ceil((ceiling - bottom) / 2)) : ceiling
  const range = top - bottom
  const plot = points.map(({ value, observedAt, selected, partial }) => ({
    x: span ? (100 * (Date.parse(observedAt) - first)) / span : 50,
    y: value === null ? null : (100 * (top - value)) / range,
    selected,
    observedAt,
    value,
    partial: partial === true
  }))
  const segments: { start: string; line: string[] }[] = []
  for (const [index, point] of plot.entries()) {
    const { x, y, observedAt } = point
    if (y === null) {
      continue
    }
    const previous = plot[index - 1]
    if (!previous || previous.y === null) {
      segments.push({ start: observedAt, line: [`${x},${y}`] })
    } else {
      const line = segments.at(-1)!.line
      if (step) {
        line.push(`${x},${previous.y}`)
      }
      line.push(`${x},${y}`)
    }
  }
  const last = plot.at(-1)!
  if (step && span && end !== lastPoint.observedAt && last.y !== null) {
    segments.at(-1)?.line.push(`100,${last.y}`)
  }
  const ticks = hasValues ? [top, (top + bottom) / 2, bottom] : []
  const axisStart = axisRange?.from ?? firstPoint.observedAt
  const axisEnd = axisRange?.through ?? end
  return (
    <figure aria-label={label} role={interaction ? 'group' : 'img'} className="px-3 pt-3 pb-4">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <div className="flex flex-col justify-between text-right tabular-nums">
          {ticks.map((tick) => (
            <span key={tick}>{formatTick(tick, range)}</span>
          ))}
        </div>
        <div className="relative mx-1 my-2 h-40">
          <svg
            aria-hidden="true"
            className="absolute inset-0 size-full overflow-visible"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            {ticks.map((tick) => (
              <line
                key={tick}
                x1={0}
                x2={100}
                y1={(100 * (top - tick)) / range}
                y2={(100 * (top - tick)) / range}
                className="stroke-border"
                vectorEffect="non-scaling-stroke"
              />
            ))}
            {segments.map(({ start, line }) => (
              <polyline
                key={start}
                className="stroke-foreground"
                fill="none"
                points={line.join(' ')}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
          {plot.map(({ x, y, value, observedAt, selected, partial }) =>
            y === null ||
            value === null ||
            !(interaction || selected || plot.length === 1) ? null : (
              <span
                key={observedAt}
                aria-hidden="true"
                className={`pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-foreground ${partial ? 'bg-card' : 'bg-primary'}`}
                style={{ left: `${x}%`, top: `${y}%` }}
              />
            )
          )}
          {interaction && (
            <PegolottiHistoryCurveInteraction points={plot} interaction={interaction} />
          )}
        </div>
        <div className="col-start-2 flex flex-wrap justify-between gap-x-2 leading-tight">
          <time dateTime={axisStart}>{historyDay(axisStart)}</time>
          {historyDay(axisStart) !== historyDay(axisEnd) && (
            <time dateTime={axisEnd}>{historyDay(axisEnd)}</time>
          )}
        </div>
      </div>
    </figure>
  )
}
