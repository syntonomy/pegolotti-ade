import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiStoreUnit } from '../../shared/pegolotti-restaurant-store'
import { catalogueProductTerms } from './catalogue-product-terms'
import { purchasePackSize } from './restaurant-purchase-packaging'
import { packagingEvidence } from './supplier-document-price-evidence'
import { foldCatalogueText } from './supplier-catalogue'

const measure =
  /(?<![\d/.,-])(?<count>(?:\d+\s*[×x*]\s*)*)(?<content>\d+(?:[.,]\d+)?\s*(?:kg|mg|g|ml|cl|dl|ltr|litres?|l|pcs?|pièces?|unités?))(?<estimate>\s*env(?:iron)?\.?)?(?<trailing>\s*[×x*]\s*\d+(?:\s+(?:pcs?|pièces?|unités?))?)?(?![\p{L}\d]|[,.]\d|\s*(?:\/|par\s+)\s*(?:cm|m)[²2])/giu
const packPrefix =
  /(?:^|\s|(?<=[([]))(?:(?:en|par)\s+)?(?:lot|carton|colis|paquet|sachet|bo[iî]te|barquette|seau|sac)\s+de\s*$/iu
const packContents = /\b(?:\d+\s*[×x*]\s*)*\d+\s*(?:tranches?|portions?|pièces?|unités?)\b/giu
const documentedSliceCount = /\b(\d{1,3})\s+tranches?\b/giu
const leadingPackCount =
  /^(?:(?:bte|bo[iî]te|carton|lot|colis)\s+(?:de\s+)?)?(\d+)\s+(?:(?:pcs?|pièces?|unités?)\s+)?(?=\p{L})/iu
const trailingPackCount = /(?:\s+x|\s*[×*])\s*(\d+)(?:\s+(?:pcs?|pièces?|unités?))?\s*$/iu
const packagingOnly = /^(?:lot|carton|colis|paquet|sachet|bo[iî]te|barquette|seau|sac)$/iu
const productAcronyms = new Set([
  'AOC',
  'AOP',
  'GGN',
  'IGP',
  'IQF',
  'MG',
  'RJ',
  'STG',
  'UHT',
  'VBF'
])

function removeRecordedBrand(name: string, offer: PegolottiCatalogueProduct): string {
  const brand = foldCatalogueText(offer.brand?.trim() ?? '')
  const words = brand.match(/[\p{L}\p{N}]+/gu)
  if (!words?.length) {
    return name
  }
  const brandText = words.join('[^\\p{L}\\p{N}]+')
  const found = RegExp(
    `^(?:${brandText})[^\\p{L}\\p{N}]+|[^\\p{L}\\p{N}]+(?:${brandText})$`,
    'u'
  ).exec(foldCatalogueText(name))
  if (!found) {
    return name
  }
  const withoutBrand = name.slice(0, found.index) + name.slice(found.index + found[0].length)
  const terms = catalogueProductTerms(withoutBrand)
  const category = catalogueProductTerms(offer.category ?? '')
  return terms.length >= 2 && terms.some((term) => term !== 'halal' && category.includes(term))
    ? withoutBrand
    : name
}

function removePackMeasure(
  title: string,
  unit: PegolottiStoreUnit,
  pack: string | null,
  groupLiquidFormats: boolean
): string {
  const [match, second] = title.matchAll(measure)
  if (!match?.groups || second) {
    return title
  }
  const { count = '', content = '', estimate, trailing } = match.groups
  const tailCount = trailing?.match(/\d+/u)?.[0]
  const end = match.index + match[0].length
  if (
    (count && tailCount) ||
    (tailCount && !Number(tailCount)) ||
    (!trailing && /^\s*[×x*]\s*\d/u.test(title.slice(end)))
  ) {
    return title
  }
  const value = content.replace(/(?:ltr|litres?)$/iu, 'L')
  const evidence = packagingEvidence(`${tailCount ? `${tailCount}x` : count}${value}`)
  const { unit: measuredUnit, amount } = purchasePackSize(evidence)
  const documented = purchasePackSize(pack)
  const matchingTotal = documented.unit === measuredUnit && documented.amount === amount
  if (
    amount === null ||
    (estimate && !packagingEvidence(title) && !matchingTotal) ||
    (tailCount &&
      documented.amount !== null &&
      !matchingTotal &&
      !(documented.unit === 'piece' && documented.amount === Number(tailCount)))
  ) {
    return title
  }
  const retainSize =
    (measuredUnit === 'l' && !groupLiquidFormats) || (unit === 'piece' && measuredUnit !== 'piece')
  if (!count && !tailCount && retainSize) {
    return title
  }
  const start = match.index
  const left = title
    .slice(0, start)
    .replace(packPrefix, '')
    .replace(/\s+[×x*]\s*$/iu, '')
  const right = title.slice(end)
  let name = [left, retainSize ? value.replace(/(\d)(?=\p{L})/u, '$1 ') : '', right].join(' ')
  if (!retainSize && unit === 'kg' && measuredUnit === 'kg') {
    name = name.replace(packContents, '')
  }
  return name
}

function removeCountedPack(
  name: string,
  unit: PegolottiStoreUnit,
  pack: string | null,
  offer: PegolottiCatalogueProduct | null
): string {
  if (unit !== 'piece') {
    return name
  }
  const trailingCount = trailingPackCount.exec(name)
  if (
    offer &&
    trailingCount &&
    /\btaille\s+[\p{L}\d-]+$/iu.test(name.slice(0, trailingCount.index).trimEnd())
  ) {
    return name.slice(0, trailingCount.index)
  }
  const size = purchasePackSize(pack)
  const supplierPack = purchasePackSize(packagingEvidence(offer?.packaging ?? ''))
  const observed = offer?.measurements?.find(
    ({ key, status }) => key === 'packCount' && status === 'observed'
  )?.value
  const count =
    (size.unit === 'piece' ? size.amount : null) ??
    observed ??
    (supplierPack.unit === 'piece' ? supplierPack.amount : null)
  if (!count || !Number.isSafeInteger(count) || count < 1) {
    return name
  }
  const leadingCount = leadingPackCount.exec(name)
  if (leadingCount && Number(leadingCount[1]) === count) {
    return name.slice(leadingCount[0].length)
  }
  if (trailingCount && Number(trailingCount[1]) === count) {
    return name.slice(0, trailingCount.index)
  }
  return name
}

function removeDocumentedAbbreviatedSlices(name: string, offer: PegolottiCatalogueProduct): string {
  const counts = new Set([...offer.name.matchAll(documentedSliceCount)].map((match) => match[1]))
  if (counts.size !== 1) {
    return name
  }
  return name.replace(new RegExp(`\\b${[...counts][0]}\\s*T(?=\\s|$)`, 'giu'), '')
}

function sentenceCase(name: string): string {
  if (name !== name.toLocaleUpperCase('fr')) {
    return name
  }
  return name.replace(/\p{Lu}{2,}/gu, (word) =>
    productAcronyms.has(word) ? word : word.toLocaleLowerCase('fr')
  )
}

export function restaurantPurchaseProductName(
  original: string,
  unit: PegolottiStoreUnit,
  pack: string | null,
  offer: PegolottiCatalogueProduct | null,
  style: 'preserve' | 'sentence' = 'preserve',
  groupLiquidFormats = false
): string {
  const title = original.normalize('NFC').trim()
  let name = removeCountedPack(
    removePackMeasure(title, unit, pack, groupLiquidFormats),
    unit,
    pack,
    offer
  )
  if (offer && name !== title && unit === 'kg') {
    name = removeDocumentedAbbreviatedSlices(name, offer)
  }
  name = name
    .replace(/\(\s*\)|\[\s*\]/gu, '')
    .replace(/\s+/gu, ' ')
    .replace(/^[\s,;:/–—-]+|[\s,;:/–—-]+$/gu, '')
    .trim()
  if (offer && (unit !== 'l' || groupLiquidFormats) && (name !== title || pack)) {
    name = removeRecordedBrand(name, offer)
  }
  if (!/\p{L}{2,}/u.test(name) || packagingOnly.test(name)) {
    return title
  }
  if (style === 'sentence') {
    name = sentenceCase(name)
  }
  return name.slice(0, 1).toLocaleUpperCase('fr') + name.slice(1)
}

const contentsMeasure =
  /(?<![\d/.,-])(?:\d+\s*[×x*]\s*)*\d+(?:[.,]\d+)?\s*(?:kg|gr?|mg|ml|cl|dl|ltr|litres?|l)(?:\s*[×x*]\s*\d+(?:\s*(?:pcs?|pièces?|unités?))?)?(?![\p{L}\d]|[.,]\d|\s*(?:\/|par\s+)\s*(?:cm|m)[²2])/giu
const packageTotal =
  /(?:\b\d+\s*[×x*]\s*\d+(?:[.,]\d+)?\s*(?:kg|gr?|ml|cl|l)|\b\d+\s*(?:pièces?|portions?|barres?|capsules?|dosettes?)\s*(?:de\s+\d+(?:[.,]\d+)?\s*(?:kg|gr?|ml|cl|l))?|\bx\s*\d+)\s+soit\s+\d+(?:[.,]\d+)?\s*(?:kg|gr?|ml|cl|l)\b/giu
const measuredSpecification =
  /\b(?:calibre|capacité|diamètre|dose|épaisseur|grammage|poids\s+unitaire)\s*(?:(?:de|d[’'])\s*)?(?:[:=]\s*)?$/iu
const consumableCategory =
  /(?:^(?:boissons|crèmerie|[eé]picerie|frais|surgelés?|viandes?|sauces?|boucherie|boulangerie)\b|(?:^|\/)\s*(?:nettoyant|savon|gel désinfectant|eau de javel|lessive)\b)/iu
const compactMultipack =
  /\s+[×x*]\s*\d+(?:\s*[×x*]\s*\d+)*(?:\s*(?<pieces>pcs?|pièces?|unités?))?\s*$/iu
const piecePackPrefix = /(?:^|\s)(?:en\s+)?(?:filet|sachet|barquette|paquet|boîte|seau)\s+de\s*$/iu
const countedProductForm = /(?:\s+[×x*]\s*)?\b\d+\s+(tranches?|portions?)\b/giu
const countedOuterParts = /(?:\s*[×x*]\s*)?\s+\d+\s+(?:rouleaux|lavages)\s*$/iu
const unnamedConsumable = /^(?:huile|jus|sauce|lait|nettoyant|lessive|savon|farine)\b/iu

function omitDocumentedMeasure(title: string): string {
  const matches = [...title.matchAll(contentsMeasure)].filter(
    (match) => !measuredSpecification.test(title.slice(0, match.index))
  )
  const [measure, another] = matches
  if (!measure || another) {
    return title
  }
  const left = title.slice(0, measure.index).replace(piecePackPrefix, '')
  const right = title
    .slice(measure.index + measure[0].length)
    .replace(/^\s*[×x*]\s*\d+\s*(?:pcs?|pièces?|unités?)?\s*$/iu, '')
  return `${left} ${right}`
}

export function restaurantGenericProductName(
  original: string,
  unit: PegolottiStoreUnit,
  offer: PegolottiCatalogueProduct,
  quantityPerPack: number | null
): string {
  const source = offer.name
  let title = source.replace(packageTotal, '')
  if (offer.category ? consumableCategory.test(offer.category) : unnamedConsumable.test(source)) {
    title = omitDocumentedMeasure(title)
  }
  const count = compactMultipack.exec(title)
  if (count) {
    const prefix = title.slice(0, count.index)
    if (!/\d$/u.test(prefix.trimEnd())) {
      title = prefix
    } else if (count.groups?.pieces) {
      title = title.replace(/\s+[×x*]\s*\d+\s*(?:pcs?|pièces?|unités?)\s*$/iu, '')
    }
  }
  title = title
    .replace(countedOuterParts, '')
    .replace(
      countedProductForm,
      (_, form: string) => ` en ${form.toLowerCase().replace(/s?$/u, 's')}`
    )
  if (title === source) {
    return original
  }
  const compact = title
    .replace(
      /\b(?:(?:en|de)\s+)?(?:lot|carton|colis|paquet|sachet|boîte|barquette|seau|filet)\s+(?:de\s+)?$/iu,
      ''
    )
    .replace(/\s+(?:de|soit)\s*$/iu, '')
    .replace(/[,;:\s]+$/u, '')
    .trim()
  if (!compact || packagingOnly.test(compact)) {
    return original
  }
  const pack = packagingEvidence(source) ?? packagingEvidence(offer.packaging ?? '')
  return restaurantPurchaseProductName(
    compact,
    unit,
    pack ??
      (quantityPerPack === null ? null : `${quantityPerPack}${unit === 'piece' ? 'pc' : unit}`),
    offer,
    'sentence'
  )
}
