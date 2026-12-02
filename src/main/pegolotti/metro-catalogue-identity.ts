import type {
  PegolottiCatalogueIdentityEvidence,
  PegolottiCatalogueProduct
} from '../../shared/pegolotti-catalogue'

export function metroCatalogueIdentity(
  articleId: string,
  variantNumber: string,
  bundleSize: string | null | undefined
): PegolottiCatalogueIdentityEvidence {
  const quantity = Number(bundleSize)
  return {
    supplierVariantId: `${articleId}/${variantNumber}`,
    ...(Number.isSafeInteger(quantity) && quantity > 0 && { supplierVariantQuantity: quantity })
  }
}

export function recordedMetroCatalogueIdentity(
  product: PegolottiCatalogueProduct
): PegolottiCatalogueIdentityEvidence | undefined {
  if (product.supplierId !== 'metro' || !product.sourceUrl) {
    return undefined
  }
  const path = /^https:\/\/shop\.metro\.fr\/shop\/pv\/(BTY-[A-Z0-9]{4,24})\/(\d{4})\/\d{4}$/.exec(
    product.sourceUrl
  )
  if (path && path[1] === product.variantGroupId) {
    const size = product.attributes?.find(({ name }) => name === 'Quantité par conditionnement')
    return metroCatalogueIdentity(path[1]!, path[2]!, size?.value)
  }
  return undefined
}
