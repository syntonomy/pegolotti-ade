/** Exact physical unit conversions. Source recorded in SOURCE.json. */
export function stockMeasure(quantity, unit) {
  const conversions = {
    kg: ['kg', 1_000_000],
    g: ['kg', 1000],
    l: ['l', 1_000_000],
    ml: ['l', 1000],
    piece: ['piece', 1_000_000]
  }
  const conversion = Object.hasOwn(conversions, unit) ? conversions[unit] : undefined
  if (!conversion || !Number.isFinite(quantity) || Math.abs(quantity) > 1_000_000) {
    return null
  }
  const [baseUnit, multiplier] = conversion
  const exact = quantity * multiplier
  const rounded = Math.round(exact)
  if (!Number.isSafeInteger(rounded) || Math.abs(exact - rounded) > 0.00001) {
    return null
  }
  return { unit: baseUnit, micros: rounded }
}

export function stockDelta(kind, micros) {
  return kind === 'consumption' || kind === 'loss' ? -micros : kind === 'inventory' ? 0 : micros
}

export function stockQuantity(micros) {
  return Number.isSafeInteger(micros) ? micros / 1_000_000 : null
}
