import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiStoreProposalKind } from '../../shared/pegolotti-restaurant-store'
import { readPegolottiCatalogueAttributes } from '../../shared/pegolotti-product-attributes'
import { catalogueProductGtins } from './supplier-catalogue-gtins'
import { readCataloguePack } from './supplier-catalogue-identity'
import { foldCatalogueText } from './supplier-catalogue'

function storeMatchBrands(reference: PegolottiCatalogueProduct, offer: PegolottiCatalogueProduct) {
  const brand = (item: PegolottiCatalogueProduct) =>
    readPegolottiCatalogueAttributes(item).find(({ key }) => key === 'brand')
  const referenceBrand = brand(reference)
  const offerBrand = brand(offer)
  const brandKey = (value: string | null | undefined) =>
    foldCatalogueText(value ?? '').replace(/[^\p{L}\p{N}]/gu, '')
  const containsBrand = (name: string, value: string) =>
    new RegExp(
      `(?:^|[^\\p{L}\\p{N}])${[...value].join('[^\\p{L}\\p{N}]*')}(?=$|[^\\p{L}\\p{N}])`,
      'u'
    ).test(foldCatalogueText(name))
  const referenceKey = brandKey(referenceBrand?.value)
  const offerKey = brandKey(offerBrand?.value)
  return {
    conflict:
      referenceBrand?.status === 'conflict' ||
      offerBrand?.status === 'conflict' ||
      Boolean(referenceKey && offerKey && referenceKey !== offerKey),
    unattested:
      (referenceKey && !offerKey && !containsBrand(offer.name, referenceKey)) ||
      (offerKey && !referenceKey && !containsBrand(reference.name, offerKey)),
    published: Boolean(referenceKey || offerKey)
  }
}

/** Only a brand published on one side and confirmed on the other proves the same brand. */
export function attestedSameStoreBrand(
  reference: PegolottiCatalogueProduct,
  offer: PegolottiCatalogueProduct
): boolean {
  const brands = storeMatchBrands(reference, offer)
  return brands.published && !brands.conflict && !brands.unattested
}

export function contradictoryStoreMatchIdentity(
  reference: PegolottiCatalogueProduct,
  offer: PegolottiCatalogueProduct,
  relationship: PegolottiStoreProposalKind
): string | null {
  const brands = storeMatchBrands(reference, offer)
  if (brands.conflict) {
    return 'Les marques publiées diffèrent : conserve une alternative distincte.'
  }
  if (brands.unattested) {
    return 'La marque commune n’est pas attestée dans les deux références ; conserve les articles distincts.'
  }
  const important = /^(?:composition|ingredients?|allergenes?|saveur|parfum|recette)$/u
  for (const fact of reference.attributes ?? []) {
    const key = foldCatalogueText(fact.name).trim()
    const compared = offer.attributes?.find(({ name }) => foldCatalogueText(name).trim() === key)
    if (
      important.test(key) &&
      compared &&
      foldCatalogueText(fact.value) !== foldCatalogueText(compared.value)
    ) {
      return `Les données publiées divergent sur ${fact.name}.`
    }
  }
  if (relationship === 'identique') {
    const sourcePack = readCataloguePack(reference)
    const targetPack = readCataloguePack(offer)
    if (
      sourcePack.conflictingCount ||
      targetPack.conflictingCount ||
      (sourcePack.form && targetPack.form && sourcePack.form !== targetPack.form) ||
      (sourcePack.units && targetPack.units && sourcePack.units !== targetPack.units) ||
      (sourcePack.measurement &&
        targetPack.measurement &&
        (sourcePack.measurement.unit !== targetPack.measurement.unit ||
          Math.abs(sourcePack.measurement.amount - targetPack.measurement.amount) > 0.000001))
    ) {
      return 'Les formats publiés diffèrent : examine le rapprochement comme autre conditionnement.'
    }
    const codes = catalogueProductGtins(reference)
    const compared = catalogueProductGtins(offer)
    if (codes.length && compared.length && !codes.some((code) => compared.includes(code))) {
      return 'Les codes-barres publiés ne désignent pas la même référence commerciale.'
    }
  }
  return null
}

const measureLabel = ({ amount, unit }: { amount: number; unit: string }) =>
  `${Number(amount.toFixed(3))} ${unit}`

/** Two articles whose single item weighs or holds a different amount are never the same article. */
export function differentStoreUnitMeasure(
  reference: PegolottiCatalogueProduct,
  offer: PegolottiCatalogueProduct
): string | null {
  const first = readCataloguePack(reference).measurement
  const second = readCataloguePack(offer).measurement
  if (
    !first ||
    !second ||
    (first.unit === second.unit && Math.abs(first.amount - second.amount) <= 0.000001)
  ) {
    return null
  }
  return `Le poids ou le volume unitaire diffère (${measureLabel(first)} contre ${measureLabel(second)}) : les deux articles restent distincts.`
}
