import type { PegolottiOrderLine } from '../../shared/pegolotti'
import { normalizeSupplierGtin } from './supplier-catalogue-gtins'

type PurchaseLine = Pick<
  PegolottiOrderLine,
  'name' | 'reference' | 'gtin' | 'quantity' | 'billingUnit' | 'printedPackQuantity'
>

type CatalogueReference = {
  productId: string
  name?: string | null
  reference?: string | null
  brand?: string | null
  variant?: string | null
  variantGroupId?: string | null
  packaging?: string | null
  unit?: string | null
  gtins?: readonly string[]
}

function matchingText(value: string | null | undefined): string | null {
  return value?.normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('fr') || null
}

function matchingReference(value: string | null | undefined): string | null {
  return value?.trim().toUpperCase() || null
}

function printedQuantity(value: string | undefined): string | null {
  const match = value?.trim().match(/^\+?(\d+)(?:[.,](\d+))?$/)
  if (!match) {
    return null
  }
  const integer = match[1]!.replace(/^0+(?=\d)/, '')
  const fraction = match[2]?.replace(/0+$/, '')
  return fraction ? `${integer}.${fraction}` : integer
}

export function orderCataloguePurchaseLineMaterial(line: PurchaseLine) {
  return {
    name: matchingText(line.name),
    reference: matchingReference(line.reference),
    gtin: normalizeSupplierGtin(line.gtin ?? '') ?? null,
    quantity: line.quantity,
    billingUnit: matchingText(line.billingUnit),
    printedPackQuantity: printedQuantity(line.printedPackQuantity)
  }
}

export function orderCatalogueReferenceMaterial(offer: CatalogueReference) {
  const gtins = new Set(
    (offer.gtins ?? []).flatMap((code) => {
      const gtin = normalizeSupplierGtin(code)
      return gtin ? [gtin] : []
    })
  )
  return {
    productId: offer.productId,
    name: matchingText(offer.name),
    reference: matchingReference(offer.reference),
    brand: matchingText(offer.brand),
    variant: matchingText(offer.variant),
    variantGroupId: offer.variantGroupId ?? null,
    packaging: matchingText(offer.packaging),
    unit: matchingText(offer.unit),
    gtins: [...gtins].sort()
  }
}
