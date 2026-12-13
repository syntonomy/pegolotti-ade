import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiStoreUnit } from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import { restaurantPurchaseProductName } from './restaurant-product-name'
import { packagingEvidence } from './supplier-document-price-evidence'
import { foldCatalogueText } from './supplier-catalogue'
import { contradictoryStoreMatchIdentity } from './restaurant-product-match-identity'

type Brand = { key: string; label: string; words: string[] }
export type SupplierCommercialProductIdentity = {
  key: string
  name: string
  brand: string
  offer: PegolottiCatalogueProduct
  facts: Map<string, string>
}

const packagingWords = new Set([
  'slim',
  'bte',
  'btes',
  'boite',
  'boites',
  'canette',
  'canettes',
  'can',
  'cans',
  'pet',
  'bouteille',
  'bouteilles',
  'bottle',
  'bottles',
  'verre',
  'carton',
  'cartons',
  'pack',
  'packs',
  'colis',
  'lot',
  'lots',
  'sachet',
  'sachets',
  'paquet',
  'paquets',
  'barquette',
  'barquettes',
  'pot',
  'pots',
  'seau',
  'seaux',
  'ue',
  'eu'
])
const articles = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'au', 'aux', 'en', 'par'])

function words(value: string) {
  return (
    foldCatalogueText(value)
      .replace(/_/g, ' ')
      .match(/[\p{L}\p{N}%]+/gu) ?? []
  )
}

function brandKey(value: string) {
  return words(value).join('')
}

export function readCatalogueCommercialBrands(db: Database): Brand[] {
  const rows = db
    .prepare(`
    SELECT DISTINCT json_extract(document, '$.brand') AS brand FROM supplierCatalogueProducts
      WHERE json_valid(document) AND json_type(document, '$.brand') = 'text'
    UNION SELECT DISTINCT json_extract(offerWhenLinked, '$.brand') AS brand FROM restaurantProductOffers
      WHERE json_valid(offerWhenLinked) AND json_type(offerWhenLinked, '$.brand') = 'text'
  `)
    .all()
  const brands = new Map<string, Brand>()
  for (const { brand } of rows) {
    if (typeof brand === 'string' && brand.trim()) {
      const key = brandKey(brand)
      if (key.length >= 3) {
        brands.set(key, { key, label: brand.trim(), words: words(brand) })
      }
    }
  }
  return [...brands.values()].sort((a, b) => b.key.length - a.key.length)
}

function foundBrands(name: string, brands: readonly Brand[]) {
  const normalized = words(name).join(' ')
  const found: { brand: Brand; start: number; end: number }[] = []
  for (const brand of brands) {
    const pattern = new RegExp(`(?:^| )(${brand.words.join(' *')})(?= |$)`, 'u')
    const match = pattern.exec(normalized)
    if (!match) {
      continue
    }
    const start = match.index + (match[0].startsWith(' ') ? 1 : 0)
    const end = start + match[1]!.length
    if (!found.some((other) => start >= other.start && end <= other.end)) {
      found.push({ brand, start, end })
    }
  }
  return found
}

function commercialBrand(
  offer: PegolottiCatalogueProduct,
  brands: readonly Brand[]
): string | null {
  const named = foundBrands(offer.name, brands).filter(({ start }) => start === 0)
  const key = offer.brand?.trim()
    ? brandKey(offer.brand)
    : named.length === 1
      ? named[0]!.brand.key
      : null
  return !key || named.some(({ brand }) => brand.key !== key) ? null : key
}

function recipeFacts(offer: PegolottiCatalogueProduct): Map<string, string> | null {
  const facts = new Map<string, string>()
  const statements = [
    offer.description ?? '',
    ...(offer.attributes ?? [])
      .filter(({ name }) =>
        /^description(?: courte| longue)?$/u.test(foldCatalogueText(name).trim())
      )
      .map(({ value }) => value)
  ].map((value) => foldCatalogueText(value))
  const qualifiers = statements.flatMap((statement) => [
    ...[...statement.matchAll(/\bsans\s+(sucre|alcool|gluten|lactose)s?\b/gu)].map((match) => ({
      name: `Sans ${match[1]}`,
      value: 'Oui'
    })),
    ...[...statement.matchAll(/\b(?:composition|ingredients?)\s*:\s*([^\n.]+)/gu)].map((match) => ({
      name: 'Composition',
      value: match[1]!.split(/\b(?:format|conditionnement|origine)\s*:/u)[0]!.trim()
    }))
  ])
  for (const { name, value } of [...(offer.attributes ?? []), ...qualifiers]) {
    const field = words(name).join(' ').replace(/s$/u, '')
    const important =
      /^(?:composition|ingredient|allergene|saveur|parfum|recette|sans sucre|sans alcool|sans gluten|sans lactose|matiere grasse|teneur en sucre)$/u.test(
        field
      )
    if (important) {
      const canonical = /^(?:composition|ingredient)$/u.test(field)
        ? 'recette'
        : /^(?:parfum|saveur)$/u.test(field)
          ? 'parfum'
          : field
      const fact = words(value).join(' ')
      if (facts.has(canonical) && facts.get(canonical) !== fact) {
        return null
      }
      facts.set(canonical, fact)
    }
  }
  return facts
}

export function supplierCommercialProductIdentity(
  offer: PegolottiCatalogueProduct,
  unit: PegolottiStoreUnit,
  brands: ReturnType<typeof readCatalogueCommercialBrands>
): SupplierCommercialProductIdentity | null {
  const key = commercialBrand(offer, brands)
  const brand = brands.find((brand) => brand.key === key)
  if (!brand) {
    return null
  }
  const pack = packagingEvidence(offer.name) ?? packagingEvidence(offer.packaging ?? '')
  const title = restaurantPurchaseProductName(
    offer.name.replace(/_/g, ' '),
    unit,
    pack,
    offer,
    'preserve',
    true
  )
  const normalized = words(title)
    .join(' ')
    .replace(new RegExp(`(?:^| )${brand.words.join(' *')}(?= |$)`, 'gu'), ' ')
  const consumable =
    unit !== 'piece' ||
    /(?:boissons|cremerie|epicerie|frais|surgele|viande|sauce|boucherie|boulangerie)/u.test(
      foldCatalogueText(offer.category ?? '')
    )
  const terms = words(normalized).filter(
    (term) => !articles.has(term) && !(consumable && packagingWords.has(term))
  )
  const variant = offer.variant
    ? words(offer.variant).filter((term) => !packagingWords.has(term))
    : []
  if (variant?.some((term) => !terms.includes(term))) {
    return null
  }
  if (!terms.length || terms.every((term) => /^\d+$/u.test(term))) {
    return null
  }
  const descriptor = terms.join(' ')
  const name = `${brand.label} ${descriptor.slice(0, 1).toLocaleUpperCase('fr')}${descriptor.slice(1)}`
  const facts = recipeFacts(offer)
  if (
    !facts ||
    [...facts].some(
      ([field, fact]) =>
        field.startsWith('sans ') &&
        /^(?:oui|true|1)$/u.test(fact) &&
        (field !== 'sans alcool' ||
          offer.attributes?.some(
            ({ name }) => words(name).join(' ').replace(/s$/u, '') === field
          )) &&
        !words(field).every((word) => terms.includes(word)) &&
        !(field === 'sans sucre' && terms.includes('zero'))
    )
  ) {
    return null
  }
  return { key: JSON.stringify([unit, brand.key, terms]), brand: brand.key, name, offer, facts }
}

export function compatibleCommercialProductIdentities(
  first: SupplierCommercialProductIdentity,
  second: SupplierCommercialProductIdentity
): boolean {
  return (
    first.key === second.key &&
    [...first.facts].every(
      ([key, value]) => !second.facts.has(key) || second.facts.get(key) === value
    ) &&
    !contradictoryStoreMatchIdentity(
      { ...first.offer, brand: first.brand },
      { ...second.offer, brand: second.brand },
      'autre_conditionnement'
    )
  )
}

export function knownSupplierCommercialProductConflict(
  first: PegolottiCatalogueProduct,
  second: PegolottiCatalogueProduct,
  unit: PegolottiStoreUnit,
  brands: ReturnType<typeof readCatalogueCommercialBrands>,
  factsOnly = false
): boolean {
  if ([first, second].some((offer) => offer.brand?.trim() && !commercialBrand(offer, brands))) {
    return !factsOnly
  }
  const firstBrand = commercialBrand(first, brands)
  const secondBrand = commercialBrand(second, brands)
  if (firstBrand && secondBrand && firstBrand !== secondBrand) {
    return true
  }
  const firstFacts = recipeFacts(first)
  const secondFacts = recipeFacts(second)
  if (!firstFacts || !secondFacts) {
    return !factsOnly
  }
  if (
    [...firstFacts].some(([key, value]) => secondFacts.has(key) && secondFacts.get(key) !== value)
  ) {
    return true
  }
  if (factsOnly) {
    return false
  }
  const a = supplierCommercialProductIdentity(first, unit, brands)
  const b = supplierCommercialProductIdentity(second, unit, brands)
  return Boolean(a && b && !compatibleCommercialProductIdentities(a, b))
}
