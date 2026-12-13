export const PEGOLOTTI_MEASUREMENT_LABELS = {
  netWeight: 'Poids net',
  grossWeight: 'Poids brut',
  publishedWeight: 'Poids publié',
  drainedWeight: 'Poids égoutté',
  netVolume: 'Volume net',
  publishedVolume: 'Volume publié',
  packCount: 'Unités par colis'
} as const

export type PegolottiProductMeasurement = {
  key: keyof typeof PEGOLOTTI_MEASUREMENT_LABELS
  unit: 'g' | 'ml' | 'pièces'
  value: number | null
  status: 'observed' | 'conflict' | 'unknown'
  sources: { name: string; value: string }[]
}

function fold(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr')
}

const definitions = [
  {
    key: 'netWeight',
    aliases: ['poids net', 'p net', 'net weight', 'poids net produit'],
    unit: 'g'
  },
  { key: 'grossWeight', aliases: ['poids brut', 'gross weight'], unit: 'g' },
  {
    key: 'publishedWeight',
    aliases: ['poids', 'poids publie', 'weight', 'published weight'],
    unit: 'g'
  },
  { key: 'drainedWeight', aliases: ['poids egoutte', 'p egoutte', 'drained weight'], unit: 'g' },
  { key: 'netVolume', aliases: ['volume net', 'contenance', 'net volume'], unit: 'ml' },
  { key: 'publishedVolume', aliases: ['volume', 'volume publie', 'published volume'], unit: 'ml' },
  {
    key: 'packCount',
    aliases: ['unites par colis', 'nombre par colis', 'pieces par colis'],
    unit: 'pièces'
  }
] as const

const weight = new Map([
  ['g', 1],
  ['kg', 1000],
  ['mg', 0.001]
])
const volume = new Map([
  ['ml', 1],
  ['cl', 10],
  ['dl', 100],
  ['l', 1000]
])
const count = new Map([
  ['', 1],
  ['pcs', 1],
  ['pieces', 1],
  ['unites', 1]
])
const factors = { g: weight, ml: volume, pièces: count }

function normalize(value: string, unit: PegolottiProductMeasurement['unit']): number | null {
  const parsed = /^(\d+(?:[.,]\d+)?)\s*([a-z]*)$/.exec(fold(value.trim()))
  if (!parsed) {
    return null
  }
  const factor = factors[unit].get(parsed[2] ?? '')
  if (factor === undefined) {
    return null
  }
  const number = Number(parsed[1]?.replace(',', '.'))
  const valueInUnit = Math.round(number * factor * 1000) / 1000
  return valueInUnit > 0 &&
    Number.isFinite(valueInUnit) &&
    (unit !== 'pièces' || Number.isSafeInteger(valueInUnit))
    ? valueInUnit
    : null
}

export function readPegolottiProductMeasurements(
  attributes: { name: string; value: string }[],
  recorded: PegolottiProductMeasurement[] = []
): PegolottiProductMeasurement[] {
  const measurements: PegolottiProductMeasurement[] = []
  for (const { key, aliases, unit } of definitions) {
    const sources = attributes.filter(({ name }) => {
      const label = fold(name)
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
      return aliases.some((alias) => label === alias)
    })
    if (!sources.length) {
      continue
    }
    const parsed = sources.map(({ value }) => normalize(value, unit))
    const values = [...new Set(parsed.filter((value) => value !== null))]
    const ambiguous = parsed.some((value) => value === null)
    measurements.push({
      key,
      unit,
      value: values.length === 1 && !ambiguous ? (values[0] ?? null) : null,
      status:
        values.length > 1 ? 'conflict' : values.length === 1 && !ambiguous ? 'observed' : 'unknown',
      sources
    })
  }
  return measurements.length ? measurements : recorded
}

export function pegolottiCatalogueFormat(product: {
  format?: string | null
  attributes?: { name: string; value: string }[]
  measurements?: PegolottiProductMeasurement[]
}): string | null {
  if (product.format?.trim()) {
    return product.format.trim()
  }
  const measurements = readPegolottiProductMeasurements(
    product.attributes ?? [],
    product.measurements
  )
  return (
    measurements
      .filter(
        (measurement) =>
          measurement.key !== 'packCount' &&
          measurement.status === 'observed' &&
          measurement.value !== null
      )
      .map(
        (measurement) =>
          `${PEGOLOTTI_MEASUREMENT_LABELS[measurement.key]} : ${measurement.value?.toLocaleString('fr-FR', { maximumFractionDigits: 3 })} ${measurement.unit}`
      )
      .join(' · ') || null
  )
}
