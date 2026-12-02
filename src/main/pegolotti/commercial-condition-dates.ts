const civilDate = /^\d{4}-\d{2}-\d{2}$/
const explicitOffset = /(?:Z|[+-]\d{2}:\d{2})$/
const parisTime = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
})

export function agreementBoundary(value: string, end = false): number {
  if (!civilDate.test(value)) {
    return explicitOffset.test(value) ? Date.parse(value) : Number.NaN
  }
  const [year, month, day] = value.split('-').map(Number) as [number, number, number]
  const check = new Date(Date.UTC(year, month - 1, day))
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return Number.NaN
  }
  const target = Date.UTC(year, month - 1, day + (end ? 1 : 0))
  let instant = target
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = parisTime.formatToParts(instant)
    const part = (type: Intl.DateTimeFormatPartTypes): number =>
      Number(parts.find((entry) => entry.type === type)?.value)
    const represented = Date.UTC(
      part('year'),
      part('month') - 1,
      part('day'),
      part('hour'),
      part('minute'),
      part('second')
    )
    const next = instant + target - represented
    if (next === instant) {
      return instant
    }
    instant = next
  }
  return instant
}
