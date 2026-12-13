import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import { readPegolottiProductMeasurements } from '../../shared/pegolotti-product-measurements'
import { qualifyCatalogueProduct } from './catalogue-product-quality'

export function readPegolottiCatalogueProduct(document: unknown): PegolottiCatalogueProduct {
  const product = JSON.parse(String(document)) as PegolottiCatalogueProduct
  const measurements = readPegolottiProductMeasurements(product.attributes ?? [])
  const measured = measurements.length ? { ...product, measurements } : product
  return qualifyCatalogueProduct(measured)
}
