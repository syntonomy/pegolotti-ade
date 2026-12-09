import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiStoreProposalKind } from '../../shared/pegolotti-restaurant-store'
import { catalogueProductGtins } from './supplier-catalogue-gtins'
import { readCataloguePack } from './supplier-catalogue-identity'
import { foldCatalogueText } from './supplier-catalogue'

export function contradictoryStoreMatchIdentity(
  reference: PegolottiCatalogueProduct,
  offer: PegolottiCatalogueProduct,
  relationship: PegolottiStoreProposalKind
): string | null {
  const brand = (item: PegolottiCatalogueProduct) => foldCatalogueText(item.brand ?? '').trim()
  if (brand(reference) && brand(offer) && brand(reference) !== brand(offer)) {
    return 'Les marques publiées diffèrent : conserve une alternative distincte.'
  }
  const containsBrand = (name: string, value: string) =>
    foldCatalogueText(name)
      .replace(/[^\p{L}\p{N}]/gu, '')
      .includes(value.replace(/[^\p{L}\p{N}]/gu, ''))
  if (
    (brand(reference) && !brand(offer) && !containsBrand(offer.name, brand(reference))) ||
    (brand(offer) && !brand(reference) && !containsBrand(reference.name, brand(offer)))
  ) {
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
