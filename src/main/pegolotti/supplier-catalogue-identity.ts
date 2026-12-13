import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiCatalogueIdentityEvidence,
  PegolottiCatalogueProduct,
  PegolottiCatalogueRelation
} from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'
import { recordedMetroCatalogueIdentity } from './metro-catalogue-identity'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { purchasePackSize } from './restaurant-purchase-packaging'
import { catalogueProductGtins, normalizeSupplierGtin } from './supplier-catalogue-gtins'
import { foldCatalogueText } from './supplier-catalogue'
import { packagingEvidence } from './supplier-document-price-evidence'

const containedGtin = "json_extract(document, '$.identity.containedUnitGtin')"
const supplierVariant = "json_extract(document, '$.identity.supplierVariantId')"
const variantGroup = "json_extract(document, '$.variantGroupId')"

export function initializeSupplierCatalogueIdentity(db: Database): void {
  db.exec(`
    CREATE INDEX IF NOT EXISTS supplierCatalogueByContainedGtin
      ON supplierCatalogueProducts (${containedGtin}) WHERE ${containedGtin} IS NOT NULL;
    CREATE INDEX IF NOT EXISTS supplierCatalogueBySupplierVariant
      ON supplierCatalogueProducts (supplierId, ${supplierVariant}) WHERE ${supplierVariant} IS NOT NULL;
    CREATE INDEX IF NOT EXISTS supplierCatalogueByVariantGroup
      ON supplierCatalogueProducts (supplierId, ${variantGroup}) WHERE ${variantGroup} IS NOT NULL;
  `)
}

function positiveCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

export function globalGtin(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined
  }
  const gtin = normalizeSupplierGtin(value.trim())
  // Restricted circulation numbers can identify different items in different catalogues.
  return gtin && !/^0(?:02|2\d)/.test(gtin) ? gtin : undefined
}

export function normalizeCatalogueIdentity(
  evidence: PegolottiCatalogueIdentityEvidence | undefined
): PegolottiCatalogueIdentityEvidence | undefined {
  if (!evidence) {
    return undefined
  }
  const tradeItemGtin = globalGtin(evidence.tradeItemGtin)
  const containedUnitGtin = globalGtin(evidence.containedUnitGtin)
  const containedUnits = positiveCount(evidence.containedUnits)
  const variant = evidence.supplierVariantId
  const supplierVariantId =
    typeof variant === 'string' && variant.length <= 240 && /^[^\s\p{Cc}\p{Cf}]+$/u.test(variant)
      ? variant
      : undefined
  const supplierVariantQuantity = supplierVariantId
    ? positiveCount(evidence.supplierVariantQuantity)
    : undefined
  return tradeItemGtin || containedUnitGtin || containedUnits || supplierVariantId
    ? {
        tradeItemGtin,
        containedUnitGtin,
        containedUnits,
        supplierVariantId,
        supplierVariantQuantity
      }
    : undefined
}

function contentForm(offer: PegolottiCatalogueProduct): string | undefined {
  const text = foldCatalogueText([offer.unit, offer.name, offer.variant].filter(Boolean).join(' '))
  const can = /\b(?:canettes?|cans?|btes?|slim|boites? slim)\b/.test(text)
  const bottle =
    /\b(?:bouteilles?|bottles?|verre (?:consigne|perdu))\b|\d\s*(?:ml|cl|l)\s+pet\b/.test(text)
  // A slim can is another commercial item than the standard can of the same volume.
  return can === bottle ? undefined : can ? (/\bslim\b/.test(text) ? 'slim-can' : 'can') : 'bottle'
}

export function readCataloguePack(offer: PegolottiCatalogueProduct) {
  const pack = purchasePackSize(packagingEvidence(offer.packaging ?? ''))
  const title = foldCatalogueText(offer.name)
    .replace(/[×*]/g, 'x')
    .replace(/(\d),(\d)/g, '$1.$2')
  const trailing = /\b(\d+(?:\.\d+)?)\s*(kg|mg|g|ml|cl|dl|l)\s*x\s*(\d+)\b/.exec(title)
  const titleContent = purchasePackSize(
    trailing ? `${trailing[3]}x${trailing[1]}${trailing[2]}` : packagingEvidence(title)
  )
  const content = titleContent.unit !== 'piece' ? titleContent : pack
  const declared = /^\s*(\d+)\s*(?:[a-z]+\s*)?(?:\/|par)\s*(?:pack|colis|carton)\b/i.exec(
    offer.packaging ?? ''
  )?.[1]
  const measurement =
    content.unit !== 'piece' && content.amount !== null && content.pieces
      ? { unit: content.unit, amount: content.amount / content.pieces }
      : undefined
  const declaredUnits = positiveCount(Number(declared))
  const titleUnits = content.pieces && content.pieces > 1 ? content.pieces : undefined
  return {
    form: contentForm(offer),
    measurement,
    conflictingCount: Boolean(
      titleUnits && declaredUnits && declaredUnits > 1 && titleUnits !== declaredUnits
    ),
    units:
      titleUnits ??
      declaredUnits ??
      (pack.unit === 'piece' && pack.amount !== null ? positiveCount(pack.amount) : undefined)
  }
}

function identityFacts(offer: PegolottiCatalogueProduct) {
  const evidence = normalizeCatalogueIdentity(
    offer.identity ?? recordedMetroCatalogueIdentity(offer)
  )
  const { units, ...pack } = readCataloguePack(offer)
  const codes = catalogueProductGtins(offer)
  const packUnits = evidence?.containedUnits ?? units ?? evidence?.supplierVariantQuantity
  const contained = evidence?.containedUnitGtin
  const trade =
    evidence?.tradeItemGtin ??
    (codes.length === 1 && (!contained || contained !== codes[0] || packUnits === 1)
      ? globalGtin(codes[0])
      : undefined)
  return {
    ...pack,
    brand: foldCatalogueText(offer.brand ?? '').trim(),
    trade,
    contained,
    variantQuantity: evidence?.supplierVariantQuantity,
    units: packUnits,
    variant: evidence?.supplierVariantId
  }
}

function matchesCatalogueIdentity(
  source: ReturnType<typeof identityFacts>,
  candidate: ReturnType<typeof identityFacts>,
  offer: PegolottiCatalogueProduct,
  sameSupplier: boolean
): PegolottiCatalogueRelation | null {
  const { form, measurement, units } = source
  if (
    source.conflictingCount ||
    candidate.conflictingCount ||
    (source.brand && candidate.brand && source.brand !== candidate.brand) ||
    (form && candidate.form && form !== candidate.form) ||
    (source.contained && candidate.contained && source.contained !== candidate.contained) ||
    (measurement &&
      candidate.measurement &&
      (measurement.unit !== candidate.measurement.unit ||
        Math.abs(measurement.amount - candidate.measurement.amount) > 0.000001))
  ) {
    return null
  }
  const packsDiffer =
    units !== undefined && candidate.units !== undefined && units !== candidate.units
  const supplierLotsDiffer =
    sameSupplier &&
    source.variant &&
    source.variant === candidate.variant &&
    source.variantQuantity !== undefined &&
    candidate.variantQuantity !== undefined &&
    source.variantQuantity !== candidate.variantQuantity
  const sharedTrade = source.trade && source.trade === candidate.trade
  if (
    sharedTrade &&
    !packsDiffer &&
    !supplierLotsDiffer &&
    (units === candidate.units || Math.max(units ?? 1, candidate.units ?? 1) === 1)
  ) {
    return { offer, reason: 'same-gtin', relationship: 'identique' }
  }
  const sourceUnit = source.contained ?? (units === 1 ? source.trade : undefined)
  const candidateUnit = candidate.contained ?? (candidate.units === 1 ? candidate.trade : undefined)
  if (packsDiffer && sourceUnit && sourceUnit === candidateUnit) {
    return { offer, reason: 'same-consumer-unit', relationship: 'autre_conditionnement' }
  }
  if (supplierLotsDiffer) {
    return { offer, reason: 'same-supplier-variant', relationship: 'autre_conditionnement' }
  }
  return null
}

export function readCatalogueIdentityRelations(
  db: Database,
  source: PegolottiCatalogueProduct,
  supplierIds: readonly PegolottiLiveSupplierId[]
): PegolottiCatalogueRelation[] {
  const identity = identityFacts(source)
  const active = new Set(supplierIds)
  const candidates = new Map<string, PegolottiCatalogueProduct>()
  function add(rows: { document?: unknown }[]): void {
    for (const { document } of rows) {
      const offer = readPegolottiCatalogueProduct(document)
      if (
        active.has(offer.supplierId) &&
        (offer.supplierId !== source.supplierId || offer.id !== source.id)
      ) {
        candidates.set(JSON.stringify([offer.supplierId, offer.id]), offer)
      }
    }
  }
  for (const code of new Set(
    [identity.trade, identity.contained].filter((value) => value !== undefined)
  )) {
    add(
      db
        .prepare(`
      SELECT product.document FROM supplierCatalogueGtins AS code
      JOIN supplierCatalogueProducts AS product
        ON product.supplierId = code.supplierId AND product.id = code.productId
      WHERE code.gtin = ?
    `)
        .all(code)
    )
    add(
      db
        .prepare(`
      SELECT document FROM supplierCatalogueProducts WHERE ${containedGtin} = ?
    `)
        .all(code)
    )
  }
  if (identity.variant && active.has(source.supplierId)) {
    add(
      db
        .prepare(`
      SELECT document FROM supplierCatalogueProducts WHERE supplierId = ? AND ${supplierVariant} = ?
    `)
        .all(source.supplierId, identity.variant)
    )
    if (source.variantGroupId) {
      add(
        db
          .prepare(`
        SELECT document FROM supplierCatalogueProducts WHERE supplierId = ? AND ${variantGroup} = ?
      `)
          .all(source.supplierId, source.variantGroupId)
      )
    }
  }
  return [...candidates.values()]
    .map((offer) =>
      matchesCatalogueIdentity(
        identity,
        identityFacts(offer),
        offer,
        offer.supplierId === source.supplierId
      )
    )
    .filter((item) => item !== null)
    .sort(
      (a, b) =>
        Number(a.relationship !== 'identique') - Number(b.relationship !== 'identique') ||
        a.offer.supplierId.localeCompare(b.offer.supplierId) ||
        a.offer.id.localeCompare(b.offer.id)
    )
}
