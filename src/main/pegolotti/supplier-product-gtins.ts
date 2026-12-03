import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'

export function normalizeSupplierGtin(value: string): string | undefined {
  if (!/^(?:\d{8}|\d{12,14})$/.test(value)) {
    return undefined
  }
  const gtin = value.padStart(14, '0')
  const sum = [...gtin].reduce(
    (total, digit, index) => total + Number(digit) * (index % 2 ? 1 : 3),
    0
  )
  return sum % 10 === 0 && /[1-9]/.test(gtin) ? gtin : undefined
}

export function catalogueProductGtins(product: PegolottiCatalogueProduct): string[] {
  const codes = (product.attributes ?? [])
    .filter(
      ({ name, value }) =>
        typeof name === 'string' &&
        typeof value === 'string' &&
        /^(?:EAN(?:[- ]?\d+)?|GTIN(?:[- ]?\d+)?|code.barres)$/i.test(name.trim())
    )
    .flatMap(({ value }) => value.split(/[,;\s]+/).map(normalizeSupplierGtin))
    .filter((code): code is string => code !== undefined)
  const tradeCode = product.identity?.tradeItemGtin
  const verified = tradeCode && normalizeSupplierGtin(tradeCode)
  return [...new Set(verified ? [...codes, verified] : codes)]
}
