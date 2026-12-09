import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiStoreUnit } from '../../shared/pegolotti-restaurant-store'
import { foldCatalogueText } from './supplier-catalogue'
import { packagingEvidence } from './supplier-document-price-evidence'
import { purchasePackSize } from './purchase-pack-size'

type Source = { name: string; value: string }
export type CataloguePackQuantity = {
  unit: PegolottiStoreUnit
  amount: number
  pieces: number
  perPiece: number
  source: Source
  level: 'pack' | 'unit' | 'unknown'
}

function parse(
  source: Source,
  level: CataloguePackQuantity['level'] = 'unknown'
): CataloguePackQuantity | undefined {
  const text = foldCatalogueText(source.value)
    .replace(/[×*]/g, 'x')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/(\d+)\s+[\p{L}' -]{1,60}?\s+(?:de|d')\s*(?=\d)/gu, '$1x')
    .replace(
      /(\d+)\s+(?:briques?|sachets?|bouteilles?|boites?|barquettes?|paquets?|sacs?|pots?)\s*(?=\d)/gu,
      '$1x'
    )
    .replace(/(\d+(?:\.\d+)?)\s*(kg|g|mg|l|ml|cl|dl)\s*x\s*(\d+)\b/gu, '$3x$1$2')
  const evidence = packagingEvidence(text)
  if (
    !evidence ||
    (text.match(/\d+(?:\.\d+)?/g)?.length ?? 0) !== (evidence.match(/\d+(?:\.\d+)?/g)?.length ?? 0)
  ) {
    return undefined
  }
  const parsed = purchasePackSize(evidence)
  return parsed.amount !== null && parsed.pieces !== null
    ? {
        unit: parsed.unit,
        amount: parsed.amount,
        pieces: parsed.pieces,
        perPiece: parsed.amount / parsed.pieces,
        source,
        level:
          level !== 'unknown'
            ? level
            : parsed.unit === 'piece' || /\d\s*x\s*\d/u.test(evidence)
              ? 'pack'
              : 'unknown'
      }
    : undefined
}

function declaredCounts(product: PegolottiCatalogueProduct) {
  const attributes = product.attributes ?? []
  const count = (names: string[]) =>
    attributes.flatMap((source) => {
      if (
        !names.includes(foldCatalogueText(source.name).trim()) ||
        !/^\d+$/.test(source.value.trim())
      ) {
        return []
      }
      const value = Number(source.value)
      return Number.isSafeInteger(value) && value > 0 ? [{ count: value, source }] : []
    })
  const outer = count(['sous-colis par colis', 'pcb (sous-colis par colis)'])
  const inner = count(['unites par sous-colis', 'spcb (unites par sous-colis)'])
  const nested =
    outer.length === 1 && inner.length === 1
      ? [
          {
            count: outer[0]!.count * inner[0]!.count,
            source: {
              name: 'PCB × SPCB',
              value: `${outer[0]!.source.value} × ${inner[0]!.source.value}`
            }
          }
        ]
      : []
  return [
    ...(product.identity?.containedUnits
      ? [
          {
            count: product.identity.containedUnits,
            source: { name: 'Unités contenues', value: String(product.identity.containedUnits) }
          }
        ]
      : []),
    ...count([
      'unites par colis',
      'nombre par colis',
      'pieces par colis',
      ...(!outer.length && !inner.length ? ['pcb'] : [])
    ]),
    ...nested
  ]
}

function combineQuantity(primary?: CataloguePackQuantity, perUnit?: CataloguePackQuantity) {
  if (primary?.unit !== 'piece' || !perUnit || perUnit.unit === 'piece') {
    return primary
  }
  if (perUnit.pieces > 1) {
    return primary.amount === perUnit.pieces ? perUnit : undefined
  }
  if (perUnit.level !== 'unit') {
    return undefined
  }
  return {
    ...perUnit,
    level: 'pack',
    pieces: primary.amount,
    amount: primary.amount * perUnit.amount,
    source: {
      name: 'Quantité par colis calculée',
      value: `${primary.source.value} × ${perUnit.source.value}`
    }
  }
}

function conflictingCounts(
  quantities: (CataloguePackQuantity | undefined)[],
  declared: ReturnType<typeof declaredCounts>
) {
  const counts = quantities.flatMap((quantity) =>
    quantity && (quantity.unit === 'piece' || quantity.pieces > 1)
      ? [
          {
            count: quantity.unit === 'piece' ? quantity.amount : quantity.pieces,
            source: quantity.source
          }
        ]
      : []
  )
  counts.push(...declared)
  const first = counts[0]
  const other = first && counts.find(({ count }) => count !== first.count)
  return first && other
    ? [first, other].map(({ count, source }) => ({
        unit: 'piece' as const,
        amount: count,
        pieces: count,
        perPiece: 1,
        source,
        level: 'pack' as const
      }))
    : undefined
}

export function cataloguePackQuantities(product: PegolottiCatalogueProduct) {
  const format = product.format ? parse({ name: 'Format', value: product.format }) : undefined
  const packaging = product.packaging
    ? parse({ name: 'Conditionnement', value: product.packaging })
    : undefined
  const unit = (product.attributes ?? []).flatMap((source) =>
    ['quantite unitaire', 'poids net unitaire', 'contenance unitaire'].includes(
      foldCatalogueText(source.name).trim()
    )
      ? [parse(source, 'unit')].filter((value) => value !== undefined)
      : []
  )
  const declaredPacks = (product.attributes ?? []).flatMap((source) =>
    ['quantite par colis', 'poids net du colis', 'contenance par colis'].includes(
      foldCatalogueText(source.name).trim()
    )
      ? [parse(source, 'pack')].filter((value) => value !== undefined)
      : []
  )
  const perUnit = unit.length === 1 ? unit[0] : format || undefined
  const counts = declaredCounts(product)
  const count = new Set(counts.map((entry) => entry.count)).size === 1 ? counts[0] : undefined
  const derived =
    unit.length === 1 && perUnit && perUnit.pieces === 1 && count
      ? {
          ...perUnit,
          level: 'pack' as const,
          amount: perUnit.amount * count.count,
          pieces: count.count,
          source: {
            name: 'Quantité par colis calculée',
            value: `${count.source.value} × ${perUnit.source.value}`
          }
        }
      : undefined
  const sources = [format, packaging, ...unit, ...declaredPacks, derived].filter(
    (value) => value !== undefined
  )
  const primary =
    [packaging, derived, format, ...declaredPacks].find((value) => value?.level === 'pack') ||
    packaging ||
    format
  const quantity = combineQuantity(primary, perUnit)
  const declaredButUnresolved =
    (product.identity?.containedUnits !== undefined ||
      product.attributes?.some(({ name }) =>
        /^(?:pcb|spcb|sous-colis par colis|unites par sous-colis|unites par colis|nombre par colis|pieces par colis)(?:\b|$)/.test(
          foldCatalogueText(name).trim()
        )
      )) &&
    (!count || count.count > 1) &&
    !derived &&
    quantity?.pieces === 1
  const differs = (a: number, b: number) => Math.abs(a - b) > 0.000001
  const comparable = sources.filter((candidate) => candidate.unit === quantity?.unit)
  const sameLevelConflict = sources.flatMap((first) => {
    const other = sources.find(
      (candidate) =>
        first.level !== 'unknown' &&
        candidate.level === first.level &&
        candidate.unit === first.unit &&
        differs(candidate.amount, first.amount)
    )
    return other ? [[first, other]] : []
  })[0]
  const unitConflict =
    quantity?.level === 'pack' && quantity.pieces > 1
      ? comparable.find(
          (candidate) => candidate.level === 'unit' && differs(candidate.amount, quantity.perPiece)
        )
      : undefined
  const unresolvedLevel =
    quantity &&
    comparable.some(
      (candidate) =>
        differs(candidate.amount, quantity.amount) &&
        !(quantity.pieces > 1 && !differs(candidate.amount, quantity.perPiece)) &&
        (candidate.level === 'unknown' ||
          quantity.level === 'unknown' ||
          candidate.level === 'unit')
    )
  const conflict =
    conflictingCounts([format, packaging], counts) ||
    sameLevelConflict ||
    (unitConflict && quantity
      ? [
          { ...quantity, amount: quantity.perPiece, pieces: 1, level: 'unit' as const },
          unitConflict
        ]
      : undefined)
  const unresolvedPackaging = product.packaging && /\d/u.test(product.packaging) && !packaging
  const unresolvedSaleUnit =
    product.prices?.length && !product.unit?.trim() && quantity && quantity.pieces > 1
  return {
    quantity:
      conflict ||
      unresolvedLevel ||
      declaredButUnresolved ||
      unresolvedPackaging ||
      unresolvedSaleUnit
        ? undefined
        : quantity,
    conflict,
    sources: [...sources.map((value) => value.source), ...counts.map((value) => value.source)]
  }
}
