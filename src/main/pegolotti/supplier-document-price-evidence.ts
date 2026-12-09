import type { PegolottiOrderLine } from '../../shared/pegolotti'
import { foldCatalogueText } from './supplier-catalogue'

export function packagingEvidence(value: string): string | null {
  const normalized = foldCatalogueText(value)
    .replace(/[×*]/g, 'x')
    .replace(/_/g, ' ')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\b(?:pcs?|pieces?|unites?)\b/g, 'pc')
    .replace(/(\d+(?:\.\d+)?)\s*(kg|mg|g|ml|cl|dl|l|pc)\s*x\s*(\d+)(?![\d.])/gu, '$3x$1$2')
  const signatures = new Set(
    [
      ...normalized.matchAll(
        /(?<!\d)\d+(?:\.\d+)?(?:\s*x\s*\d+(?:\.\d+)?)*\s*(?:kg|mg|g|ml|cl|dl|l|pc)\b/g
      )
    ].map(([match]) => match.replace(/\s/g, ''))
  )
  return signatures.size === 1 ? (signatures.values().next().value ?? null) : null
}

export function documentUnitPrice(line: PegolottiOrderLine) {
  const decimal = line.unitPriceDecimal?.match(/^(\d+)\.(\d{3,6})$/)
  if (line.unitPriceDecimal !== undefined && !decimal) {
    return null
  }
  if (!decimal && line.unitPriceCents === null) {
    return null
  }
  const micros = decimal
    ? Number(decimal[1]) * 1_000_000 + Number(decimal[2]!.padEnd(6, '0'))
    : line.unitPriceCents! * 10_000
  const { quantity, totalCents } = line
  if (
    !Number.isSafeInteger(micros) ||
    micros < 0 ||
    !quantity ||
    totalCents === null ||
    !Number.isSafeInteger(totalCents) ||
    Math.round((micros * quantity) / 10_000) !== totalCents
  ) {
    return null
  }
  return { micros, quantity, totalCents }
}
