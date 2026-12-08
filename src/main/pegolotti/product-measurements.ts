import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiProductMeasurement } from '../../shared/pegolotti-product-measurements'
import { foldCatalogueText } from './supplier-catalogue'
import { catalogueProductQualityIssues } from './catalogue-product-quality'

const definitions = [
  {
    key: 'netWeight',
    aliases: ['poids net', 'p net', 'net weight', 'poids net produit'],
    unit: 'g'
  },
  { key: 'drainedWeight', aliases: ['poids egoutte', 'p egoutte', 'drained weight'], unit: 'g' },
  { key: 'netVolume', aliases: ['volume net', 'contenance', 'net volume'], unit: 'ml' },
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
  const parsed = /^(\d+(?:[.,]\d+)?)\s*([a-z]*)$/.exec(foldCatalogueText(value.trim()))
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

export function readPegolottiCatalogueProduct(document: unknown): PegolottiCatalogueProduct {
  const product = JSON.parse(String(document)) as PegolottiCatalogueProduct
  const measurements: PegolottiProductMeasurement[] = []
  for (const { key, aliases, unit } of definitions) {
    const sources = (product.attributes ?? []).filter(({ name }) => {
      const label = foldCatalogueText(name)
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
      return aliases.some((alias) => label === alias)
    })
    if (!sources.length) {
      continue
    }
    const values = [
      ...new Set(
        sources.map(({ value }) => normalize(value, unit)).filter((value) => value !== null)
      )
    ]
    measurements.push({
      key,
      unit,
      value: values.length === 1 ? (values[0] ?? null) : null,
      status: values.length > 1 ? 'conflict' : values.length === 1 ? 'observed' : 'unknown',
      sources
    })
  }
  const measured = measurements.length ? { ...product, measurements } : product
  const issues = catalogueProductQualityIssues(measured)
  return { ...measured, qualityIssues: issues.length ? issues : undefined }
}
